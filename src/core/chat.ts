import { randomUUID } from 'node:crypto';

// What was last said on each canvas, for whoever joins. Held in memory only: never part of the scene, and no route reads it.

export const MAX_CHAT_TEXT = 1000;
const KEPT = 30;
// With KEPT and MAX_CHAT_TEXT this bounds what all canvases together can hold: the one quiet longest goes first.
const MAX_CANVASES = 200;
const FORGET_MS = 10 * 60_000;

export interface ChatMessage { id: string; name: string; text: string; at: string }

// A burst, then one every `every` milliseconds.
export class Allowance {
  private used = 0;
  private at = Date.now();
  constructor(private burst: number, private every: number) {}
  take(): boolean {
    const now = Date.now();
    this.used = Math.max(0, this.used - (now - this.at) / this.every);
    this.at = now;
    if (this.used + 1 > this.burst) return false;
    this.used += 1;
    return true;
  }
}

export function chatText(value: unknown): { text: string } | { refused: 'long' } | undefined {
  if (typeof value !== 'string') return undefined;
  // Before anything is cut from it: a piece of a huge string can keep the whole of it in memory.
  if (value.length > MAX_CHAT_TEXT * 2) return { refused: 'long' };
  const text = value.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim();
  if (!text) return undefined;
  return [...text].length > MAX_CHAT_TEXT ? { refused: 'long' } : { text };
}

interface Log { messages: ChatMessage[]; allowance: Allowance; timer?: NodeJS.Timeout }

export class ChatHistory {
  private logs = new Map<string, Log>();

  constructor(private forgetMs = FORGET_MS) {}

  of(canvas: string): ChatMessage[] {
    return this.logs.get(canvas)?.messages ?? [];
  }

  /** Keeps what was said, unless too much is being said on this canvas. */
  add(canvas: string, name: string, text: string): ChatMessage | undefined {
    const log = this.logs.get(canvas) ?? { messages: [], allowance: new Allowance(20, 250) };
    if (!log.allowance.take()) return undefined;
    const message = { id: randomUUID(), name, text, at: new Date().toISOString() };
    log.messages.push(message);
    if (log.messages.length > KEPT) log.messages.shift();
    // Set again so that the map stays in the order last spoken in.
    this.logs.delete(canvas);
    this.logs.set(canvas, log);
    if (this.logs.size > MAX_CANVASES) this.forget(this.logs.keys().next().value!);
    return message;
  }

  occupied(canvas: string): void {
    clearTimeout(this.logs.get(canvas)?.timer);
  }

  emptied(canvas: string): void {
    const log = this.logs.get(canvas);
    if (!log) return;
    clearTimeout(log.timer);
    log.timer = setTimeout(() => this.logs.delete(canvas), this.forgetMs);
    log.timer.unref();
  }

  forget(canvas: string): void {
    this.occupied(canvas);
    this.logs.delete(canvas);
  }
}
