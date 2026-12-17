import { Router, type RequestHandler } from 'express';
import { messageHistoryQuerySchema, sendMessageRequestSchema } from '@poligon/shared';
import { idParam } from '../../http/params.js';
import { parseBody } from '../../http/validate.js';
import { requireUser } from '../auth/middleware.js';
import type { MessagesService } from './messages.service.js';

/** /api/messages: direct messages between two users. */
export function createMessagesRouter(messages: MessagesService, sendLimit: RequestHandler): Router {
  const router = Router();
  router.use(requireUser);
  const partnerId = (params: Record<string, unknown>) => idParam(params.userId, 'id korisnika');

  router.get('/conversations', async (_req, res) => {
    res.json({ items: await messages.conversations(res.locals.user!) });
  });

  router.get('/unread-count', async (_req, res) => {
    res.json({ count: await messages.unreadCount(res.locals.user!) });
  });

  router.get('/:userId', async (req, res) => {
    const query = messageHistoryQuerySchema.parse(req.query);
    res.json(await messages.history(res.locals.user!, partnerId(req.params), query));
  });

  router.post('/:userId', sendLimit, async (req, res) => {
    const { body } = parseBody(sendMessageRequestSchema, req.body ?? {});
    const message = await messages.send(res.locals.user!, partnerId(req.params), body);
    res.status(201).json({ message });
  });

  router.post('/:userId/read', async (req, res) => {
    await messages.markRead(res.locals.user!, partnerId(req.params));
    res.status(204).end();
  });

  router.delete('/:userId', async (req, res) => {
    await messages.clearConversation(res.locals.user!, partnerId(req.params));
    res.status(204).end();
  });

  router.delete('/:userId/:messageId', async (req, res) => {
    const message = await messages.deleteMessage(
      res.locals.user!,
      partnerId(req.params),
      idParam(req.params.messageId, 'id poruke'),
    );
    res.json({ message });
  });

  return router;
}
