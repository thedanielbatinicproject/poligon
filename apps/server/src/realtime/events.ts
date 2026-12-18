import { EventEmitter } from 'node:events';
import type { DocumentRender, Message } from '@poligon/shared';

/**
 * Things that happened which connected browsers should hear about. Services publish here; the
 * realtime layer (Socket.IO, phase 3) forwards each event to the users listed in `to`, or to
 * everyone who has the document open (`documentId`).
 */
export type AppEvent =
  | { type: 'message.new'; to: number[]; message: Message }
  | { type: 'message.deleted'; to: number[]; message: Message }
  | { type: 'message.read'; to: number[]; readerId: number; partnerId: number; upTo: number }
  | { type: 'render.updated'; documentId: number; render: DocumentRender }
  /** Members, roles or status changed: open connections must re-check what they may do. */
  | { type: 'document.access_changed'; documentId: number }
  | { type: 'document.deleted'; documentId: number }
  /** Project files were added, replaced, renamed or deleted. */
  | { type: 'document.files_changed'; documentId: number }
  /** Comments were added, changed, resolved or deleted. */
  | { type: 'document.comments_changed'; documentId: number }
  /** The text was replaced outside the live editor (REST save, version restore). */
  | { type: 'document.content_replaced'; documentId: number; latexContent: string };

export class EventBus {
  private readonly emitter = new EventEmitter();

  publish(event: AppEvent): void {
    this.emitter.emit('event', event);
  }

  subscribe(listener: (event: AppEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }
}
