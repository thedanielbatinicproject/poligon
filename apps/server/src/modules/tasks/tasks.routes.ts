import { Router } from 'express';
import {
  createTaskRequestSchema,
  myTaskListQuerySchema,
  taskListQuerySchema,
  updateTaskRequestSchema,
} from '@poligon/shared';
import { idParam } from '../../http/params.js';
import { parseBody } from '../../http/validate.js';
import { requireUser } from '../auth/middleware.js';
import type { TasksService } from './tasks.service.js';

/** /api/documents/:id/tasks */
export function createDocumentTasksRouter(tasks: TasksService): Router {
  const router = Router({ mergeParams: true });
  router.use(requireUser);
  const docId = (params: Record<string, unknown>) => idParam(params.id, 'id dokumenta');

  router.get('/', async (req, res) => {
    res.json(
      await tasks.listForDocument(
        res.locals.user!,
        docId(req.params),
        taskListQuerySchema.parse(req.query),
      ),
    );
  });

  router.post('/', async (req, res) => {
    const task = await tasks.create(
      res.locals.user!,
      docId(req.params),
      parseBody(createTaskRequestSchema, req.body ?? {}),
    );
    res.status(201).json({ task });
  });

  return router;
}

/** /api/tasks: my tasks, personal tasks, and any single task by id. */
export function createTasksRouter(tasks: TasksService): Router {
  const router = Router();
  router.use(requireUser);
  const taskId = (params: Record<string, unknown>) => idParam(params.taskId, 'id zadatka');

  router.get('/', async (req, res) => {
    res.json(await tasks.listMine(res.locals.user!, myTaskListQuerySchema.parse(req.query)));
  });

  router.post('/', async (req, res) => {
    const task = await tasks.create(
      res.locals.user!,
      null,
      parseBody(createTaskRequestSchema, req.body ?? {}),
    );
    res.status(201).json({ task });
  });

  router.get('/:taskId', async (req, res) => {
    res.json({ task: await tasks.get(res.locals.user!, taskId(req.params)) });
  });

  router.patch('/:taskId', async (req, res) => {
    const input = parseBody(updateTaskRequestSchema, req.body ?? {});
    res.json({ task: await tasks.update(res.locals.user!, taskId(req.params), input) });
  });

  router.delete('/:taskId', async (req, res) => {
    await tasks.delete(res.locals.user!, taskId(req.params));
    res.status(204).end();
  });

  return router;
}
