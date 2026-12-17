import { badRequest } from './errors.js';

/** A positive integer route parameter, or a 400. */
export function idParam(value: unknown, name = 'id'): number {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647)
    throw badRequest(`Neispravan ${name}`, 'invalid_id');
  return id;
}
