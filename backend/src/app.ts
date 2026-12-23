/** The Express app: middleware in order, then the routes. `server.ts` starts it, and tests can use it without the background jobs. */
import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import routes from './routes/index.js';
import { errorHandler } from './middleware/error-handler.js';
import { apiRateLimits } from './middleware/public-rate-limit.js';
import { cacheDefaults } from './utils/v1-http.js';

export const app: Application = express();

app.disable('x-powered-by');

// First, so every answer has a Cache-Control: no-store unless a public GET names a policy, and always no-store
// for an error, a refusal or a rate-limit answer (Phase 1 step 1.2; policies in utils/v1-http.ts).
app.use(cacheDefaults);

// Railway terminates TLS at one proxy hop. Trust it so req.ip is the visitor's address,
// otherwise every visitor shares the proxy's IP and one rate-limit bucket.
app.set('trust proxy', 1);

// Railway service URLs are bare hosts; CORS compares against full origins.
const toOrigin = (host?: string) =>
  host ? (/^https?:\/\//.test(host) ? host : `https://${host}`).replace(/\/+$/, '') : undefined;

// Railway gives every service in this environment a RAILWAY_SERVICE_<NAME>_URL. Allow them all,
// so a second or renamed frontend (2026Midterms_new_frotnend) is not refused.
const railwayServiceOrigins = Object.entries(process.env)
  .filter(([key]) => /^RAILWAY_SERVICE_\w+_URL$/.test(key))
  .map(([, host]) => toOrigin(host?.trim()));

const allowedOrigins = [...new Set([
  env.FRONTEND_URL ?? toOrigin(env.RAILWAY_SERVICE_FRONTEND_URL),
  env.ADMIN_URL ?? toOrigin(env.RAILWAY_SERVICE_ADMIN_DASHBOARD_URL),
  ...railwayServiceOrigins,
  ...(env.NODE_ENV !== 'production'
    ? [
        'http://localhost:8080',
        'http://localhost:5173',
        'http://localhost:5174',
        'http://127.0.0.1:8080',
        'http://127.0.0.1:5173',
        'http://127.0.0.1:5174',
      ]
    : []),
])]
  .filter((origin): origin is string => Boolean(origin))
  .map((origin) => origin.replace(/\/+$/, ''));

console.log(`[CORS] Allowed origins: ${allowedOrigins.join(', ') || 'none'}`);

// One line for each refused origin, and at most 20 lines, every 10 minutes: anyone can send any Origin.
const refusedOrigins = new Set<string>();
setInterval(() => refusedOrigins.clear(), 10 * 60_000).unref();
function noteRefusedOrigin(origin: string) {
  const shown = JSON.stringify(origin.slice(0, 100));
  if (refusedOrigins.has(shown) || refusedOrigins.size >= 20) return;
  refusedOrigins.add(shown);
  console.warn(`[CORS] Rejected origin ${shown}`);
}

app.use((_req: Request, res: Response, next: NextFunction) => {
  // The answer differs by origin even when an origin is refused, and then `cors` doesn't say so.
  res.vary('Origin');
  next();
});
app.use(cors((req, done) => done(null, {
  origin: (origin, callback) => {
    // Allow requests with no origin (server-to-server, curl, etc.)
    if (!origin) {
      callback(null, true);
    } else if (allowedOrigins.includes(origin)) {
      callback(null, origin);
    } else {
      // Omit CORS headers so the browser blocks it, instead of a 500 from the error handler.
      noteRefusedOrigin(origin);
      callback(null, false);
    }
  },
  // Only the Google sign-in uses a cookie. Admin and researcher tokens travel in headers.
  credentials: /^\/api\/auth(\/|$)/i.test(req.path),
})));

// The API serves only JSON and event streams, so it can refuse to be framed or run as a page.
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    // Browsers ignore it over plain http, so local development is not affected.
    'Strict-Transport-Security': 'max-age=31536000',
  });
  next();
});

// Rate limits, per visitor. One map page view makes ~10 calls and an open War Room tab about 60 every 15 minutes; people
// on one campus network or phone carrier share an IP, so the public limit is PUBLIC_RATE_LIMIT_MAX (3,000 by default) and
// the one for reads answered from memory is CACHED_RATE_LIMIT_MAX (1,500 a minute). The dashboard polls often: 500.
app.use('/api', apiRateLimits({ admin: 500, cached: env.CACHED_RATE_LIMIT_MAX, public: env.PUBLIC_RATE_LIMIT_MAX }));

// After the limits, so a body that can't be read is counted like any other request.
app.use('/api', express.json());
app.use('/api', express.urlencoded({ extended: true }));

// Logging middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(
      `${req.method} ${req.path} ${res.statusCode} - ${duration}ms`
    );
  });
  next();
});

// Mount API routes
app.use('/api', routes);

// Root endpoint
app.get('/', (req: Request, res: Response) => {
  res.json({
    message: '2026 Midterms API',
    version: '1.0.0',
    endpoints: {
      health: '/api/health',
      candidates: '/api/candidates',
      sync: '/api/sync',
    },
    documentation: 'https://github.com/yourusername/2026midterms',
  });
});

// 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: 'Not Found',
    message: `Route ${req.method} ${req.path} not found`,
  });
});

app.use(errorHandler({ showDetails: env.NODE_ENV === 'development' }));
