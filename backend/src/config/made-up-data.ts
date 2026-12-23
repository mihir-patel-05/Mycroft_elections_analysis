/**
 * The settings that put invented vote counts on the results API. A value copied from a test setup must not reach the
 * live site, so with NODE_ENV=production they are read as off unless ALLOW_MADE_UP_RESULTS says they are meant.
 * They are switched off rather than refused: a stray setting should not take the site down.
 */
export const MADE_UP_DATA_SETTINGS = ['RESULTS_PROVIDER_MOCK_ENABLED', 'CIVICAPI_ACCEPT_TEST_DATA'] as const;

type Settings = Record<(typeof MADE_UP_DATA_SETTINGS)[number] | 'ALLOW_MADE_UP_RESULTS', 'true' | 'false'> & { NODE_ENV: string };

/** The settings that are on and must be read as off. */
export function refusedMadeUpData(settings: Settings): Array<(typeof MADE_UP_DATA_SETTINGS)[number]> {
  if (settings.NODE_ENV !== 'production' || settings.ALLOW_MADE_UP_RESULTS === 'true') return [];
  return MADE_UP_DATA_SETTINGS.filter((name) => settings[name] === 'true');
}
