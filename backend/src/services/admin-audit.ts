import type { Request, Response } from 'express';
import { prisma } from '../config/database.js';
import { getPollsDb } from '../config/polls-database.js';
import { PANEL_SETTING } from './live-streams.service.js';
import { readWarRoomFlags } from './war-room-flags.service.js';

/** Enough for any one row, and for a pasted list of certified counts; more is cut. */
const MAX_TEXT = 20_000;

/** POSTs that only read: a certification preview, pasted counts being checked, and the admin's own sign-out. */
const CHANGES_NOTHING = /^\/api\/admin\/(logout|certification\/[^/]+\/(preview|parse-counts))$/i;

/**
 * What a change is about to replace, by path. Certification entries and news labels aren't here: they keep every earlier
 * value themselves.
 */
const BEFORE: Array<[RegExp, (id: string) => Promise<unknown>]> = [
  [/^\/api\/admin\/deadlines\/([^/]+)$/i, (id) => prisma.deadline.findUnique({ where: { id } })],
  [/^\/api\/elections\/([^/]+)$/i, (id) => prisma.election.findUnique({ where: { id }, include: { candidateElections: true } })],
  [/^\/api\/admin\/live-streams\/panel$/i, () => prisma.appSetting.findUnique({ where: { key: PANEL_SETTING } })],
  [/^\/api\/admin\/live-streams\/([^/]+)$/i, (key) => prisma.liveStream.findUnique({ where: { key } })],
  [/^\/api\/admin\/war-room\/flags\/[^/]+$/i, () => readWarRoomFlags(prisma)],
  [/^\/api\/admin\/certification\/deadlines$/i, () => prisma.certificationDeadline.findMany({ orderBy: { stateCode: 'asc' } })],
  [/^\/api\/admin\/presidential-field\/([^/]+)$/i, (id) => prisma.presidentialCandidate.findUnique({ where: { id } })],
  [/^\/api\/admin\/polls\/([^/]+)\/(?:accept|reject)$/i, async (id) => getPollsDb()?.poll.findUnique({
    where: { id }, select: { status: true, reviewReason: true, raceCode: true, office: true, state: true, district: true, reviewedAt: true, reviewedBy: true },
  })],
];

async function readBefore(path: string): Promise<unknown> {
  for (const [pattern, read] of BEFORE) {
    const match = pattern.exec(path);
    if (match) return read(decodeURIComponent(match[1] ?? ''));
  }
  return null;
}

/** Through a Buffer, because a cut in the middle of a character would leave text Postgres refuses. */
const asText = (value: unknown) =>
  (value === null || value === undefined ? null : Buffer.from(JSON.stringify(value).slice(0, MAX_TEXT)).toString('utf8'));

/**
 * Called for every signed-in admin request. For one that changes something, reads what is there now and adds a row to
 * admin_audit once the request has been answered, whatever the answer was. A failure here is logged and never stops the
 * admin's work.
 */
export async function auditChange(
  req: Request, res: Response, admin: { adminUserId: string; username: string; sessionId: string },
): Promise<void> {
  const path = `${req.baseUrl}${req.path}`.replace(/\/+$/, '');
  if (req.method === 'GET' || req.method === 'HEAD' || CHANGES_NOTHING.test(path)) return;

  let before: unknown;
  try {
    before = await readBefore(path);
  } catch (error) {
    console.error('[admin-audit] Could not read the earlier value:', error instanceof Error ? error.name : 'unknown error');
    before = { unread: true };
  }
  const row = {
    ...admin,
    address: req.ip ?? null,
    method: req.method,
    path: req.originalUrl.slice(0, 500),
    before: asText(before),
    sent: asText(req.body),
  };
  // `close` comes after the answer is sent, and also when the browser leaves without waiting for one.
  res.once('close', () => {
    prisma.adminAudit.create({ data: { ...row, status: res.writableFinished ? res.statusCode : null } }).catch((error: unknown) => {
      console.error(`[admin-audit] NOT RECORDED: ${row.method} by admin ${row.adminUserId}:`, error instanceof Error ? error.name : 'unknown error');
    });
  });
}
