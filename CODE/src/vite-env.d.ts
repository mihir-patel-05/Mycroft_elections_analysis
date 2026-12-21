/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FEATURE_ELECTION_DASHBOARD?: string;
  readonly VITE_RESULTS_PROVIDER_MOCK_ENABLED?: string;
  readonly VITE_FEATURE_NEW_FRONTEND?: string;
  readonly VITE_MAP_STYLE_URL?: string;
  // Monitoring (specs/014-monitoring). A DSN and a website ID are public by design.
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_SENTRY_RELEASE?: string;
  readonly VITE_SENTRY_ENVIRONMENT?: string;
  readonly VITE_UMAMI_WEBSITE_ID?: string;
  readonly VITE_UMAMI_SCRIPT_URL?: string;
  readonly VITE_UMAMI_DOMAINS?: string;
  readonly VITE_FEATURE_DEMOGRAPHICS?: string;
  readonly VITE_FEATURE_MARKET_HISTORY?: string;
  readonly VITE_FEATURE_MOVERS?: string;
  readonly VITE_FEATURE_PAST_RESULTS?: string;
  readonly VITE_FEATURE_SIMULATOR?: string;
  readonly VITE_FEATURE_ECONOMY?: string;
  readonly VITE_FEATURE_ODDS_MAP?: string;
  readonly VITE_FEATURE_POLLS?: string;
  readonly VITE_FEATURE_NATIONAL_POLLS?: string;
  readonly VITE_FEATURE_NEWS?: string;
  readonly VITE_FEATURE_WAR_ROOM?: string;
  readonly VITE_FEATURE_ACCOUNTS?: string;
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
