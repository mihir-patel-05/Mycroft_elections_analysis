import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import { env } from './env.js';
import { providerAxiosLimits } from '../utils/provider-fetch.js';
import {
  assertFecNotRateLimited,
  fecRateLimiter,
  FecRateLimitedError,
  tripFecRateLimit,
} from '../utils/rate-limiter.js';

export { FecRateLimitedError };

export interface FECPaginatedResponse<T> {
  api_version: string;
  pagination: {
    count: number;
    page?: number;
    pages: number;
    per_page: number;
    last_indexes?: Record<string, string | number | null>;
    /** False when `count` is OpenFEC's estimate for a long list. */
    is_count_exact?: boolean;
  };
  results: T[];
}

export type FECKeysetCursor = Record<string, string | number>;

export interface FECKeysetBatch<T> {
  results: T[];
  nextCursor: FECKeysetCursor | null;
  exhausted: boolean;
  /** How many results OpenFEC says the whole query has, or null when it gave no exact count. */
  total?: number | null;
}

/**
 * Strip the FEC API key from an axios error before it is rethrown. Callers log whole
 * error objects, and axios keeps the key in `config.params` and the full query string
 * on the raw request, so without this the key lands in the server logs.
 */
export function redactFecApiKey<T>(error: T): T {
  if (!error || typeof error !== 'object') return error;
  const target = error as { config?: { params?: Record<string, unknown> }; request?: unknown; response?: { config?: { params?: Record<string, unknown> }; request?: unknown } };
  for (const config of [target.config, target.response?.config]) {
    if (config?.params && 'api_key' in config.params) config.params = { ...config.params, api_key: '[redacted]' };
  }
  delete target.request;
  if (target.response) delete target.response.request;
  return error;
}

export class FECClient {
  private client: AxiosInstance;
  private requestCount = 0;
  private lastLogTime = Date.now();

  constructor() {
    this.client = axios.create({
      baseURL: env.FEC_API_BASE_URL,
      params: {
        api_key: env.FEC_API_KEY,
      },
      timeout: 30000,
      ...providerAxiosLimits(env.FEC_API_BASE_URL),
      // OpenFEC takes repeated keys for multi-value filters (designation=P&designation=A).
      paramsSerializer: { indexes: null },
    });

    // OPTIMIZED: Reduced logging - only log every 20 requests or errors
    this.client.interceptors.request.use(
      (config) => {
        this.requestCount++;
        // Only log periodically to reduce I/O overhead
        if (this.requestCount % 20 === 0 || Date.now() - this.lastLogTime > 10000) {
          console.log(`➡️  FEC API: ${this.requestCount} requests sent`);
          this.lastLogTime = Date.now();
        }
        return config;
      },
      (error) => {
        console.error('❌ FEC API Request Error:', error.message);
        return Promise.reject(error);
      }
    );

    // OPTIMIZED: Only log errors, not all responses
    this.client.interceptors.response.use(
      (response) => response, // No logging for successful responses
      (error) => {
        redactFecApiKey(error);
        if (error.response?.status === 429) {
          return Promise.reject(tripFecRateLimit(error.response.headers?.['retry-after']));
        }
        if (error.response) {
          console.error(
            `❌ FEC API Error: ${error.response.status} - ${error.response.statusText}`
          );
        } else if (!error.message.includes('timeout')) {
          console.error('❌ FEC API Network Error:', error.message);
        }
        return Promise.reject(error);
      }
    );
  }

  /**
   * Make a rate-limited GET request to the FEC API
   */
  async get<T>(
    endpoint: string,
    config?: AxiosRequestConfig
  ): Promise<AxiosResponse<FECPaginatedResponse<T>>> {
    if (!env.FEC_API_KEY) throw new Error('FEC_API_KEY is not configured; FEC sync is unavailable');
    assertFecNotRateLimited();
    // Create unique job ID by including query parameters
    const params = new URLSearchParams(config?.params || {});
    const jobId = `GET ${endpoint}${params.toString() ? '?' + params.toString() : ''}`;

    return fecRateLimiter.schedule(
      { id: jobId },
      () => {
        // Requests queued before a 429 must not go out once the circuit opens.
        assertFecNotRateLimited();
        return this.client.get<FECPaginatedResponse<T>>(endpoint, config);
      }
    );
  }

  /**
   * Fetch all pages of a paginated endpoint
   */
  async *getAllPages<T>(
    endpoint: string,
    params: Record<string, any> = {},
    maxPages: number = Infinity
  ): AsyncGenerator<T[], void, unknown> {
    let page = 1;
    let hasMore = true;

    while (hasMore && page <= maxPages) {
      const response = await this.get<T>(endpoint, {
        params: { ...params, page, per_page: 100 },
      });

      const { results, pagination } = response.data;

      if (results && results.length > 0) {
        yield results;
      }

      hasMore = page < pagination.pages;
      page++;

      if (hasMore && page > maxPages) {
        console.warn(
          `⚠️  ${endpoint}: stopped at ${maxPages} of ${pagination.pages} pages; ` +
          `${pagination.count - maxPages * 100} result(s) not fetched`
        );
      } else if (hasMore) {
        console.log(
          `📄 Fetching page ${page}/${pagination.pages} for ${endpoint}...`
        );
      }
    }
  }

  /**
   * Fetch all results from a paginated endpoint (use with caution)
   */
  async getAll<T>(
    endpoint: string,
    params: Record<string, any> = {},
    maxPages: number = 10
  ): Promise<T[]> {
    const allResults: T[] = [];

    for await (const results of this.getAllPages<T>(endpoint, params, maxPages)) {
      allResults.push(...results);
    }

    return allResults;
  }

  /**
   * Fetch a bounded number of pages from OpenFEC's high-volume schedule
   * endpoints. Schedule A/B ignore page numbers and require the cursor values
   * returned in pagination.last_indexes to retrieve the next page.
   */
  async getAllKeyset<T>(
    endpoint: string,
    params: Record<string, any> = {},
    maxPages: number = 10
  ): Promise<T[]> {
    const batch = await this.getKeysetBatch<T>(endpoint, params, maxPages);
    return batch.results;
  }

  async getKeysetBatch<T>(
    endpoint: string,
    params: Record<string, any> = {},
    maxPages: number = 10,
    initialCursor: FECKeysetCursor = {},
  ): Promise<FECKeysetBatch<T>> {
    const allResults: T[] = [];
    let total: number | null = null;
    let cursor = initialCursor;
    let serializedCursor = JSON.stringify(cursor);

    for (let fetchedPages = 0; fetchedPages < maxPages; fetchedPages++) {
      const response = await this.get<T>(endpoint, {
        params: { ...params, ...cursor, per_page: 100 },
      });
      const { results, pagination } = response.data;
      // A reply of another shape is a fault, not the end of the list.
      if (!Array.isArray(results)) throw new Error(`OpenFEC sent no results list for ${endpoint}`);
      // The largest seen: an empty last page can carry a count of zero.
      if (pagination?.is_count_exact !== false && Number.isFinite(pagination?.count)) total = Math.max(total ?? 0, pagination.count);

      if (results.length === 0) {
        return { results: allResults, nextCursor: null, exhausted: true, total };
      }
      allResults.push(...results);

      const nextCursor = Object.fromEntries(
        Object.entries(pagination?.last_indexes ?? {}).filter(
          (entry): entry is [string, string | number] => entry[1] !== null && entry[1] !== undefined,
        ),
      );
      const serializedNextCursor = JSON.stringify(nextCursor);

      if (Object.keys(nextCursor).length === 0) {
        return { results: allResults, nextCursor: null, exhausted: true, total };
      }
      if (serializedNextCursor === serializedCursor) {
        throw new Error(`OpenFEC cursor did not advance for ${endpoint}`);
      }

      cursor = nextCursor;
      serializedCursor = serializedNextCursor;
    }

    return { results: allResults, nextCursor: cursor, exhausted: false, total };
  }
}

/**
 * True when OpenFEC rejected the API key itself. Every later request would fail
 * the same way, so syncs should stop instead of counting thousands of errors.
 */
export function isFecAuthError(error: unknown): boolean {
  const status = (error as { response?: { status?: number } })?.response?.status;
  return status === 401 || status === 403;
}

/**
 * True when no further FEC request can succeed for now (bad key or exhausted
 * rate limit), so sync loops should abort rather than move on to the next item.
 */
export function isFecFatalError(error: unknown): boolean {
  return isFecAuthError(error) || error instanceof FecRateLimitedError;
}

// Export singleton instance
export const fecClient = new FECClient();
