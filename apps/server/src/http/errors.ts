import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { ApiError } from '@poligon/shared';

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

export const badRequest = (message: string, code = 'bad_request') =>
  new HttpError(400, message, code);
export const unauthorized = (message = 'Potrebna je prijava', code = 'unauthorized') =>
  new HttpError(401, message, code);
export const forbidden = (message = 'Nemate ovlasti za ovu radnju', code = 'forbidden') =>
  new HttpError(403, message, code);
export const notFound = (message = 'Nije pronađeno', code = 'not_found') =>
  new HttpError(404, message, code);

export const apiNotFound: RequestHandler = (req, _res, next) => {
  next(notFound(`No API route for ${req.method} ${req.originalUrl}`));
};

function zodFields(err: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  return fields;
}

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  let status: number;
  let body: ApiError;

  if (err instanceof HttpError) {
    status = err.status;
    body = { error: { code: err.code, message: err.message } };
  } else if (err instanceof ZodError) {
    status = 400;
    body = {
      error: { code: 'validation_failed', message: 'Neispravni podaci', fields: zodFields(err) },
    };
  } else {
    // Body parser errors carry a status (e.g. 400 for bad JSON, 413 for too large).
    status =
      typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
        ? err.status
        : 500;
    body =
      status >= 500
        ? { error: { code: 'internal_error', message: 'Greška na poslužitelju' } }
        : { error: { code: 'bad_request', message: 'Neispravan zahtjev' } };
  }

  if (status >= 500) req.log.error({ err }, 'Unhandled error');
  res.status(status).json(body);
};
