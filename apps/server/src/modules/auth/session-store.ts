import { and, eq, lt, ne, sql } from 'drizzle-orm';
import session, { type SessionData } from 'express-session';
import type { Database } from '../../db/client.js';
import { sessions } from '../../db/schema.js';

type Callback = (err?: unknown) => void;

/** Do not write last_seen_at more often than this for the same session. */
const TOUCH_INTERVAL_MS = 60_000;

/**
 * express-session store backed by the `sessions` table. The user id, IP and user agent are
 * stored in their own columns so sessions can be listed and revoked per user.
 */
export class PgSessionStore extends session.Store {
  private readonly lastTouch = new Map<string, number>();

  constructor(
    private readonly db: Database,
    private readonly ttlMs: number,
  ) {
    super();
  }

  private expiry(sess: SessionData): Date {
    const expires = sess.cookie?.expires;
    return expires ? new Date(expires) : new Date(Date.now() + this.ttlMs);
  }

  override get(sid: string, cb: (err: unknown, session?: SessionData | null) => void): void {
    this.db
      .select({ data: sessions.data })
      .from(sessions)
      .where(and(eq(sessions.sid, sid), sql`${sessions.expiresAt} > now()`))
      .then((rows) => cb(null, (rows[0]?.data as SessionData | undefined) ?? null))
      .catch((err: unknown) => cb(err));
  }

  override set(sid: string, sess: SessionData, cb?: Callback): void {
    const values = {
      userId: sess.userId ?? null,
      data: sess,
      ipAddress: sess.client?.ip ?? null,
      userAgent: sess.client?.userAgent ?? null,
      expiresAt: this.expiry(sess),
      lastSeenAt: new Date(),
    };
    this.lastTouch.set(sid, Date.now());
    this.db
      .insert(sessions)
      .values({ sid, ...values })
      .onConflictDoUpdate({ target: sessions.sid, set: values })
      .then(() => cb?.())
      .catch((err: unknown) => cb?.(err));
  }

  override touch(sid: string, sess: SessionData, cb?: Callback): void {
    const now = Date.now();
    if (now - (this.lastTouch.get(sid) ?? 0) < TOUCH_INTERVAL_MS) return void cb?.();
    this.lastTouch.set(sid, now);
    this.db
      .update(sessions)
      .set({ expiresAt: this.expiry(sess), lastSeenAt: new Date(now) })
      .where(eq(sessions.sid, sid))
      .then(() => cb?.())
      .catch((err: unknown) => cb?.(err));
  }

  override destroy(sid: string, cb?: Callback): void {
    this.lastTouch.delete(sid);
    this.db
      .delete(sessions)
      .where(eq(sessions.sid, sid))
      .then(() => cb?.())
      .catch((err: unknown) => cb?.(err));
  }

  /** Log a user out everywhere, optionally keeping one session (the current one). */
  async destroyUserSessions(userId: number, exceptSid?: string): Promise<void> {
    await this.db
      .delete(sessions)
      .where(
        exceptSid
          ? and(eq(sessions.userId, userId), ne(sessions.sid, exceptSid))
          : eq(sessions.userId, userId),
      );
  }

  async pruneExpired(): Promise<void> {
    await this.db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    if (this.lastTouch.size > 10_000) this.lastTouch.clear();
  }
}
