/**
 * Railway gives service addresses as bare hosts; without https:// the browser would ask this site instead of the API.
 * Only `npm run dev` falls back to localhost. A built app with no address says so and sends nothing: a password must
 * not go to whatever listens on the editor's own computer.
 */
function apiUrl(raw: string | undefined): string | null {
  const value = raw?.trim().replace(/\/+$/, '');
  if (!value) return import.meta.env.DEV ? 'http://localhost:3001' : null;
  return /^https?:\/\//i.test(value) ? value : `${/^(localhost|127\.0\.0\.1)(:|$)/.test(value) ? 'http' : 'https'}://${value}`;
}
const API_URL = apiUrl(import.meta.env.VITE_API_URL);

interface AdminStats {
  candidates: number;
  elections: number;
  committees: number;
  statesWithCandidates: number;
  lastSync: {
    type: string;
    completedAt: string;
    recordsProcessed: number;
    duration: number;
  } | null;
}

interface SyncLog {
  id: string;
  type: string;
  status: string;
  startedAt: string;
  completedAt: string | null;
  recordsProcessed: number;
  recordsErrors: number;
  duration: number | null;
  errorMessage: string | null;
}

interface SyncStatus {
  isRunning: boolean;
  currentSync: {
    id: string;
    type: string;
    status: string;
    startedAt: string;
    recordsProcessed: number;
  } | null;
  recentLogs: SyncLog[];
}

interface SyncResult {
  message: string;
  status: string;
}

interface GenerateResult {
  message: string;
  cycle: number;
  electionsCreated: number;
  candidateLinksCreated: number;
  errors: number;
}

interface Deadline {
  id: string;
  title: string;
  date: string;
  type: 'registration' | 'election' | 'other';
  states: string[];
  description: string | null;
  urgent: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface DeadlinesResponse {
  deadlines: Deadline[];
}

interface DeadlineInput {
  title: string;
  date: string;
  type: 'registration' | 'election' | 'other';
  states: string[];
  description?: string;
  urgent?: boolean;
  isActive?: boolean;
}

interface DeadlineResult {
  message: string;
  deadline: Deadline;
}

/** `background`: asked by the page, not by someone using it, so it doesn't keep the session from ending. */
interface Asked { background?: boolean }
const asked = ({ background }: Asked): RequestInit => (background ? { headers: { 'x-admin-background': '1' } } : {});

class AdminAPI {
  private adminKey: string | null = null;
  /** Called when the API says the session is over, so the app can show the sign-in page. */
  onSessionExpired: (() => void) | null = null;

  setAdminKey(key: string) {
    this.adminKey = key;
    sessionStorage.setItem('adminKey', key);
  }

  getAdminKey(): string | null {
    if (!this.adminKey) {
      this.adminKey = sessionStorage.getItem('adminKey');
    }
    return this.adminKey;
  }

  clearAdminKey() {
    this.adminKey = null;
    sessionStorage.removeItem('adminKey');
  }

  /** Any admin endpoint, for feature modules that keep their own calls (see liveStreamsAPI). */
  request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    return this.fetch<T>(endpoint, options);
  }

  private async fetch<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    if (!API_URL) throw new Error('This build has no API address. Set VITE_API_URL and deploy again.');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    const adminKey = this.getAdminKey();
    if (adminKey) {
      headers['x-admin-key'] = adminKey;
    }

    const response = await fetch(`${API_URL}/api/admin${endpoint}`, {
      ...options,
      headers: {
        ...headers,
        ...options.headers,
      },
    });

    if (response.status === 401 && adminKey) {
      this.clearAdminKey();
      this.onSessionExpired?.();
      throw new Error('Your session has ended. Sign in again.');
    }
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Request failed' }));
      throw new Error(error.error || error.message || 'Request failed');
    }

    return response.json();
  }

  async verifyPassword(username: string, password: string): Promise<{ success: boolean; error?: string }> {
    try {
      const response = await this.fetch<{ success: boolean; token: string }>('/verify', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      this.setAdminKey(response.token);
      return { success: true };
    } catch (error) {
      // Provide more specific error messages
      if (error instanceof TypeError && error.message.includes('fetch')) {
        return { success: false, error: 'Cannot connect to server. Is the backend running?' };
      }
      if (error instanceof Error) {
        if (error.message.includes('CORS') || error.message.includes('NetworkError')) {
          return { success: false, error: 'Network error. Check if backend is running on correct port.' };
        }
        return { success: false, error: error.message };
      }
      return { success: false, error: 'Invalid credentials' };
    }
  }

  /** Ends the session on the server. Throws, and keeps the token so it can be tried again, when the server didn't answer. */
  async logout(): Promise<void> {
    try {
      await this.fetch<{ message: string }>('/logout', { method: 'POST' });
    } catch (error) {
      // A 401 has already cleared the token: the session was over.
      if (this.getAdminKey()) throw error;
    }
    this.clearAdminKey();
  }

  async getStats(options: Asked = {}): Promise<AdminStats> {
    return this.fetch<AdminStats>('/stats', asked(options));
  }

  async getSyncStatus(options: Asked = {}): Promise<SyncStatus> {
    return this.fetch<SyncStatus>('/sync-status', asked(options));
  }

  async triggerSync(): Promise<SyncResult> {
    return this.fetch<SyncResult>('/sync', { method: 'POST' });
  }

  async generateElections(cycle: number = 2026): Promise<GenerateResult> {
    return this.fetch<GenerateResult>(`/generate-elections?cycle=${cycle}`, { method: 'POST' });
  }

  // Deadline management methods
  async getDeadlines(): Promise<DeadlinesResponse> {
    return this.fetch<DeadlinesResponse>('/deadlines');
  }

  async createDeadline(deadline: DeadlineInput): Promise<DeadlineResult> {
    return this.fetch<DeadlineResult>('/deadlines', {
      method: 'POST',
      body: JSON.stringify(deadline),
    });
  }

  async updateDeadline(id: string, deadline: Partial<DeadlineInput>): Promise<DeadlineResult> {
    return this.fetch<DeadlineResult>(`/deadlines/${id}`, {
      method: 'PUT',
      body: JSON.stringify(deadline),
    });
  }

  async deleteDeadline(id: string): Promise<{ message: string }> {
    return this.fetch<{ message: string }>(`/deadlines/${id}`, {
      method: 'DELETE',
    });
  }
}

export const adminAPI = new AdminAPI();

interface LiveStreamRow {
  id: string;
  key: string;
  name: string;
  channelId: string | null;
  videoId: string | null;
  watchUrl: string;
  isEnabled: boolean;
  note: string | null;
  updatedAt: string;
}

/** Election-night Live coverage outlets (PLAN.md §4.7): /api/admin/live-streams. */
export const liveStreamsAPI = {
  list: () => adminAPI.request<{ shown: boolean; streams: LiveStreamRow[] }>('/live-streams'),
  update: (key: string, change: { input?: string | null; isEnabled?: boolean }) =>
    adminAPI.request<{ stream: LiveStreamRow }>(`/live-streams/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify(change) }),
  setPanel: (shown: boolean) => adminAPI.request<{ shown: boolean }>('/live-streams/panel', { method: 'PUT', body: JSON.stringify({ shown }) }),
};
export type { LiveStreamRow };
export type { AdminStats, SyncStatus, SyncLog, SyncResult, GenerateResult, Deadline, DeadlineInput, DeadlinesResponse };


/** Runtime off switches for the War Room's election-night extras: /api/admin/war-room/flags. */
export interface WarRoomFlagRow {
  name: string;
  label: string;
  enabled: boolean;
}
export const warRoomFlagsAPI = {
  list: () => adminAPI.request<{ flags: WarRoomFlagRow[] }>('/war-room/flags'),
  set: (name: string, enabled: boolean) =>
    adminAPI.request<{ name: string; enabled: boolean }>(`/war-room/flags/${encodeURIComponent(name)}`, { method: 'PUT', body: JSON.stringify({ enabled }) }),
};


/** Certification entries, recounts, deadlines and final rounds (#136, #153): /api/admin/certification. */
export type CertificationEventType = 'CERTIFIED' | 'RECOUNT_STARTED' | 'RECOUNT_COMPLETED' | 'CONTESTED' | 'CORRECTED';
export interface CertificationStateRow {
  state: string;
  races: number;
  certified: number;
  recount: number;
  contested: number;
  uncertified: string[];
  runoffs: string[];
  overdue: boolean;
  deadline: { deadline: string; sourceUrl: string; notes: string | null } | null;
}
export interface CertificationRaceTotals {
  race: string;
  contestId: string;
  lastChangedAt: string | null;
  totalVotes: number | null;
  candidates: Array<{ candidacyId: string; name: string; party: string | null; votes: number }>;
  advanced: string[];
  rankedChoice: Array<{ candidacyId: string; round: number; votes: number; isWinner: boolean }>;
}
export interface CertificationCount { race: string; totalVotes: number; votes: Array<{ candidacyId: string; votes: number }> }
export interface CertificationEntryBody {
  type: CertificationEventType;
  effectiveAt: string;
  sourceUrl: string;
  notes: string | null;
  races: string[] | null;
  counts: CertificationCount[] | null;
}
export interface CertificationPreviewRace {
  race: string;
  contestId: string;
  snapshotId: string | null;
  included: boolean;
  reason: string | null;
  warnings: string[];
  countsFrom: 'AS_COUNTED' | 'STATE';
  uncounted: boolean;
  lastUnofficialAsOf: string | null;
  lastUnofficialTotal: number | null;
  totalVotes: number | null;
  candidates: Array<{ candidacyId: string; name: string; party: string | null; lastUnofficial: number | null; votes: number; change: number | null }>;
}
export interface CertificationEntryRow {
  entryId: string;
  enteredAt: string;
  by: string;
  action: 'RECORD' | 'UNDO' | 'FINAL_ROUND';
  type: CertificationEventType | null;
  effectiveAt: string | null;
  sourceUrl: string;
  notes: string | null;
  races: string[];
  undone: string[];
}
const stateUrl = (state: string) => `/certification/${encodeURIComponent(state)}`;
const send = <T>(endpoint: string, method: 'POST' | 'PUT', body: unknown) => adminAPI.request<T>(endpoint, { method, body: JSON.stringify(body) });
export const certificationAPI = {
  list: () => adminAPI.request<{ states: CertificationStateRow[] }>('/certification'),
  totals: (state: string) => adminAPI.request<{ races: CertificationRaceTotals[] }>(`${stateUrl(state)}/totals`),
  entries: (state: string) => adminAPI.request<{ entries: CertificationEntryRow[] }>(`${stateUrl(state)}/entries`),
  refresh: (state: string) => send<{ status: string; message: string }>(`${stateUrl(state)}/refresh`, 'POST', {}),
  parseCounts: (state: string, text: string, race: string | null) =>
    send<{ counts: Array<Omit<CertificationCount, 'totalVotes'> & { totalVotes: number | null }>; problems: string[] }>(`${stateUrl(state)}/parse-counts`, 'POST', { text, race }),
  preview: (state: string, body: CertificationEntryBody) => send<{ races: CertificationPreviewRace[] }>(`${stateUrl(state)}/preview`, 'POST', body),
  record: (state: string, body: CertificationEntryBody & { expected: Record<string, string> }) =>
    send<{ entryId: string; races: string[]; leftOut: Array<{ race: string; reason: string }> }>(`${stateUrl(state)}/entries`, 'POST', body),
  undo: (state: string, body: { entryId: string; race: string | null }) => send<{ races: string[] }>(`${stateUrl(state)}/entries/undo`, 'POST', body),
  setDeadlines: (body: { text: string } | { deadlines: Array<{ state: string; deadline: string; sourceUrl: string; notes: string | null }> }) =>
    send<{ saved: string[] }>('/certification/deadlines', 'PUT', body),
  setFinalRound: (contestId: string, body: { expected: CertificationRaceTotals['rankedChoice']; round: number; sourceUrl: string; certifiedAt: string | null; tieNote: string | null; results: Array<{ candidacyId: string; votes: number; isWinner: boolean }> }) =>
    send<{ saved: number }>(`/certification/races/${encodeURIComponent(contestId)}/final-round`, 'PUT', body),
  settlementDisagreements: () => adminAPI.request<{ settled: number; disagreements: Array<{ race: string; market: string; settledOutcome: string; winner: string }> }>('/certification/settlements/disagreements'),
};


/** Who is running for president (specs/016-presidential-field): /api/admin/presidential-field. */
export type FieldParty = 'D' | 'R' | 'O';
export type FieldStatus = 'DECLARED' | 'EXPLORATORY' | 'WITHDRAWN' | 'DECLINED' | 'NOMINEE';
export interface FieldPersonBody {
  name: string;
  party: FieldParty;
  status: FieldStatus;
  /** YYYY-MM-DD, or null when not known. */
  statusDate: string | null;
  homeState: string | null;
  sourceUrl: string;
  fecCandidateId: string | null;
  notes: string | null;
}
export interface FieldPerson extends FieldPersonBody {
  id: string;
  key: string;
  createdBy: string;
  updatedBy: string;
  updatedAt: string;
}
export interface FieldSuggestion {
  name: string;
  fecName: string;
  party: FieldParty;
  partyName: string | null;
  fecCandidateId: string;
  firstFiled: string | null;
  sourceUrl: string;
}
const FIELD_URL = '/presidential-field';
export const presidentialFieldAPI = {
  list: () => adminAPI.request<{ candidates: FieldPerson[] }>(`${FIELD_URL}?cycle=2028`),
  add: (body: FieldPersonBody) => adminAPI.request<{ candidate: FieldPerson }>(FIELD_URL, { method: 'POST', body: JSON.stringify(body) }),
  update: (id: string, body: Partial<FieldPersonBody>) =>
    adminAPI.request<{ candidate: FieldPerson }>(`${FIELD_URL}/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  remove: (id: string) => adminAPI.request<{ removed: string }>(`${FIELD_URL}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  suggestions: () => adminAPI.request<{ suggestions: FieldSuggestion[]; filed: number; truncated: boolean }>(`${FIELD_URL}/suggestions?cycle=2028`),
};


/** News about the 2028 race (specs/021-2028-news): /api/admin/election-news. */
export type NewsRelation = 'ABOUT' | 'MAYBE' | 'NOT_RELATED';
export type NewsTopic = 'campaign' | 'polls' | 'congress' | 'white_house' | 'courts' | 'money' | 'voting' | 'results' | 'policy' | 'other';
export type NewsShow = 'shown' | 'about' | 'maybe' | 'not_related' | 'hidden' | 'all';
export interface NewsPerson { key: string; name: string; party: FieldParty }
export interface NewsArticle {
  id: string;
  headline: string;
  snippet: string | null;
  outlet: string;
  url: string;
  publishedAt: string;
  searches: string[];
  label: {
    relation: NewsRelation;
    topic: NewsTopic;
    isOpinion: boolean | null;
    people: NewsPerson[];
    parties: FieldParty[];
    hidden: boolean;
    source: 'CODE' | 'AI' | 'ADMIN';
    setBy: string | null;
    setAt: string;
  };
}
export interface NewsList {
  articles: NewsArticle[];
  total: number;
  page: number;
  pageSize: number;
  /** People an article can be marked as being about. */
  people: NewsPerson[];
}
export interface NewsRun {
  id: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  found: number;
  newArticles: number | null;
  perSearch: number | null;
  costUsd: number | null;
  reason: string | null;
}
export interface NewsStatus {
  enabled: boolean;
  problem: string | null;
  aiEnabled: boolean;
  spend: { last24hUsd: number; last30dUsd: number; dailyLimitUsd: number; monthlyLimitUsd: number };
  runs: NewsRun[];
}
/** Only what changes. People are keys. */
export interface NewsLabelChange { relation?: NewsRelation; topic?: NewsTopic; hidden?: boolean; people?: string[] }
const NEWS_URL = '/election-news';
export const electionNewsAPI = {
  list: ({ show, days, q, page }: { show: NewsShow; days: string; q: string; page: number }) =>
    adminAPI.request<NewsList>(`${NEWS_URL}?${new URLSearchParams({ show, days, q, page: String(page) })}`),
  status: () => adminAPI.request<NewsStatus>(`${NEWS_URL}/status`),
  relabel: (id: string, change: NewsLabelChange) =>
    adminAPI.request<NewsArticle>(`${NEWS_URL}/${encodeURIComponent(id)}/labels`, { method: 'POST', body: JSON.stringify(change) }),
};
