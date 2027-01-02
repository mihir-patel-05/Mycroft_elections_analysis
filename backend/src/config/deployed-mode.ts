import { isPlaceholder } from './placeholders.js';

export function usableResearcherSecret(value: string): boolean {
  return value.trim().length >= 32 && !isPlaceholder(value);
}

/** Railway sets these IDs only on a deployment, not during local development with Railway variables.
 * Preserve startup for a deployment with no explicit production setting, but never use a weak signing key.
 */
export function deployedMode(settings: NodeJS.ProcessEnv, researcherSecret: string): { NODE_ENV?: 'production'; warnings: string[] } {
  const deployed = Boolean(settings.RAILWAY_DEPLOYMENT_ID || settings.RAILWAY_REPLICA_ID);
  if (!deployed || settings.NODE_ENV === 'production') return { warnings: [] };
  return {
    NODE_ENV: 'production',
    warnings: [
      'Railway deployment detected. Running with production safeguards. Set NODE_ENV=production.',
      ...(usableResearcherSecret(researcherSecret) ? [] : [
        'RESEARCHER_JWT_SECRET is missing, short or a placeholder, so a random one is used until restart. Set a secret of at least 32 characters before setting NODE_ENV=production.',
      ]),
    ],
  };
}
