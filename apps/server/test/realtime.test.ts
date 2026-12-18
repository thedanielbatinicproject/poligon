import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { attachRealtime } from '../src/realtime/index.js';
import { createDocumentType, createUser, ORIGIN, setupTestApp } from './helpers.js';

const t = setupTestApp();
let server: http.Server;
let realtime: ReturnType<typeof attachRealtime>;
let base: string;

beforeAll(async () => {
  server = http.createServer(t.app);
  realtime = attachRealtime(server, {
    db: t.db,
    auth: t.auth,
    sessionStore: t.sessionStore,
    documents: t.documents,
    files: t.files,
    comments: t.comments,
    storage: t.storage,
    events: t.events,
    sessionSecret: t.config.session.secret,
    allowedOrigin: t.config.publicOrigin,
    logger: t.logger,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});

// Let every editing session finish saving before the next test empties the tables.
afterEach(async () => {
  await realtime.yjs.settled();
});

afterAll(async () => {
  await realtime.close();
  await new Promise((resolve) => server.close(resolve));
});

async function until(check: () => boolean | Promise<boolean>, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out waiting for condition');
}

/** A y-websocket client authenticated with a session cookie, like the editor in a browser. */
function editor(documentId: number, cookie: string, origin = ORIGIN) {
  class CookieWebSocket extends WebSocket {
    constructor(url: string, protocols?: string | string[]) {
      super(url, protocols, { headers: { cookie, origin } });
    }
  }
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`ws://${base}/yjs`, String(documentId), doc, {
    WebSocketPolyfill: CookieWebSocket as unknown as typeof globalThis.WebSocket,
    disableBc: true,
    maxBackoffTime: 200,
  });
  const closes: number[] = [];
  provider.on('connection-close', (event: CloseEvent | null) => {
    if (event) closes.push(event.code);
  });
  return {
    doc,
    provider,
    closes,
    text: doc.getText('codemirror'),
    synced: () => until(() => provider.synced),
    destroy: () => provider.destroy(),
  };
}

/** Raw handshake result for clients that should be refused. */
function handshake(path: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://${base}${path}`, { headers });
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.on('open', () => {
      ws.close();
      resolve(101);
    });
    ws.on('error', () => {});
  });
}

async function setup() {
  const type = await createDocumentType(t);
  const mentor = await createUser(t, 'mentor');
  const student = await createUser(t, 'student');
  const viewer = await createUser(t, 'student');
  const outsider = await createUser(t, 'student');
  const doc = await mentor.agent
    .post('/api/documents')
    .send({ title: 'Rad', typeId: type.id, latexContent: 'Početak.' })
    .expect(201);
  const id = doc.body.document.id as number;
  await mentor.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: student.user.id, role: 'editor' });
  await mentor.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: viewer.user.id, role: 'viewer' });
  return { id, mentor, student, viewer, outsider };
}

const savedContent = async (id: number) =>
  (await t.pool.query('select latex_content from documents where id = $1', [id])).rows[0]
    .latex_content as string;

describe('accepting suggested changes', () => {
  const anchor = (text: Y.Text, index: number, assoc = 0) =>
    Buffer.from(
      Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, index, assoc)),
    ).toString('base64');

  it('replaces the anchored text in the live document, unless it changed meanwhile', async () => {
    const s = await setup();
    const a = editor(s.id, s.student.cookie);
    await a.synced();
    expect(a.text.toString()).toBe('Početak.');
    // Suggest "Kraj" for "Početak" (0..7); anchors move with edits before it.
    const sug = await s.mentor.agent
      .post(`/api/documents/${s.id}/comments`)
      .send({
        body: 'Bolje ovako',
        anchorStart: anchor(a.text, 0),
        anchorEnd: anchor(a.text, 7, -1),
        quote: 'Početak',
        suggestion: 'Kraj',
      })
      .expect(201);
    a.text.insert(0, 'Uvod: ');
    await until(async () => (await realtime.yjs.liveText(s.id)) === 'Uvod: Početak.');

    const ok = await s.student.agent
      .post(`/api/documents/${s.id}/comments/${sug.body.comment.id}/accept`)
      .expect(200);
    expect(ok.body.comment).toMatchObject({
      state: 'accepted',
      resolvedBy: { id: s.student.user.id },
    });
    await until(() => a.text.toString() === 'Uvod: Kraj.');
    await until(async () => (await savedContent(s.id)) === 'Uvod: Kraj.');

    // Someone edits the quoted text: the suggestion no longer applies by itself.
    const stale = await s.mentor.agent
      .post(`/api/documents/${s.id}/comments`)
      .send({
        body: '',
        anchorStart: anchor(a.text, 6),
        anchorEnd: anchor(a.text, 10, -1),
        quote: 'Kraj',
        suggestion: 'Svršetak',
      })
      .expect(201);
    a.text.insert(8, 'XX');
    await until(async () => (await realtime.yjs.liveText(s.id)) === 'Uvod: KrXXaj.');
    const res = await s.mentor.agent
      .post(`/api/documents/${s.id}/comments/${stale.body.comment.id}/accept`)
      .expect(409);
    expect(res.body.error.code).toBe('suggestion_stale');
    expect(a.text.toString()).toBe('Uvod: KrXXaj.');
    a.destroy();
  });

  it('works when nobody has the document open', async () => {
    const s = await setup();
    const a = editor(s.id, s.student.cookie);
    await a.synced();
    const body = {
      body: '',
      anchorStart: anchor(a.text, 0),
      anchorEnd: anchor(a.text, 7, -1),
      quote: 'Početak',
      suggestion: 'Start',
    };
    a.destroy();
    await realtime.yjs.settled();
    const sug = await s.mentor.agent.post(`/api/documents/${s.id}/comments`).send(body);
    await s.mentor.agent
      .post(`/api/documents/${s.id}/comments/${sug.body.comment.id}/accept`)
      .expect(200);
    await realtime.yjs.settled();
    expect(await savedContent(s.id)).toBe('Start.');
  });
});

describe('project files edited live', () => {
  const fileText = async (id: number) => {
    const row = (await t.pool.query('select storage_key from files where id = $1', [id])).rows[0];
    return (await t.storage.read(row.storage_key as string)).toString('utf8');
  };

  it('seeds uploaded text files, saves edits to storage and takes API replacements', async () => {
    const s = await setup();
    // Uploaded before anyone opened the editor: read from storage when the room opens.
    const bib = await s.mentor.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', Buffer.from('@book{a,title={A}}'), 'izvori.bib')
      .expect(201);
    const bibId = bib.body.file.id as number;
    await realtime.yjs.settled();

    const a = editor(s.id, s.student.cookie);
    const b = editor(s.id, s.mentor.cookie);
    await Promise.all([a.synced(), b.synced()]);
    const aBib = a.doc.getText(`file:${bibId}`);
    const bBib = b.doc.getText(`file:${bibId}`);
    expect(aBib.toString()).toBe('@book{a,title={A}}');

    aBib.insert(aBib.length, '\n@book{b,title={B}}');
    await until(() => bBib.toString().includes('{b,'));
    await until(async () => (await fileText(bibId)).includes('{b,'));

    // A new file created while editing appears in the open editors.
    const ch = await s.mentor.agent
      .post(`/api/documents/${s.id}/files/text`)
      .send({ name: 'poglavlja/uvod.tex', content: 'Uvod.' })
      .expect(201);
    const chId = ch.body.file.id as number;
    await until(() => a.doc.getText(`file:${chId}`).toString() === 'Uvod.');

    // Replacing the file through the API replaces the live text too.
    await s.mentor.agent
      .post(`/api/documents/${s.id}/files?replace=true`)
      .attach('file', Buffer.from('@misc{c}'), 'izvori.bib')
      .expect(201);
    await until(() => aBib.toString() === '@misc{c}');

    // Viewers cannot change files either.
    const v = editor(s.id, s.viewer.cookie);
    await v.synced();
    v.doc.getText(`file:${chId}`).insert(0, 'HACK ');
    await new Promise((r) => setTimeout(r, 200));
    expect(await realtime.yjs.liveFileText(s.id, chId)).toBe('Uvod.');

    // Downloading flushes pending edits first.
    a.doc.getText(`file:${chId}`).insert(5, ' Dalje.');
    await until(async () => (await realtime.yjs.liveFileText(s.id, chId)) === 'Uvod. Dalje.');
    const dl = await s.mentor.agent.get(ch.body.file.url).expect(200);
    expect(dl.text).toBe('Uvod. Dalje.');

    a.destroy();
    b.destroy();
    v.destroy();
    await realtime.yjs.settled();
    // The next session continues from history, still in step with storage.
    const c = editor(s.id, s.student.cookie);
    await c.synced();
    expect(c.doc.getText(`file:${chId}`).toString()).toBe('Uvod. Dalje.');
    expect(c.doc.getText(`file:${bibId}`).toString()).toBe('@misc{c}');
    c.destroy();
  });
});

describe('live editing (Yjs)', () => {
  it('starts from the saved text, merges concurrent edits and saves them', async () => {
    const s = await setup();
    const a = editor(s.id, s.mentor.cookie);
    const b = editor(s.id, s.student.cookie);
    await Promise.all([a.synced(), b.synced()]);
    expect(a.text.toString()).toBe('Početak.');

    a.text.insert(0, 'A: ');
    b.text.insert(b.text.length, ' B.');
    await until(() => a.text.toString() === b.text.toString() && a.text.toString().includes(' B.'));
    expect(a.text.toString()).toBe('A: Početak. B.');

    a.destroy();
    b.destroy();
    await until(async () => (await savedContent(s.id)) === 'A: Početak. B.');

    // A later session continues from the stored history, not from scratch.
    const c = editor(s.id, s.student.cookie);
    await c.synced();
    expect(c.text.toString()).toBe('A: Početak. B.');
    c.destroy();
  });

  it('viewers receive the text but cannot change it', async () => {
    const s = await setup();
    const writer = editor(s.id, s.mentor.cookie);
    const reader = editor(s.id, s.viewer.cookie);
    await Promise.all([writer.synced(), reader.synced()]);
    reader.text.insert(0, 'HACK ');
    writer.text.insert(writer.text.length, ' ok');
    await until(() => reader.text.toString().endsWith(' ok'));
    await new Promise((r) => setTimeout(r, 200));
    expect(writer.text.toString()).toBe('Početak. ok');
    expect(await realtime.yjs.liveText(s.id)).toBe('Početak. ok');
    writer.destroy();
    reader.destroy();
  });

  it('refuses outsiders, anonymous users and other origins', async () => {
    const s = await setup();
    expect(await handshake(`/yjs/${s.id}`, { cookie: s.outsider.cookie, origin: ORIGIN })).toBe(
      404,
    );
    expect(await handshake(`/yjs/${s.id}`, { origin: ORIGIN })).toBe(401);
    expect(
      await handshake(`/yjs/${s.id}`, { cookie: s.mentor.cookie, origin: 'https://evil.example' }),
    ).toBe(403);
    expect(await handshake(`/yjs/${s.id}`, { cookie: s.mentor.cookie, origin: ORIGIN })).toBe(101);
  });

  it('shows the real name on cursors, whatever the client claims', async () => {
    const s = await setup();
    const a = editor(s.id, s.student.cookie);
    const b = editor(s.id, s.mentor.cookie);
    await Promise.all([a.synced(), b.synced()]);
    a.provider.awareness.setLocalStateField('user', { name: 'Profesor X', color: '#000' });
    await until(() =>
      [...b.provider.awareness.getStates().values()].some(
        (st) => st.user?.id === s.student.user.id,
      ),
    );
    const seen = [...b.provider.awareness.getStates().values()].find(
      (st) => st.user?.id === s.student.user.id,
    );
    expect(seen!.user.name).toBe(`${s.student.user.firstName} ${s.student.user.lastName}`);
    expect(seen!.user.name).not.toBe('Profesor X');
    a.destroy();
    b.destroy();
  });

  it('a text saved through the API reaches open editors', async () => {
    const s = await setup();
    const a = editor(s.id, s.student.cookie);
    await a.synced();
    await s.mentor.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: 'Novi tekst' })
      .expect(204);
    await until(() => a.text.toString() === 'Novi tekst');
    a.destroy();
    await until(async () => (await realtime.yjs.liveText(s.id)) === null);
    const b = editor(s.id, s.student.cookie);
    await b.synced();
    expect(b.text.toString()).toBe('Novi tekst');
    b.destroy();
  });

  it('a version saved right after typing includes the last keystrokes', async () => {
    const s = await setup();
    const a = editor(s.id, s.mentor.cookie);
    await a.synced();
    a.text.insert(a.text.length, ' Zadnje.');
    await until(async () => (await realtime.yjs.liveText(s.id)) === 'Početak. Zadnje.');
    // Well inside the save debounce: the table still has the old text.
    expect(await savedContent(s.id)).toBe('Početak.');
    const res = await s.mentor.agent
      .post(`/api/documents/${s.id}/versions`)
      .send({ label: 'odmah' })
      .expect(201);
    const version = await s.mentor.agent
      .get(`/api/documents/${s.id}/versions/${res.body.version.id}`)
      .expect(200);
    expect(version.body.version.latexSnapshot).toBe('Početak. Zadnje.');
    a.destroy();
  });

  it('closes connections when access is taken away or becomes read-only', async () => {
    const s = await setup();
    const student = editor(s.id, s.student.cookie);
    await student.synced();
    await s.mentor.agent
      .put(`/api/documents/${s.id}/status`)
      .send({ status: 'finished' })
      .expect(200);
    await until(() => student.closes.includes(4000));
    student.destroy();

    const viewer = editor(s.id, s.viewer.cookie);
    await viewer.synced();
    await s.mentor.agent.delete(`/api/documents/${s.id}/members/${s.viewer.user.id}`).expect(204);
    await until(() => viewer.closes.includes(4404));
    viewer.destroy();
  });

  it('ends live sessions on logout', async () => {
    const s = await setup();
    const a = editor(s.id, s.student.cookie);
    await a.synced();
    await s.student.agent.post('/api/auth/logout').expect(204);
    await realtime.yjs.revalidate();
    await until(() => a.closes.includes(4401));
    a.destroy();
  });
});

describe('notifications (Socket.IO)', () => {
  function connect(cookie: string, origin = ORIGIN): ClientSocket {
    return ioClient(`http://${base}`, {
      path: '/socket.io',
      transports: ['websocket'],
      extraHeaders: { cookie, origin },
      reconnection: false,
    });
  }

  it('delivers new messages to the recipient', async () => {
    const s = await setup();
    const socket = connect(s.student.cookie);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', resolve);
      socket.on('connect_error', reject);
    });
    const received = new Promise<{ message: { body: string } }>((resolve) =>
      socket.on('message.new', resolve),
    );
    await s.mentor.agent
      .post(`/api/messages/${s.student.user.id}`)
      .send({ body: 'Pozdrav' })
      .expect(201);
    expect((await received).message.body).toBe('Pozdrav');
    socket.disconnect();
  });

  it('joins document rooms only with access and relays document events', async () => {
    const s = await setup();
    const member = connect(s.student.cookie);
    const outsider = connect(s.outsider.cookie);
    await Promise.all(
      [member, outsider].map((c) => new Promise<void>((r) => c.on('connect', () => r()))),
    );
    expect(await member.emitWithAck('document:join', s.id)).toBe(true);
    expect(await outsider.emitWithAck('document:join', s.id)).toBe(false);
    expect(await outsider.emitWithAck('document:join', 'x')).toBe(false);

    const memberGot = new Promise((resolve) => member.on('document.access_changed', resolve));
    let outsiderGot = false;
    outsider.on('document.access_changed', () => (outsiderGot = true));
    await s.mentor.agent
      .put(`/api/documents/${s.id}/status`)
      .send({ status: 'submitted' })
      .expect(200);
    expect(await memberGot).toEqual({ documentId: s.id });
    expect(outsiderGot).toBe(false);
    member.disconnect();
    outsider.disconnect();
  });

  it('refuses anonymous sockets and other origins', async () => {
    const s = await setup();
    const anon = ioClient(`http://${base}`, {
      path: '/socket.io',
      transports: ['websocket'],
      extraHeaders: { origin: ORIGIN },
      reconnection: false,
    });
    await expect(
      new Promise<void>((resolve, reject) => {
        anon.on('connect', () => resolve());
        anon.on('connect_error', reject);
      }),
    ).rejects.toThrow('unauthorized');
    const foreign = connect(s.student.cookie, 'https://evil.example');
    await expect(
      new Promise<void>((resolve, reject) => {
        foreign.on('connect', () => resolve());
        foreign.on('connect_error', reject);
      }),
    ).rejects.toThrow();
    anon.disconnect();
    foreign.disconnect();
  });
});
