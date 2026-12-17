import { describe, expect, it } from 'vitest';
import type { AppEvent } from '../src/realtime/events.js';
import { createUser, setupTestApp } from './helpers.js';

const t = setupTestApp();

async function pair() {
  const ana = await createUser(t, 'student');
  const marko = await createUser(t, 'mentor');
  return { ana, marko };
}

function recordEvents() {
  const seen: AppEvent[] = [];
  const stop = t.events.subscribe((e) => seen.push(e));
  return { seen, stop };
}

describe('direct messages', () => {
  it('sends, lists conversations, counts unread and marks read', async () => {
    const { ana, marko } = await pair();
    const events = recordEvents();
    const sent = await ana.agent
      .post(`/api/messages/${marko.user.id}`)
      .send({ body: '  Pozdrav, imam pitanje  ' })
      .expect(201);
    expect(sent.body.message).toMatchObject({
      senderId: ana.user.id,
      recipientId: marko.user.id,
      body: 'Pozdrav, imam pitanje',
      readAt: null,
      deleted: false,
    });
    expect(events.seen).toEqual([
      { type: 'message.new', to: [ana.user.id, marko.user.id], message: sent.body.message },
    ]);
    await marko.agent.post(`/api/messages/${ana.user.id}`).send({ body: 'Izvoli' }).expect(201);
    await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: 'Hvala' }).expect(201);

    expect((await marko.agent.get('/api/messages/unread-count').expect(200)).body.count).toBe(2);
    const conversations = await marko.agent.get('/api/messages/conversations').expect(200);
    expect(conversations.body.items).toEqual([
      expect.objectContaining({
        partner: expect.objectContaining({ id: ana.user.id }),
        lastMessage: expect.objectContaining({ body: 'Hvala' }),
        unreadCount: 2,
        canReply: true,
      }),
    ]);

    await marko.agent.post(`/api/messages/${ana.user.id}/read`).expect(204);
    expect((await marko.agent.get('/api/messages/unread-count').expect(200)).body.count).toBe(0);
    expect(events.seen.at(-1)).toMatchObject({ type: 'message.read', readerId: marko.user.id });
    events.stop();
  });

  it('pages history newest first', async () => {
    const { ana, marko } = await pair();
    for (let i = 1; i <= 5; i++) {
      await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: `poruka ${i}` });
    }
    const first = await marko.agent.get(`/api/messages/${ana.user.id}?limit=3`).expect(200);
    expect(first.body.items.map((m: { body: string }) => m.body)).toEqual([
      'poruka 5',
      'poruka 4',
      'poruka 3',
    ]);
    expect(first.body.hasMore).toBe(true);
    const before = first.body.items.at(-1).id;
    const rest = await marko.agent.get(`/api/messages/${ana.user.id}?limit=3&before=${before}`);
    expect(rest.body.items.map((m: { body: string }) => m.body)).toEqual(['poruka 2', 'poruka 1']);
    expect(rest.body.hasMore).toBe(false);
  });

  it('a third person cannot read or delete the conversation', async () => {
    const { ana, marko } = await pair();
    const eve = await createUser(t, 'student');
    const sent = await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: 'tajna' });
    // Eve only ever sees her own conversation with whoever she names.
    const view = await eve.agent.get(`/api/messages/${ana.user.id}`).expect(200);
    expect(view.body.items).toEqual([]);
    await eve.agent.delete(`/api/messages/${ana.user.id}/${sent.body.message.id}`).expect(404);
    await eve.agent.delete(`/api/messages/${marko.user.id}/${sent.body.message.id}`).expect(404);
  });

  it('only the sender deletes a message, which leaves a placeholder for both', async () => {
    const { ana, marko } = await pair();
    const sent = await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: 'oops' });
    const id = sent.body.message.id;
    await marko.agent.delete(`/api/messages/${ana.user.id}/${id}`).expect(404);
    const deleted = await ana.agent.delete(`/api/messages/${marko.user.id}/${id}`).expect(200);
    expect(deleted.body.message).toMatchObject({ id, body: null, deleted: true });
    const history = await marko.agent.get(`/api/messages/${ana.user.id}`).expect(200);
    expect(history.body.items[0]).toMatchObject({ id, body: null, deleted: true });
    expect((await marko.agent.get('/api/messages/unread-count')).body.count).toBe(0);
    const row = await t.pool.query('select body from messages where id = $1', [id]);
    expect(row.rows[0].body).toBe('');
  });

  it('clearing a conversation hides it only for me, until a new message arrives', async () => {
    const { ana, marko } = await pair();
    await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: 'staro' });
    await marko.agent.delete(`/api/messages/${ana.user.id}`).expect(204);
    expect((await marko.agent.get('/api/messages/conversations')).body.items).toEqual([]);
    expect((await marko.agent.get('/api/messages/unread-count')).body.count).toBe(0);
    expect((await ana.agent.get('/api/messages/conversations')).body.items).toHaveLength(1);

    await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: 'novo' });
    const history = await marko.agent.get(`/api/messages/${ana.user.id}`).expect(200);
    expect(history.body.items.map((m: { body: string }) => m.body)).toEqual(['novo']);
  });

  it('rejects empty, oversized and self messages, and unknown users', async () => {
    const { ana, marko } = await pair();
    await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: '   ' }).expect(400);
    await ana.agent
      .post(`/api/messages/${marko.user.id}`)
      .send({ body: 'x'.repeat(4001) })
      .expect(400);
    const self = await ana.agent.post(`/api/messages/${ana.user.id}`).send({ body: 'hej' });
    expect(self.status).toBe(400);
    expect(self.body.error.code).toBe('self_message');
    await ana.agent.post('/api/messages/999999').send({ body: 'hej' }).expect(404);
    await t.agent().get('/api/messages/conversations').expect(401);
  });

  it('a disabled account keeps its history but cannot be messaged', async () => {
    const { ana, marko } = await pair();
    const admin = await createUser(t, 'admin');
    await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: 'prije' });
    await admin.agent
      .patch(`/api/admin/users/${marko.user.id}`)
      .send({ disabled: true })
      .expect(200);
    const history = await ana.agent.get(`/api/messages/${marko.user.id}`).expect(200);
    expect(history.body).toMatchObject({ canReply: false, items: [{ body: 'prije' }] });
    const res = await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: 'poslije' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('recipient_unavailable');
  });

  it('students do not see the partner email; mentors do', async () => {
    const { ana, marko } = await pair();
    await ana.agent.post(`/api/messages/${marko.user.id}`).send({ body: 'bok' });
    const anaView = await ana.agent.get('/api/messages/conversations');
    expect(anaView.body.items[0].partner.email).toBeUndefined();
    const markoView = await marko.agent.get('/api/messages/conversations');
    expect(markoView.body.items[0].partner.email).toBe(ana.user.email);
  });
});
