import { randomBytes } from 'node:crypto';

/** Published in this repository, so it can sign tokens only on a developer's machine. */
export const PLACEHOLDER_RESEARCHER_SECRET = 'dev-researcher-secret-change-me';

/**
 * What to change when the API runs on Railway without NODE_ENV=production. It would otherwise act as a development server:
 * error details in answers, localhost origins, and the published researcher secret. Refusing to start could take a
 * running site down, so it starts with the safe values and says so.
 */
export function deployedMode(settings: NodeJS.ProcessEnv, researcherSecret: string): { NODE_ENV?: 'production'; RESEARCHER_JWT_SECRET?: string; warnings: string[] } {
  // Railway sets these on a deployment only, not for `railway run` on a developer's machine.
  const deployed = Boolean(settings.RAILWAY_DEPLOYMENT_ID || settings.RAILWAY_REPLICA_ID);
  if (!deployed || settings.NODE_ENV === 'production') return { warnings: [] };
  const missing = !settings.NODE_ENV;
  const placeholder = researcherSecret === PLACEHOLDER_RESEARCHER_SECRET;
  return {
    ...(missing ? { NODE_ENV: 'production' as const } : {}),
    // Nobody can know this one. Researchers have to sign in again after each restart until a real one is set.
    ...(placeholder ? { RESEARCHER_JWT_SECRET: randomBytes(32).toString('hex') } : {}),
    warnings: [
      missing ? 'NODE_ENV is not set on this deployment, so the API runs as production. Set NODE_ENV=production.'
        : `NODE_ENV is ${settings.NODE_ENV} on this deployment, so production safeguards are off. Set NODE_ENV=production.`,
      ...(placeholder ? ['RESEARCHER_JWT_SECRET is not set, so a random one is used until the next restart. Set one of at least 32 characters before setting NODE_ENV=production.']
        : researcherSecret.length < 32 ? ['RESEARCHER_JWT_SECRET is shorter than 32 characters. Set a longer one before setting NODE_ENV=production, or the API will not start.'] : []),
    ],
  };
}
