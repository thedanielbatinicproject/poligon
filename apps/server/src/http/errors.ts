import type { ErrorRequestHandler, RequestHandler } from 'express';

/** An error whose message is safe to show to the client. */
export class HttpError extends Error {
  override name = 'HttpError';
  constructor(
    readonly status: number,
    message: string,
    readonly code = 'error',
  ) {
    super(message);
  }
}

export const apiNotFound: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, `No API route for ${req.method} ${req.originalUrl}`, 'not_found'));
};

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  // Body parser errors carry a status (e.g. 400 for bad JSON, 413 for too large).
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
      ? err.status
      : 500;
  if (status >= 500) req.log.error({ err }, 'Unhandled error');
  res.status(status).json({
    error: {
      code: status >= 500 ? 'internal_error' : 'bad_request',
      message: status >= 500 ? 'Internal server error' : 'Bad request',
    },
  });
};
