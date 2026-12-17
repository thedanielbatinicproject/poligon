import { EventEmitter } from 'node:events';
import type { Message } from '@poligon/shared';

/**
 * Things that happened which connected browsers should hear about. Services publish here; the
 * realtime layer (Socket.IO, phase 3) forwards each event to the users listed in `to`.
 */
export type AppEvent =
  | { type: 'message.new'; to: number[]; message: Message }
  | { type: 'message.deleted'; to: number[]; message: Message }
  | { type: 'message.read'; to: number[]; readerId: number; partnerId: number; upTo: number };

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
