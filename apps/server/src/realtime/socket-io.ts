import type { Server as HttpServer } from 'node:http';
import type { Logger } from 'pino';
import { Server, type Socket } from 'socket.io';
import type { CurrentUser } from '@poligon/shared';
import type { DocumentsService } from '../modules/documents/documents.service.js';
import type { AppEvent, EventBus } from './events.js';
import type { SocketAuthenticator } from './session-auth.js';

type SocketData = { user: CurrentUser; sid: string };
type AppSocket = Socket<
  Record<string, never>,
  Record<string, never>,
  Record<string, never>,
  SocketData
>;

const userRoom = (id: number) => `user:${id}`;
const documentRoom = (id: number) => `document:${id}`;
const REVALIDATE_INTERVAL_MS = 60_000;

/** The event as the browser receives it: without the routing fields. */
function payload(event: AppEvent): Record<string, unknown> {
  const { type: _type, ...rest } = event;
  if ('to' in rest) delete (rest as { to?: unknown }).to;
  return rest;
}

/**
 * Socket.IO for notifications: each user is in their own room (messages), and joins a room per
 * open document (render status, access changes). Clients cannot send anything but join/leave.
 */
export class RealtimeEvents {
  readonly io: Server;
  private readonly timer: NodeJS.Timeout;
  private readonly unsubscribe: () => void;

  constructor(
    httpServer: HttpServer,
    private readonly deps: {
      authenticator: SocketAuthenticator;
      documents: DocumentsService;
      events: EventBus;
      logger: Logger;
    },
  ) {
    this.io = new Server(httpServer, {
      path: '/socket.io',
      serveClient: false,
      // Same origin only; browsers send the session cookie along with cross-site sockets too.
      allowRequest: (req, callback) => callback(null, deps.authenticator.originAllowed(req)),
      maxHttpBufferSize: 64 * 1024,
      // Leave other upgrade requests (/yjs) alone; by default engine.io ends them after 1 s.
      destroyUpgrade: false,
    });

    this.io.use((socket: AppSocket, next) => {
      deps.authenticator
        .identify(socket.request)
        .then((identity) => {
          if (!identity) return next(new Error('unauthorized'));
          socket.data.user = identity.user;
          socket.data.sid = identity.sid;
          next();
        })
        .catch(() => next(new Error('unauthorized')));
    });

    this.io.on('connection', (socket: AppSocket) => {
      void socket.join(userRoom(socket.data.user.id));
      const raw = socket as unknown as Socket;
      raw.on('document:join', (documentId: unknown, ack?: (ok: boolean) => void) => {
        void this.joinDocument(socket, documentId).then((ok) => ack?.(ok));
      });
      raw.on('document:leave', (documentId: unknown) => {
        if (Number.isSafeInteger(documentId)) void socket.leave(documentRoom(documentId as number));
      });
    });

    this.unsubscribe = deps.events.subscribe((event) => this.forward(event));
    this.timer = setInterval(() => void this.revalidate(), REVALIDATE_INTERVAL_MS);
    this.timer.unref();
  }

  private async joinDocument(socket: AppSocket, documentId: unknown): Promise<boolean> {
    if (typeof documentId !== 'number' || !Number.isSafeInteger(documentId) || documentId < 1) {
      return false;
    }
    try {
      await this.deps.documents.access(socket.data.user, documentId);
      await socket.join(documentRoom(documentId));
      return true;
    } catch {
      return false;
    }
  }

  private forward(event: AppEvent): void {
    if (event.type === 'document.content_replaced') return; // the editor gets it through Yjs
    if ('to' in event) {
      this.io.to(event.to.map(userRoom)).emit(event.type, payload(event));
      return;
    }
    this.io.to(documentRoom(event.documentId)).emit(event.type, payload(event));
    if (event.type === 'document.access_changed' || event.type === 'document.deleted') {
      void this.revalidate(event.documentId);
    }
  }

  /** Drop sockets whose session ended, and document rooms the user may no longer see. */
  async revalidate(documentId?: number): Promise<void> {
    const sockets = await (documentId === undefined
      ? this.io.fetchSockets()
      : this.io.in(documentRoom(documentId)).fetchSockets());
    for (const socket of sockets) {
      const data = socket.data as SocketData;
      const identity = await this.deps.authenticator.identifySession(data.sid);
      if (!identity) {
        socket.disconnect(true);
        continue;
      }
      for (const room of socket.rooms) {
        const match = /^document:(\d+)$/.exec(room);
        if (!match) continue;
        const allowed = await this.deps.documents
          .access(identity.user, Number(match[1]))
          .then(() => true)
          .catch(() => false);
        if (!allowed) socket.leave(room);
      }
    }
  }

  async close(): Promise<void> {
    this.unsubscribe();
    clearInterval(this.timer);
    await this.io.close();
  }
}
