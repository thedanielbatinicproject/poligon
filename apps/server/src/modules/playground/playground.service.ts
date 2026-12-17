import { and, eq, lt, sql } from 'drizzle-orm';
import type { CurrentUser, PlaygroundQuota, TexEngine } from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { playgroundQuota } from '../../db/schema.js';
import { HttpError } from '../../http/errors.js';
import type { CompileOutcome, RenderService } from '../render/render.service.js';

/** Playground compiles are short: a sketch, not a thesis. */
const PLAYGROUND_TIMEOUT_MS = 30_000;
/** "Today" for the daily limit is the Croatian calendar day. */
const TODAY = sql`(now() at time zone 'Europe/Zagreb')::date`;

export class PlaygroundService {
  constructor(
    private readonly db: Database,
    private readonly render: RenderService,
    private readonly dailyLimit: number,
    private readonly maxTimeoutMs: number,
  ) {}

  private static clientKey(ip: string | undefined): string {
    return `ip:${ip ?? 'unknown'}`;
  }

  async quota(user: CurrentUser | undefined, ip: string | undefined): Promise<PlaygroundQuota> {
    if (user) return { unlimited: true };
    const [row] = await this.db
      .select({ count: playgroundQuota.count })
      .from(playgroundQuota)
      .where(
        and(
          eq(playgroundQuota.clientKey, PlaygroundService.clientKey(ip)),
          eq(playgroundQuota.day, TODAY),
        ),
      );
    return { unlimited: false, used: row?.count ?? 0, limit: this.dailyLimit };
  }

  /**
   * Take one compile from today's allowance, atomically: the row is only incremented while it
   * is below the limit, so parallel requests cannot overshoot it.
   */
  private async consume(ip: string | undefined): Promise<void> {
    const key = PlaygroundService.clientKey(ip);
    const rows = await this.db
      .insert(playgroundQuota)
      .values({ clientKey: key, day: TODAY, count: 1 })
      .onConflictDoUpdate({
        target: [playgroundQuota.clientKey, playgroundQuota.day],
        set: { count: sql`${playgroundQuota.count} + 1` },
        setWhere: lt(playgroundQuota.count, this.dailyLimit),
      })
      .returning({ count: playgroundQuota.count });
    if (rows.length === 0 || this.dailyLimit === 0) {
      throw new HttpError(
        429,
        'Dnevni limit kompajliranja za goste je potrošen. Prijavite se za neograničeno korištenje.',
        'playground_limit',
      );
    }
  }

  async compile(
    user: CurrentUser | undefined,
    ip: string | undefined,
    content: string,
    engine: TexEngine,
  ): Promise<CompileOutcome> {
    if (!user) await this.consume(ip);
    return this.render.compileStandalone(
      content,
      engine,
      Math.min(PLAYGROUND_TIMEOUT_MS, this.maxTimeoutMs),
    );
  }

  /** Old counters are useless; keep a week for abuse investigation. */
  async prune(): Promise<void> {
    await this.db.delete(playgroundQuota).where(lt(playgroundQuota.day, sql`${TODAY} - 7`));
  }
}
