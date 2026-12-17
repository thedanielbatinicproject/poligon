/** The Postgres SQLSTATE of an error, looking through Drizzle's wrapper to the driver error. */
export function pgErrorCode(err: unknown): string | undefined {
  for (const candidate of [err, (err as { cause?: unknown } | null)?.cause]) {
    if (
      candidate &&
      typeof candidate === 'object' &&
      'code' in candidate &&
      typeof candidate.code === 'string'
    ) {
      return candidate.code;
    }
  }
  return undefined;
}

export const isUniqueViolation = (err: unknown) => pgErrorCode(err) === '23505';

/**
 * A delete or update blocked by a foreign key. Postgres 18 reports ON DELETE RESTRICT as
 * restrict_violation (23001); older versions and NO ACTION use foreign_key_violation (23503).
 */
export const isReferenceViolation = (err: unknown) => {
  const code = pgErrorCode(err);
  return code === '23503' || code === '23001';
};
