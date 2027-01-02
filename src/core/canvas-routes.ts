import { Router, Request, Response } from 'express';
import logger from '../utils/logger.js';
import { CanvasError } from './canvas-registry.js';
import type { CanvasRegistry } from './canvas-registry.js';
import type { Canvas } from './canvas.js';

const summary = (canvas: Canvas): { id: string; uid: string; name: string; createdAt: string; folder?: string } =>
  ({ id: canvas.id, uid: canvas.uid, name: canvas.name, createdAt: canvas.createdAt, folder: canvas.folder });

/** A scene a new canvas can start with. */
export interface CanvasTemplate {
  name: string;
  prepare(): Promise<(canvas: Canvas) => void>;
}

// Listing, creating, renaming, moving between folders, duplicating and removing canvases. A canvas's own scene is reached under /c/<id>.
export function createCanvasRouter(registry: CanvasRegistry, templates: Record<string, CanvasTemplate>, onRemoved: (canvas: Canvas) => void): Router {
  const router = Router();

  const respond = (res: Response, run: () => object): void => {
    try {
      res.json({ success: true, ...run() });
    } catch (error) {
      if (!(error instanceof CanvasError)) logger.error('Canvas request failed:', error);
      res.status(error instanceof CanvasError ? error.status : 500).json({ success: false, error: (error as Error).message });
    }
  };

  // `?bytes=1` adds what each takes on disk, which costs a look at every file.
  router.get('/', (req: Request, res: Response) => respond(res, () => ({
    canvases: req.query.bytes === '1' ? registry.list().map((c) => ({ ...c, bytes: registry.bytesOf(c.id) })) : registry.list(),
    folders: registry.order().folders,
  })));
  // On the list itself, not /order: that is an id a canvas can have.
  router.put('/', (req: Request, res: Response) => respond(res, () => registry.reorder({ canvases: req.body?.canvases, folders: req.body?.folders })));
  // The answer names the template: a server that has none of this would ignore the field and make an empty canvas.
  router.post('/', async (req: Request, res: Response) => {
    const key: unknown = req.body?.template;
    if (key === undefined) {
      respond(res, () => ({ canvas: summary(registry.create(req.body?.name)) }));
      return;
    }
    const template = typeof key === 'string' && Object.hasOwn(templates, key) ? templates[key] : undefined;
    if (!template) {
      res.status(400).json({ success: false, error: `template is one of: ${Object.keys(templates).join(', ')}` });
      return;
    }
    try {
      const fill = await template.prepare();
      respond(res, () => ({ canvas: summary(registry.createFilled(req.body.name ?? template.name, fill)), template: key }));
    } catch (error) {
      logger.error('Canvas template failed:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });
  router.put('/:id', (req: Request, res: Response) => respond(res, () => ({ canvas: summary(registry.update(req.params.id!, { name: req.body?.name, folder: req.body?.folder })) })));
  router.post('/:id/duplicate', (req: Request, res: Response) => respond(res, () => ({ canvas: summary(registry.duplicate(req.params.id!, req.body?.name)) })));
  router.delete('/:id', (req: Request, res: Response) => respond(res, () => {
    const removed = registry.remove(req.params.id!, req.query.purge === '1');
    onRemoved(removed);
    return { canvas: summary(removed) };
  }));

  return router;
}
