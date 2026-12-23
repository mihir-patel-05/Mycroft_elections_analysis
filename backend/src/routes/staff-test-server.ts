import type { AddressInfo } from 'node:net';
import express, { type Router } from 'express';

/** Admin, researcher or sync routes on a throwaway server. `from` is the visitor's address, as a proxy would send it. */
export async function startStaffServer(mounts: Record<string, Router>) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  for (const [path, router] of Object.entries(mounts)) app.use(path, router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = (method: string, path: string, body?: unknown, { from = '192.0.2.10', headers = {} }: { from?: string; headers?: Record<string, string> } = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: { 'X-Forwarded-For': from, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { send, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
