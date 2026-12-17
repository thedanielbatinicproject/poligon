import { and, desc, eq, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import {
  messageHistoryQuerySchema,
  type Conversation,
  type CurrentUser,
  type Message,
  type MessageHistory,
  type MessageHistoryQuery,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { conversationClears, messages, users } from '../../db/schema.js';
import { badRequest, notFound } from '../../http/errors.js';
import type { EventBus } from '../../realtime/events.js';
import { publicUserColumns, toPublicUser } from '../users/public-user.js';

type MessageRow = typeof messages.$inferSelect;

function toMessage(row: MessageRow): Message {
  const deleted = row.deletedAt !== null;
  return {
    id: row.id,
    senderId: row.senderId,
    recipientId: row.recipientId,
    body: deleted ? null : row.body,
    sentAt: row.sentAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
    deleted,
  };
}

export class MessagesService {
  constructor(
    private readonly db: Database,
    private readonly events: EventBus,
  ) {}

  /** Messages between `me` and `partner`, minus whatever `me` has cleared. */
  private between(me: number, partner: number, clearedUpTo: number): SQL {
    return and(
      or(
        and(eq(messages.senderId, me), eq(messages.recipientId, partner)),
        and(eq(messages.senderId, partner), eq(messages.recipientId, me)),
      ),
      sql`${messages.id} > ${clearedUpTo}`,
    )!;
  }

  private async clearedUpTo(me: number, partner: number): Promise<number> {
    const [row] = await this.db
      .select({ upTo: conversationClears.clearedUpTo })
      .from(conversationClears)
      .where(and(eq(conversationClears.userId, me), eq(conversationClears.partnerId, partner)));
    return row?.upTo ?? 0;
  }

  private async partner(viewer: CurrentUser, partnerId: number) {
    if (partnerId === viewer.id)
      throw badRequest('Ne možete slati poruke sami sebi', 'self_message');
    const [row] = await this.db
      .select({ ...publicUserColumns, disabledAt: users.disabledAt })
      .from(users)
      .where(eq(users.id, partnerId));
    if (!row) throw notFound('Korisnik nije pronađen');
    return { user: toPublicUser(row, viewer.role), canReply: row.disabledAt === null };
  }

  /** Everyone I have a (not cleared) conversation with, most recent first. */
  async conversations(viewer: CurrentUser): Promise<Conversation[]> {
    const me = viewer.id;
    const result = await this.db.execute<{
      partner_id: number;
      last_id: string;
      unread: number;
    }>(sql`
      with mine as (
        select m.id, m.recipient_id, m.read_at, m.deleted_at,
               case when m.sender_id = ${me} then m.recipient_id else m.sender_id end as partner_id
        from ${messages} m
        where m.sender_id = ${me} or m.recipient_id = ${me}
      ), visible as (
        select mine.* from mine
        left join ${conversationClears} c on c.user_id = ${me} and c.partner_id = mine.partner_id
        where mine.id > coalesce(c.cleared_up_to, 0)
      )
      select partner_id,
             max(id)::text as last_id,
             (count(*) filter (where recipient_id = ${me} and read_at is null and deleted_at is null))::int as unread
      from visible
      group by partner_id
      order by max(id) desc
      limit 200`);
    const rows = result.rows;
    if (rows.length === 0) return [];

    const [lastMessages, partners] = await Promise.all([
      this.db
        .select()
        .from(messages)
        .where(
          inArray(
            messages.id,
            rows.map((r) => Number(r.last_id)),
          ),
        ),
      this.db
        .select({ ...publicUserColumns, disabledAt: users.disabledAt })
        .from(users)
        .where(
          inArray(
            users.id,
            rows.map((r) => r.partner_id),
          ),
        ),
    ]);
    const messageById = new Map(lastMessages.map((m) => [m.id, m]));
    const partnerById = new Map(partners.map((p) => [p.id, p]));
    return rows.flatMap((r) => {
      const last = messageById.get(Number(r.last_id));
      const partner = partnerById.get(r.partner_id);
      if (!last || !partner) return [];
      return [
        {
          partner: toPublicUser(partner, viewer.role),
          lastMessage: toMessage(last),
          unreadCount: r.unread,
          canReply: partner.disabledAt === null,
        },
      ];
    });
  }

  async unreadCount(viewer: CurrentUser): Promise<number> {
    const result = await this.db.execute<{ n: number }>(sql`
      select count(*)::int as n
      from ${messages} m
      left join ${conversationClears} c on c.user_id = ${viewer.id} and c.partner_id = m.sender_id
      where m.recipient_id = ${viewer.id} and m.read_at is null and m.deleted_at is null
        and m.id > coalesce(c.cleared_up_to, 0)`);
    return result.rows[0]?.n ?? 0;
  }

  async history(
    viewer: CurrentUser,
    partnerId: number,
    rawQuery: MessageHistoryQuery,
  ): Promise<MessageHistory> {
    const query = messageHistoryQuerySchema.parse(rawQuery);
    const partner = await this.partner(viewer, partnerId);
    const cleared = await this.clearedUpTo(viewer.id, partnerId);
    const where = and(
      this.between(viewer.id, partnerId, cleared),
      query.before ? lt(messages.id, query.before) : undefined,
    );
    const rows = await this.db
      .select()
      .from(messages)
      .where(where)
      .orderBy(desc(messages.id))
      .limit(query.limit + 1);
    return {
      partner: partner.user,
      canReply: partner.canReply,
      items: rows.slice(0, query.limit).map(toMessage),
      hasMore: rows.length > query.limit,
    };
  }

  async send(viewer: CurrentUser, partnerId: number, body: string): Promise<Message> {
    const partner = await this.partner(viewer, partnerId);
    if (!partner.canReply) {
      throw badRequest('Korisnik više ne može primati poruke', 'recipient_unavailable');
    }
    const [row] = await this.db
      .insert(messages)
      .values({ senderId: viewer.id, recipientId: partnerId, body })
      .returning();
    const message = toMessage(row!);
    this.events.publish({ type: 'message.new', to: [viewer.id, partnerId], message });
    return message;
  }

  /** Mark everything the partner sent me (up to now) as read. */
  async markRead(viewer: CurrentUser, partnerId: number): Promise<void> {
    await this.partner(viewer, partnerId);
    const updated = await this.db
      .update(messages)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(messages.senderId, partnerId),
          eq(messages.recipientId, viewer.id),
          isNull(messages.readAt),
        ),
      )
      .returning({ id: messages.id });
    if (updated.length === 0) return;
    const upTo = Math.max(...updated.map((m) => m.id));
    this.events.publish({
      type: 'message.read',
      to: [viewer.id, partnerId],
      readerId: viewer.id,
      partnerId,
      upTo,
    });
  }

  /** The sender deletes a message for both sides; a placeholder stays in the history. */
  async deleteMessage(viewer: CurrentUser, partnerId: number, messageId: number): Promise<Message> {
    const [row] = await this.db
      .update(messages)
      .set({ deletedAt: new Date(), body: '' })
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.senderId, viewer.id),
          eq(messages.recipientId, partnerId),
          isNull(messages.deletedAt),
        ),
      )
      .returning();
    if (!row) throw notFound('Poruka nije pronađena');
    const message = toMessage(row);
    this.events.publish({ type: 'message.deleted', to: [viewer.id, partnerId], message });
    return message;
  }

  /** Hide the whole conversation from me (the partner still sees it). */
  async clearConversation(viewer: CurrentUser, partnerId: number): Promise<void> {
    await this.partner(viewer, partnerId);
    const [last] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(this.between(viewer.id, partnerId, 0))
      .orderBy(desc(messages.id))
      .limit(1);
    if (!last) return;
    await this.db
      .insert(conversationClears)
      .values({ userId: viewer.id, partnerId, clearedUpTo: last.id })
      .onConflictDoUpdate({
        target: [conversationClears.userId, conversationClears.partnerId],
        set: { clearedUpTo: last.id },
      });
  }
}
