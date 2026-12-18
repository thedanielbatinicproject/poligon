import type { Server as HttpServer } from 'node:http';
import type { Logger } from 'pino';
import type { Database } from '../db/client.js';
import type { AuthService } from '../modules/auth/auth.service.js';
import type { PgSessionStore } from '../modules/auth/session-store.js';
import type { DocumentsService } from '../modules/documents/documents.service.js';
import type { CommentsService } from '../modules/comments/comments.service.js';
import type { FilesService } from '../modules/files/files.service.js';
import type { FileStorage } from '../storage/storage.js';
import type { EventBus } from './events.js';
import { SocketAuthenticator } from './session-auth.js';
import { RealtimeEvents } from './socket-io.js';
import { YjsServer } from './yjs-server.js';

export type RealtimeDeps = {
  db: Database;
  auth: AuthService;
  sessionStore: PgSessionStore;
  documents: DocumentsService;
  files: FilesService;
  comments: CommentsService;
  storage: FileStorage;
  events: EventBus;
  sessionSecret: string;
  allowedOrigin: string;
  logger: Logger;
};

/** Attach live editing (/yjs) and notifications (/socket.io) to the HTTP server. */
export function attachRealtime(server: HttpServer, deps: RealtimeDeps) {
  const authenticator = new SocketAuthenticator({
    secret: deps.sessionSecret,
    allowedOrigin: deps.allowedOrigin,
    store: deps.sessionStore,
    auth: deps.auth,
  });
  const yjs = new YjsServer({
    db: deps.db,
    storage: deps.storage,
    documents: deps.documents,
    authenticator,
    events: deps.events,
    logger: deps.logger,
  });
  deps.documents.setLiveContentFlusher((documentId) => yjs.flushContent(documentId));
  deps.files.setLiveFiles({
    setText: (documentId, fileId, text) => yjs.setFileText(documentId, fileId, text),
    flush: (documentId) => yjs.flushFiles(documentId),
  });
  deps.comments.setLiveText({
    replaceRange: (documentId, textName, anchors, expected, replacement) =>
      yjs.replaceRange(documentId, textName, anchors, expected, replacement),
  });
  // Socket.IO installs its own upgrade listener for /socket.io; /yjs is handled here first.
  server.on('upgrade', (req, socket, head) => {
    if (yjs.handleUpgrade(req, socket, head)) return;
    if (!req.url?.startsWith('/socket.io')) socket.destroy();
  });
  const notifications = new RealtimeEvents(server, {
    authenticator,
    documents: deps.documents,
    events: deps.events,
    logger: deps.logger,
  });
  return {
    yjs,
    notifications,
    async close() {
      deps.documents.setLiveContentFlusher(async () => {});
      deps.files.setLiveFiles({ setText: async () => {}, flush: async () => {} });
      deps.comments.setLiveText({ replaceRange: async () => 'changed' });
      await notifications.close();
      await yjs.close();
    },
  };
}
