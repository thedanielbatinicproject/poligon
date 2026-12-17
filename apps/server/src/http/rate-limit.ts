import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';
import type { ApiError } from '@poligon/shared';

const tooMany: ApiError = {
  error: { code: 'rate_limited', message: 'Previše zahtjeva, pokušajte ponovno kasnije' },
};

function limiter(options: Partial<Options>) {
  return rateLimit({
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: tooMany,
    ...options,
  });
}

export type RateLimits = ReturnType<typeof createRateLimits>;

/** In-memory limits; enough for a single server process. `enabled = false` turns them off (tests). */
export function createRateLimits(enabled = true) {
  const skip = () => !enabled;
  return {
    api: limiter({ windowMs: 60_000, limit: 600, skip }),
    login: limiter({ windowMs: 15 * 60_000, limit: 10, skip, skipSuccessfulRequests: true }),
    register: limiter({ windowMs: 60 * 60_000, limit: 5, skip }),
    emailAction: limiter({ windowMs: 60 * 60_000, limit: 5, skip }),
    /** Per signed-in user, not per IP (used after requireUser). */
    render: limiter({
      windowMs: 60_000,
      limit: 20,
      skip,
      keyGenerator: (_req, res) => `user:${String(res.locals.user?.id)}`,
    }),
    /** Signed-in users by id, guests by IP. */
    playground: limiter({
      windowMs: 60_000,
      limit: 10,
      skip,
      keyGenerator: (req, res) =>
        res.locals.user
          ? `user:${String(res.locals.user.id)}`
          : `ip:${ipKeyGenerator(req.ip ?? '')}`,
    }),
    sendMessage: limiter({
      windowMs: 60_000,
      limit: 30,
      skip,
      keyGenerator: (_req, res) => `user:${String(res.locals.user?.id)}`,
    }),
  };
}
