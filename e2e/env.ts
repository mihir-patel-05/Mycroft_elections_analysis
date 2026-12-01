/** Addresses the smoke tests use. The web build must be given the same API address (VITE_API_URL). */
const apiPort = Number(process.env.E2E_API_PORT ?? 3001);
const webPort = Number(process.env.E2E_WEB_PORT ?? 4173);

export const ports = { api: apiPort, web: webPort };
export const apiUrl = `http://127.0.0.1:${apiPort}`;
export const webUrl = `http://127.0.0.1:${webPort}`;
