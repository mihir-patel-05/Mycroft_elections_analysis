import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Express 4 doesn't catch a rejected handler, so the request would hang. This passes the error on, and it becomes a 500. */
export const asyncHandler = (work: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    work(req, res).catch(next);
  };
