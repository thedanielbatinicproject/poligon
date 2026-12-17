import { z } from 'zod';
import { publicUserSchema } from './users.js';

export const MESSAGE_MAX_LENGTH = 4000;

export const messageSchema = z.object({
  id: z.number().int(),
  senderId: z.number().int(),
  recipientId: z.number().int(),
  /** Null once the sender has deleted the message. */
  body: z.string().nullable(),
  sentAt: z.string(),
  readAt: z.string().nullable(),
  deleted: z.boolean(),
});
export type Message = z.infer<typeof messageSchema>;

export const conversationSchema = z.object({
  partner: publicUserSchema,
  lastMessage: messageSchema,
  unreadCount: z.number().int(),
  /** False when the partner's account is disabled: history stays readable, sending is off. */
  canReply: z.boolean(),
});
export type Conversation = z.infer<typeof conversationSchema>;

export const sendMessageRequestSchema = z.object({
  body: z.string().trim().min(1).max(MESSAGE_MAX_LENGTH),
});
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;

export const messageHistoryQuerySchema = z.object({
  /** Return messages older than this message id (for scrolling back). */
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MessageHistoryQuery = z.input<typeof messageHistoryQuerySchema>;

export const messageHistorySchema = z.object({
  partner: publicUserSchema,
  canReply: z.boolean(),
  /** Newest first. */
  items: z.array(messageSchema),
  hasMore: z.boolean(),
});
export type MessageHistory = z.infer<typeof messageHistorySchema>;
