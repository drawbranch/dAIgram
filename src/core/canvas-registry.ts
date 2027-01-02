import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import logger from '../utils/logger.js';
import { createCanvas } from './canvas.js';
import { adoptIntoFrames, framesToAdopt } from './frame-adopt.js';
import { MAIN_CANVAS_ID, isCanvasId } from './canvas-id.js';
import type { Canvas } from './canvas.js';
import { STATE_FILE_NAME, commitCanvasMutation, forgetDurableBlobs, loadDurableState } from './canvas-persistence.js';
import type { DurableStateStatus } from './canvas-persistence.js';

const MAX_NAME_CHARS = 80;
const META_FILE = 'canvas.json';
const CANVASES_DIR = 'canvases';
const ORDER_FILE = 'order.json';
const MAX_ORDERED = 10_000;
const TRASH_DIR = '.trash';
// The name `discard` gives: the time in it is when the canvas was removed, which the folder's own times do not say.
const TRASH_ENTRY = /^[a-z0-9-]+-(\d{13})-[0-9a-f]{8}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** DAIGRAM_TRASH_DAYS: null keeps removed canvases for good. A bad value throws, as it is about deleting. */
export function parseTrashDays(value: string | undefined): number | null {
  const text = value?.trim();
  if (!text || text === '0') return null;
  if (!/^[1-9]\d{0,4}$/.test(text)) throw new Error(`DAIGRAM_TRASH_DAYS must be a whole number of days up to 99999, or 0 to keep removed canvases, got "${value}"`);
  return Number(text);
}

export class CanvasError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** The order the list and its folders were put in; what is not named comes after, oldest first. */
export interface CanvasOrder {
  canvases: string[];
  folders: string[];
}

export interface CanvasSummary {
  id: string;
  uid: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  folder?: string;
}

interface CanvasMeta {
  name: string;
  createdAt: string;
  uid?: string;
  folder?: string;
  framesHealed?: boolean;
}

const slugify = (name: string): string =>
  name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

// The main canvas keeps the data directory itself, so a deployment that predates
// multiple canvases keeps its saved scene where it is. The others live in canvases/<id>.
export class CanvasRegistry {
  private readonly canvases = new Map<string, Canvas>();

  private unsavedOrder: CanvasOrder = { canvases: [], folders: [] };

  constructor(private readonly root: string | null) {}

  // A data directory with no saved scene and no other canvas has never been used. Without one, nothing is kept, so every start is the first.
  isFresh(): boolean {
    return !this.root || (!existsSync(join(this.root, CANVASES_DIR)) && !existsSync(join(this.root, STATE_FILE_NAME)));
  }

  // Call once the data directory lock is held.
  openMain(): DurableStateStatus {
    return this.load(MAIN_CANVAS_ID, this.root).status;
  }

  main(): Canvas {
    return this.canvases.get(MAIN_CANVAS_ID)!;
  }

  get(id: string): Canvas | undefined {
    const loaded = this.canvases.get(id);
    if (loaded || !isCanvasId(id) || !this.root) return loaded;
    const dir = this.directoryOf(id);
    return existsSync(dir) ? this.load(id, dir).canvas : undefined;
  }

  // What a canvas takes on disk: its saved scene and the images pasted into it.
  bytesOf(id: string): number {
    if (!this.root) return 0;
    const dir = this.directoryOf(id);
    const size = (path: string): number => statSync(path, { throwIfNoEntry: false })?.size ?? 0;
    const blobs = join(dir, 'blobs');
    return size(join(dir, STATE_FILE_NAME)) + (existsSync(blobs) ? readdirSync(blobs).reduce((sum, name) => sum + size(join(blobs, name)), 0) : 0);
  }

  list(): CanvasSummary[] {
    const ids = new Set<string>([MAIN_CANVAS_ID, ...this.canvases.keys()]);
    if (this.root && existsSync(join(this.root, CANVASES_DIR))) {
      for (const entry of readdirSync(join(this.root, CANVASES_DIR), { withFileTypes: true })) {
        if (entry.isDirectory() && isCanvasId(entry.name)) ids.add(entry.name);
      }
    }
    const place = new Map(this.order().canvases.map((id, index) => [id, index]));
    const at = (id: string): number => place.get(id) ?? place.size;
    return [...ids].map(id => this.summary(id)).sort((a, b) => at(a.id) - at(b.id) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  order(): CanvasOrder {
    if (!this.root) return this.unsavedOrder;
    const names = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
    try {
      const saved = JSON.parse(readFileSync(join(this.root, ORDER_FILE), 'utf8'));
      return { canvases: names(saved?.canvases), folders: names(saved?.folders) };
    } catch {
      return { canvases: [], folders: [] };
    }
  }

  // Either list may be given on its own; the other keeps what it was.
  reorder(changes: { canvases?: unknown; folders?: unknown }): CanvasOrder {
    const clean = (value: unknown, what: string, ok: (item: string) => boolean): string[] => {
      if (!Array.isArray(value) || value.length > MAX_ORDERED || !value.every((v) => typeof v === 'string' && ok(v))) {
        throw new CanvasError(400, `${what} is a list of ${what === 'canvases' ? 'canvas ids' : 'folder names'}`);
      }
      return [...new Set(value as string[])];
    };
    if (changes.canvases === undefined && changes.folders === undefined) throw new CanvasError(400, 'canvases or folders is required');
    const now = this.order();
    const next = {
      // A list read before a canvas was deleted must not put it back.
      canvases: changes.canvases === undefined ? now.canvases : clean(changes.canvases, 'canvases', isCanvasId).filter((id) => this.exists(id)),
      folders: changes.folders === undefined ? now.folders : clean(changes.folders, 'folders', (name) => name.length > 0 && name.length <= MAX_NAME_CHARS),
    };
    if (!this.root) return this.unsavedOrder = next;
    const temporary = join(this.root, `.tmp-${randomUUID()}.json`);
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
    renameSync(temporary, join(this.root, ORDER_FILE));
    return next;
  }

  // A later canvas can be given the same id, and must not take this one's place.
  private forgetPlace(id: string): void {
    const { canvases } = this.order();
    if (!canvases.includes(id)) return;
    try {
      this.reorder({ canvases: canvases.filter((other) => other !== id) });
    } catch (error) {
      logger.warn(`Could not take "${id}" out of the saved order: ${(error as Error).message}`);
    }
  }

  create(name: unknown): Canvas {
    const clean = this.cleanName(name);
    const base = slugify(clean) || 'canvas';
    let id = base;
    for (let n = 2; this.exists(id); n++) id = `${base.slice(0, 40 - String(n).length - 1)}-${n}`;
    return this.make(id, clean);
  }

  /** A new canvas with what `fill` puts on it; none is left behind when that fails. */
  createFilled(name: unknown, fill: (canvas: Canvas) => void): Canvas {
    const canvas = this.create(name);
    try {
      fill(canvas);
    } catch (error) {
      this.discard(canvas, true);
      throw error;
    }
    return canvas;
  }

  // Renames, moves between folders (an empty folder takes it out), or both.
  update(id: string, changes: { name?: unknown; folder?: unknown }): Canvas {
    const canvas = this.require(id);
    const { name, folder } = changes;
    const newName = name === undefined && folder !== undefined ? canvas.name : this.cleanName(name);
    const newFolder = folder === undefined ? canvas.folder : this.cleanFolder(folder);
    canvas.name = newName;
    canvas.folder = newFolder;
    this.writeMeta(canvas);
    return canvas;
  }

  duplicate(id: string, name: unknown): Canvas {
    const source = this.require(id);
    const copy = this.create(name ?? `${source.name} copy`);
    try {
      if (source.folder) {
        copy.folder = source.folder;
        this.writeMeta(copy);
      }
      commitCanvasMutation(copy, () => {
        source.elements.forEach((element, key) => copy.elements.set(key, structuredClone(element)));
        source.files.forEach((file, key) => copy.files.set(key, { ...file }));
        source.comments.forEach((comment, key) => copy.comments.set(key, structuredClone(comment)));
      });
    } catch (error) {
      this.discard(copy);
      throw error;
    }
    return copy;
  }

  // A removed canvas is moved aside, not deleted, so it can still be put back by hand.
  // `purge` deletes its files at once; otherwise they are kept in the trash folder.
  remove(id: string, purge = false): Canvas {
    if (id === MAIN_CANVAS_ID) throw new CanvasError(400, 'The main canvas cannot be deleted');
    const canvas = this.require(id);
    this.discard(canvas, purge);
    this.forgetPlace(id);
    return canvas;
  }

  private discard(canvas: Canvas, purge = false): void {
    this.canvases.delete(canvas.id);
    if (!canvas.dir || !this.root) return;
    forgetDurableBlobs(canvas.dir);
    if (purge) { rmSync(canvas.dir, { recursive: true, force: true }); return; }
    const trash = join(this.root, CANVASES_DIR, TRASH_DIR);
    mkdirSync(trash, { recursive: true, mode: 0o700 });
    renameSync(canvas.dir, join(trash, `${canvas.id}-${Date.now()}-${randomUUID().slice(0, 8)}`));
  }

  // Only folders named as `discard` names them: anything else in the trash was put there by hand and stays.
  emptyTrash(days: number): void {
    if (!this.root) return;
    const trash = join(this.root, CANVASES_DIR, TRASH_DIR);
    if (!existsSync(trash)) return;
    let removed = 0;
    for (const entry of readdirSync(trash, { withFileTypes: true })) {
      const at = TRASH_ENTRY.exec(entry.name)?.[1];
      if (!at || !entry.isDirectory() || Date.now() - Number(at) < days * DAY_MS) continue;
      try {
        rmSync(join(trash, entry.name), { recursive: true, force: true });
        removed++;
      } catch (error) {
        logger.warn(`Could not delete "${entry.name}" from the trash: ${(error as Error).message}`);
      }
    }
    if (removed) logger.info(`Deleted ${removed} canvas(es) that had been in the trash for over ${days} days`);
  }

  private require(id: string): Canvas {
    const canvas = this.get(id);
    if (!canvas) throw new CanvasError(404, `Canvas "${id}" not found`);
    return canvas;
  }

  private exists(id: string): boolean {
    return id === MAIN_CANVAS_ID || this.canvases.has(id) || Boolean(this.root && existsSync(this.directoryOf(id)));
  }

  private directoryOf(id: string): string {
    return id === MAIN_CANVAS_ID ? this.root! : join(this.root!, CANVASES_DIR, id);
  }

  private cleanName(name: unknown): string {
    if (typeof name !== 'string' || !name.trim()) throw new CanvasError(400, 'name is required');
    if (name.trim().length > MAX_NAME_CHARS) throw new CanvasError(400, `name is limited to ${MAX_NAME_CHARS} characters`);
    return name.trim();
  }

  private cleanFolder(folder: unknown): string | undefined {
    if (typeof folder !== 'string') throw new CanvasError(400, 'folder is a name, or empty for no folder');
    if (folder.trim().length > MAX_NAME_CHARS) throw new CanvasError(400, `folder is limited to ${MAX_NAME_CHARS} characters`);
    return folder.trim() || undefined;
  }

  private make(id: string, name: string): Canvas {
    const dir = this.root ? this.directoryOf(id) : null;
    if (dir) mkdirSync(dir, { recursive: true, mode: 0o700 });
    const { canvas } = this.load(id, dir, name);
    this.writeMeta(canvas);
    return canvas;
  }

  private load(id: string, dir: string | null, name?: string): { canvas: Canvas; status: DurableStateStatus } {
    const meta = this.readMeta(dir);
    const canvas = createCanvas(id, name ?? meta?.name ?? (id === MAIN_CANVAS_ID ? 'Main' : id), dir, meta?.createdAt, meta?.uid);
    if (typeof meta?.folder === 'string') canvas.folder = meta.folder;
    // A canvas from before ids existed gets one now. A canvas.json that cannot be read is left alone: it is not ours to overwrite.
    const ours = !!dir && (!!meta || !existsSync(join(dir, META_FILE)));
    if (ours && !meta?.uid) this.keepMeta(canvas);
    const status = loadDurableState(canvas);
    if (meta?.framesHealed) canvas.framesHealed = true;
    else if (ours) this.heal(canvas);
    this.canvases.set(id, canvas);
    return { canvas, status };
  }

  // For a canvas saved before shapes drawn over a frame joined it: arranging the frames would leave them behind.
  private heal(canvas: Canvas): void {
    // Whatever is wrong with what was saved, the canvas must still load.
    try {
      const adopt = framesToAdopt(canvas.elements);
      if (adopt.size) {
        commitCanvasMutation(canvas, () => adoptIntoFrames(canvas.elements, adopt));
        logger.info(`Canvas "${canvas.id}": put ${adopt.size} element(s) on the frame they lie inside`);
      }
    } catch (error) {
      logger.warn(`Could not put loose elements of canvas "${canvas.id}" on their frames: ${(error as Error).message}`);
      return;
    }
    canvas.framesHealed = true;
    this.keepMeta(canvas);
  }

  private summary(id: string): CanvasSummary {
    let loaded = this.canvases.get(id);
    const dir = loaded ? loaded.dir : this.root ? this.directoryOf(id) : null;
    let meta = loaded ? null : this.readMeta(dir);
    // Loading gives a canvas its id and keeps it for the life of the process even where it cannot be saved.
    if (!loaded && !meta?.uid) { loaded = this.get(id); meta = null; }
    const statePath = dir ? join(dir, STATE_FILE_NAME) : null;
    const modified = statePath && existsSync(statePath) ? statSync(statePath).mtime.toISOString() : null;
    const createdAt = loaded?.createdAt ?? meta?.createdAt ?? modified ?? new Date(0).toISOString();
    const folder = loaded ? loaded.folder : meta?.folder;
    return { id, uid: (loaded?.uid ?? meta?.uid) as string, name: loaded?.name ?? meta?.name ?? id, createdAt, updatedAt: modified ?? createdAt, ...(folder ? { folder } : {}) };
  }

  private readMeta(dir: string | null): CanvasMeta | null {
    if (!dir) return null;
    try {
      const parsed = JSON.parse(readFileSync(join(dir, META_FILE), 'utf8'));
      return typeof parsed?.name === 'string' && typeof parsed.createdAt === 'string' ? parsed : null;
    } catch {
      return null;
    }
  }

  // Failing to save this for a canvas that already exists must not stop it from loading or being listed.
  private keepMeta(canvas: Canvas): void {
    try {
      this.writeMeta(canvas);
    } catch (error) {
      logger.warn(`Could not save ${META_FILE} of canvas "${canvas.id}": ${(error as Error).message}`);
    }
  }

  private writeMeta(canvas: Canvas): void {
    if (!canvas.dir) return;
    const meta: CanvasMeta = { name: canvas.name, createdAt: canvas.createdAt, uid: canvas.uid, folder: canvas.folder, framesHealed: canvas.framesHealed };
    const temporary = join(canvas.dir, `.tmp-${randomUUID()}.json`);
    writeFileSync(temporary, JSON.stringify(meta), { mode: 0o600 });
    renameSync(temporary, join(canvas.dir, META_FILE));
  }
}
