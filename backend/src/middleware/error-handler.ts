import { STATUS_CODES } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import { reportError } from '../services/monitoring/sentry.js';

const MAX_PATH = 200;

/**
 * The 4xx status of an error the caller made: a body that can't be read, or a path that isn't valid. Null for one of
 * ours. A provider's failed answer can carry a 4xx status too, so the status alone is not enough.
 */
function clientErrorStatus(err: Error & { status?: unknown; expose?: unknown }): number | null {
  if (typeof err.status !== 'number' || err.status < 400 || err.status > 499) return null;
  return err.expose === true || err instanceof URIError ? err.status : null;
}

/** Last in the app. `showDetails` puts the message and stack in the answer, for development only. */
export function errorHandler({ showDetails }: { showDetails: boolean }) {
  return (err: Error & { type?: unknown }, req: Request, res: Response, next: NextFunction) => {
    // An answer already on its way can only be cut off, which Express does.
    if (res.headersSent) return next(err);

    const status = clientErrorStatus(err);
    if (status !== null) {
      // Never the error itself: it holds the body as sent, and its message can quote it. That may be a password.
      console.warn(`[client error] ${status} ${typeof err.type === 'string' ? err.type : err.name} ${req.method} ${req.path.slice(0, MAX_PATH)}`);
      return res.status(status).json({ error: STATUS_CODES[status] ?? 'Bad Request', message: 'The request could not be read' });
    }

    // The stack starts with the name and message. Not the whole object, whose other fields can hold what a visitor sent.
    console.error('❌ Unhandled error:', err instanceof Error ? err.stack ?? err.message : 'something that is not an Error was thrown');
    // The route pattern when Express matched one, else the path; never the query string.
    reportError(err, { method: req.method, route: req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: showDetails ? err.message : 'Something went wrong',
      ...(showDetails && { stack: err.stack }),
    });
  };
}
