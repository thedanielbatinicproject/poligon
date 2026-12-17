import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { count, eq } from 'drizzle-orm';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { Logger } from 'pino';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import type { CurrentUser } from '@poligon/shared';
import type { Database } from '../db/client.js';
import { documentYjsUpdates, documents } from '../db/schema.js';
import { HttpError } from '../http/errors.js';
import type { DocumentsService } from '../modules/documents/documents.service.js';
import type { EventBus } from './events.js';
import type { SocketAuthenticator } from './session-auth.js';

/** y-websocket message types. */
const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_QUERY_AWARENESS = 3;

/** The shared text type the editor (y-codemirror) binds to. */
export const YTEXT_NAME = 'codemirror';

const PERSIST_DEBOUNCE_MS = 300;
const CONTENT_SAVE_DEBOUNCE_MS = 1500;
const COMPACT_AFTER_UPDATES = 500;
const PING_INTERVAL_MS = 30_000;
const REVALIDATE_INTERVAL_MS = 60_000;

/** Close codes the client understands: reconnect (access changed) or give up. */
export const CLOSE_ACCESS_CHANGED = 4000;
export const CLOSE_UNAUTHORIZED = 4401;
export const CLOSE_GONE = 4404;

type Connection = {
  user: CurrentUser;
  sid: string;
  canWrite: boolean;
  /** Awareness client ids this connection announced (removed when it leaves). */
  clientIds: Set<number>;
  alive: boolean;
};

/** Stable colour per user so everyone sees the same cursor colour for the same person. */
const CURSOR_COLORS = [
  '#e6194b',
  '#3cb44b',
  '#4363d8',
  '#f58231',
  '#911eb4',
  '#008080',
  '#9a6324',
  '#800000',
  '#000075',
  '#f032e6',
];
export function cursorColor(userId: number): string {
  return CURSOR_COLORS[userId % CURSOR_COLORS.length]!;
}

class Room {
  readonly doc = new Y.Doc({ gc: true });
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  readonly conns = new Map<WebSocket, Connection>();
  /** Connections authorised but not yet attached; the room must not close under them. */
  pendingJoins = 0;
  private pending: Uint8Array[] = [];
  private persistTimer: NodeJS.Timeout | null = null;
  private contentTimer: NodeJS.Timeout | null = null;
  private storedUpdates = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    readonly documentId: number,
    private readonly db: Database,
    private readonly logger: Logger,
  ) {
    this.awareness.setLocalState(null); // the server itself has no cursor
    this.doc.on('update', (update: Uint8Array, origin: unknown) => this.onUpdate(update, origin));
    this.awareness.on(
      'update',
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        const changed = [...added, ...updated, ...removed];
        if (origin instanceof WebSocket) {
          const conn = this.conns.get(origin);
          added.forEach((id) => conn?.clientIds.add(id));
          removed.forEach((id) => conn?.clientIds.delete(id));
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed),
        );
        this.broadcast(encoding.toUint8Array(encoder));
      },
    );
  }

  get text(): Y.Text {
    return this.doc.getText(YTEXT_NAME);
  }

  /** Run database work for this room one step at a time, in order. */
  private serial(work: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(work).catch((err: unknown) => {
      this.logger.error({ err, documentId: this.documentId }, 'yjs persistence failed');
    });
    return this.chain;
  }

  async load(): Promise<void> {
    const rows = await this.db
      .select({ update: documentYjsUpdates.update })
      .from(documentYjsUpdates)
      .where(eq(documentYjsUpdates.documentId, this.documentId))
      .orderBy(documentYjsUpdates.id);
    if (rows.length > 0) {
      Y.transact(this.doc, () => rows.forEach((r) => Y.applyUpdate(this.doc, r.update)), 'load');
      this.storedUpdates = rows.length;
      return;
    }
    // First time anyone edits this document live: start from the saved text.
    const [doc] = await this.db
      .select({ latexContent: documents.latexContent })
      .from(documents)
      .where(eq(documents.id, this.documentId));
    if (!doc) throw new HttpError(404, 'Dokument nije pronađen');
    this.text.insert(0, doc.latexContent); // origin null → persisted as the first update
  }

  private onUpdate(update: Uint8Array, origin: unknown): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    this.broadcast(encoding.toUint8Array(encoder), origin instanceof WebSocket ? origin : null);
    if (origin === 'load') return;

    this.pending.push(update);
    this.persistTimer ??= setTimeout(() => void this.flush(), PERSIST_DEBOUNCE_MS);
    if (origin !== 'external') {
      if (this.contentTimer) clearTimeout(this.contentTimer);
      this.contentTimer = setTimeout(() => void this.saveContent(), CONTENT_SAVE_DEBOUNCE_MS);
    }
  }

  /** Append queued updates to Postgres (one merged row per flush). */
  flush(): Promise<void> {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    return this.serial(async () => {
      if (this.pending.length === 0) return;
      const merged = Y.mergeUpdates(this.pending);
      this.pending = [];
      await this.db
        .insert(documentYjsUpdates)
        .values({ documentId: this.documentId, update: merged });
      this.storedUpdates += 1;
      if (this.storedUpdates >= COMPACT_AFTER_UPDATES) await this.compactNow();
    });
  }

  /** Mirror the live text into documents.latex_content (search, render, REST readers). */
  saveContent(): Promise<void> {
    if (this.contentTimer) clearTimeout(this.contentTimer);
    this.contentTimer = null;
    return this.serial(async () => {
      await this.db
        .update(documents)
        .set({ latexContent: this.text.toString() })
        .where(eq(documents.id, this.documentId));
    });
  }

  /** Replace the stored history with one update holding the whole current state. */
  private async compactNow(): Promise<void> {
    const state = Y.encodeStateAsUpdate(this.doc);
    this.pending = [];
    await this.db.transaction(async (tx) => {
      const [last] = await tx
        .select({ n: count() })
        .from(documentYjsUpdates)
        .where(eq(documentYjsUpdates.documentId, this.documentId));
      if ((last?.n ?? 0) > 0) {
        await tx
          .delete(documentYjsUpdates)
          .where(eq(documentYjsUpdates.documentId, this.documentId));
      }
      await tx.insert(documentYjsUpdates).values({ documentId: this.documentId, update: state });
    });
    this.storedUpdates = 1;
  }

  compact(): Promise<void> {
    return this.serial(() => this.compactNow());
  }

  /** The text was replaced through the API: show it to everyone and store a fresh base state. */
  async replaceText(latexContent: string): Promise<void> {
    if (this.text.toString() !== latexContent) {
      this.doc.transact(() => {
        this.text.delete(0, this.text.length);
        this.text.insert(0, latexContent);
      }, 'external');
    }
    await this.compact();
  }

  broadcast(message: Uint8Array, except: WebSocket | null = null): void {
    for (const ws of this.conns.keys()) {
      if (ws !== except && ws.readyState === WebSocket.OPEN) ws.send(message);
    }
  }

  async close(): Promise<void> {
    await this.flush();
    if (this.contentTimer) await this.saveContent();
    if (this.storedUpdates > 50) await this.compact();
    await this.chain;
    this.awareness.destroy();
    this.doc.destroy();
  }
}

/**
 * The live editing server on /yjs/<documentId>, speaking the y-websocket protocol. It checks
 * the session and the document permission on connect and again whenever access may have
 * changed; viewers (and editors of a locked document) get the text but their edits are ignored.
 */
export class YjsServer {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  private readonly rooms = new Map<number, Promise<Room>>();
  /** Rooms still writing their last changes; a new room for the same document waits for it. */
  private readonly closing = new Map<number, Promise<void>>();
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly unsubscribe: () => void;

  constructor(
    private readonly deps: {
      db: Database;
      documents: DocumentsService;
      authenticator: SocketAuthenticator;
      events: EventBus;
      logger: Logger;
    },
  ) {
    this.unsubscribe = deps.events.subscribe((event) => {
      if (event.type === 'document.access_changed') void this.revalidate(event.documentId);
      if (event.type === 'document.deleted') void this.closeDocument(event.documentId, CLOSE_GONE);
      if (event.type === 'document.content_replaced') {
        const room = this.rooms.get(event.documentId);
        void room?.then((r) => r.replaceText(event.latexContent));
      }
    });
    this.timers.push(
      setInterval(() => this.ping(), PING_INTERVAL_MS),
      setInterval(() => void this.revalidate(), REVALIDATE_INTERVAL_MS),
    );
    this.timers.forEach((t) => t.unref());
  }

  /** Handles upgrade requests for /yjs/<id>; returns false for other paths. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const match = /^\/yjs\/(\d{1,10})(?:\?.*)?$/.exec(req.url ?? '');
    if (!match) return false;
    void this.accept(req, socket, head, Number(match[1]));
    return true;
  }

  private reject(socket: Duplex, status: number, text: string): void {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }

  private async access(user: CurrentUser, documentId: number) {
    try {
      const access = await this.deps.documents.access(user, documentId);
      return { canWrite: access.permissions.has('edit_content') };
    } catch {
      return null;
    }
  }

  private async accept(req: IncomingMessage, socket: Duplex, head: Buffer, documentId: number) {
    try {
      if (!this.deps.authenticator.originAllowed(req)) return this.reject(socket, 403, 'Forbidden');
      const identity = await this.deps.authenticator.identify(req);
      if (!identity) return this.reject(socket, 401, 'Unauthorized');
      const access = await this.access(identity.user, documentId);
      if (!access) return this.reject(socket, 404, 'Not Found');
      const room = await this.room(documentId);
      room.pendingJoins += 1;
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        room.pendingJoins -= 1;
        this.join(room, ws, {
          ...identity,
          canWrite: access.canWrite,
          clientIds: new Set(),
          alive: true,
        });
      });
    } catch (err) {
      this.deps.logger.error({ err, documentId }, 'yjs connection failed');
      this.reject(socket, 500, 'Internal Server Error');
    }
  }

  private room(documentId: number): Promise<Room> {
    let room = this.rooms.get(documentId);
    if (!room) {
      const created = new Room(documentId, this.deps.db, this.deps.logger);
      room = (this.closing.get(documentId) ?? Promise.resolve())
        .then(() => created.load())
        .then(() => created);
      room.catch(() => this.rooms.delete(documentId));
      this.rooms.set(documentId, room);
    }
    return room;
  }

  private join(room: Room, ws: WebSocket, conn: Connection): void {
    room.conns.set(ws, conn);
    ws.binaryType = 'arraybuffer';
    ws.on('pong', () => (conn.alive = true));
    ws.on('message', (data: RawData) => this.onMessage(room, ws, conn, data));
    ws.on('close', () => void this.leave(room, ws, conn));

    // Start the sync: send our state vector, and everyone else's cursors.
    const sync = encoding.createEncoder();
    encoding.writeVarUint(sync, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(sync, room.doc);
    ws.send(encoding.toUint8Array(sync));
    const states = [...room.awareness.getStates().keys()];
    if (states.length > 0) {
      const aw = encoding.createEncoder();
      encoding.writeVarUint(aw, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        aw,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, states),
      );
      ws.send(encoding.toUint8Array(aw));
    }
  }

  private onMessage(room: Room, ws: WebSocket, conn: Connection, data: RawData): void {
    try {
      const bytes =
        data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : Array.isArray(data)
            ? new Uint8Array(Buffer.concat(data))
            : new Uint8Array(data);
      const decoder = decoding.createDecoder(bytes);
      const type = decoding.readVarUint(decoder);
      if (type === MESSAGE_SYNC) {
        const syncType = decoding.peekVarUint(decoder);
        // Read-only connections may ask for the document (step 1) but not change it.
        if (!conn.canWrite && syncType !== syncProtocol.messageYjsSyncStep1) return;
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
        if (encoding.length(encoder) > 1) ws.send(encoding.toUint8Array(encoder));
      } else if (type === MESSAGE_AWARENESS) {
        const update = this.stampAwareness(decoding.readVarUint8Array(decoder), conn.user);
        awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
      } else if (type === MESSAGE_QUERY_AWARENESS) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(room.awareness, [
            ...room.awareness.getStates().keys(),
          ]),
        );
        ws.send(encoding.toUint8Array(encoder));
      }
    } catch (err) {
      this.deps.logger.warn({ err, documentId: room.documentId }, 'bad yjs message');
      ws.close(1003, 'bad message');
    }
  }

  /**
   * Cursors carry a `user` field shown to others; overwrite it with the real name and colour
   * from the session, so nobody can appear as someone else.
   */
  private stampAwareness(update: Uint8Array, user: CurrentUser): Uint8Array {
    const decoder = decoding.createDecoder(update);
    const encoder = encoding.createEncoder();
    const n = decoding.readVarUint(decoder);
    encoding.writeVarUint(encoder, n);
    for (let i = 0; i < n; i++) {
      encoding.writeVarUint(encoder, decoding.readVarUint(decoder)); // client id
      encoding.writeVarUint(encoder, decoding.readVarUint(decoder)); // clock
      const state = JSON.parse(decoding.readVarString(decoder)) as Record<string, unknown> | null;
      if (state !== null) {
        state.user = { id: user.id, name: user.displayName, color: cursorColor(user.id) };
      }
      encoding.writeVarString(encoder, JSON.stringify(state));
    }
    return encoding.toUint8Array(encoder);
  }

  private async leave(room: Room, ws: WebSocket, conn: Connection): Promise<void> {
    room.conns.delete(ws);
    awarenessProtocol.removeAwarenessStates(room.awareness, [...conn.clientIds], null);
    if (room.conns.size === 0 && room.pendingJoins === 0 && this.rooms.has(room.documentId)) {
      this.rooms.delete(room.documentId);
      const closed = room.close().finally(() => this.closing.delete(room.documentId));
      this.closing.set(room.documentId, closed);
      await closed;
    }
  }

  private ping(): void {
    for (const roomPromise of this.rooms.values()) {
      void roomPromise.then((room) => {
        for (const [ws, conn] of room.conns) {
          if (!conn.alive) {
            ws.terminate();
            continue;
          }
          conn.alive = false;
          ws.ping();
        }
      });
    }
  }

  /** Re-check sessions and permissions (all rooms, or one document). */
  async revalidate(documentId?: number): Promise<void> {
    const rooms =
      documentId === undefined
        ? [...this.rooms.values()]
        : this.rooms.has(documentId)
          ? [this.rooms.get(documentId)!]
          : [];
    for (const room of await Promise.all(rooms)) {
      for (const [ws, conn] of room.conns) {
        const identity = await this.deps.authenticator.identifySession(conn.sid);
        if (!identity) {
          ws.close(CLOSE_UNAUTHORIZED, 'session ended');
          continue;
        }
        const access = await this.access(identity.user, room.documentId);
        if (!access) ws.close(CLOSE_GONE, 'no access');
        // Write permission changed: reconnect so the client learns its new mode.
        else if (access.canWrite !== conn.canWrite)
          ws.close(CLOSE_ACCESS_CHANGED, 'access changed');
      }
    }
  }

  private async closeDocument(documentId: number, code: number): Promise<void> {
    const room = this.rooms.get(documentId);
    if (!room) return;
    for (const ws of (await room).conns.keys()) ws.close(code, 'document deleted');
  }

  /** Persist everything and disconnect (graceful shutdown). */
  async close(): Promise<void> {
    this.unsubscribe();
    this.timers.forEach((t) => clearInterval(t));
    const rooms = await Promise.all(this.rooms.values());
    this.rooms.clear();
    for (const room of rooms) {
      for (const ws of room.conns.keys()) ws.close(1001, 'server shutting down');
      await room.close();
    }
    this.wss.close();
  }

  /** Resolves once no document is open or still saving (tests, diagnostics). */
  async settled(timeoutMs = 5000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (this.rooms.size > 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    await Promise.all(this.closing.values());
  }

  /** Write an open document's text to the table now instead of after the debounce. */
  async flushContent(documentId: number): Promise<void> {
    const room = this.rooms.get(documentId);
    if (!room) return;
    await (await room).saveContent();
  }

  /** For tests: the live text of an open document. */
  async liveText(documentId: number): Promise<string | null> {
    const room = this.rooms.get(documentId);
    return room ? (await room).text.toString() : null;
  }
}
