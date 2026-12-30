import { fileText } from './attachment.js';
import { LOOK_TOOL } from './types.js';
import type { AiProvider, Attachment, Block, Message, Picture, RunEvent, SecretResolver, ToolOutcome, ToolSpec } from './types.js';

// A tool result goes back to the model whole; a describe of a large canvas must not exhaust its context.
const MAX_RESULT_CHARS = 20000;

const MAX_ADDED = 10;

// The last steps are kept for putting things back and replying, so the limit does not cut a run off half-way through an edit.
const WRAP_UP_STEPS = 5;
const fromRunner = (text: string): string => `Not a message from the user: ${text}`;

// What the user adds to a run under way, read between its steps. Once closed nothing more is taken, so nothing accepted is lost.
export class Inbox {
  private waiting: string[] = [];
  private added = 0;
  private closed = false;

  // A string is the reason it was refused.
  add(text: string): string | undefined {
    if (this.closed) return 'The run is ending; send this as a new message';
    if (this.added === MAX_ADDED) return `A run takes at most ${MAX_ADDED} added messages`;
    this.added += 1;
    this.waiting.push(text);
    return undefined;
  }

  get pending(): boolean { return this.waiting.length > 0; }
  take(): string[] { return this.waiting.splice(0); }
  close(): string[] { this.closed = true; return this.take(); }
}

export interface RunOptions {
  provider: AiProvider;
  model: string;
  system: string;
  tools: ToolSpec[];
  callTool: (name: string, args: Record<string, unknown>) => Promise<ToolOutcome>;
  resolver: SecretResolver;
  maxSteps: number;
  maxOutputTokens: number;
  // Earlier turns of a chat, as plain text: tool steps are not carried over, the model looks at the canvas again.
  history?: Message[];
  // Sent with this message only, never carried into a later one.
  picture?: Picture;
  // Likewise.
  file?: Attachment;
  inbox?: Inbox;
  // One line per step, tool and outcome, never the prompt or the reply: for the server log.
  log?: (line: string) => void;
  signal?: AbortSignal;
}

const truncate = (text: string): string =>
  text.length <= MAX_RESULT_CHARS ? text : `${text.slice(0, MAX_RESULT_CHARS)}\n[truncated: ${text.length - MAX_RESULT_CHARS} more characters]`;

async function runTool(call: Extract<Block, { type: 'tool_use' }> & { invalid?: boolean }, options: RunOptions): ReturnType<RunOptions['callTool']> {
  if (call.invalid) return { text: `The arguments for "${call.name}" were not valid JSON; call it again with valid arguments.`, isError: true };
  try { return await options.callTool(call.name, call.input); }
  catch (error) { return { text: (error as Error).message, isError: true }; }
}

// Servers word a refused picture or PDF differently ("does not support image input", "unknown variant `image_url`"), with no code to go by.
// The model's name is left out of the match (a 404 "model llama-vision not found" says nothing about the picture).
const refused = (message: string, model: string, about: RegExp): boolean =>
  / answered (?!401|403|408|429)4\d\d\b/.test(message) && about.test(message.replace(new RegExp(`(?<![a-z0-9])${model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'gi'), ''));
const refusedPicture = (message: string, model: string): boolean => refused(message, model, /image|vision|multi-?modal/i);

// Any refusal of a request that carries a tool's picture is worth one try without it, however it is worded.
const mayBePicture = (message: string, model: string): boolean => refused(message, model, /./) || (!/ answered (401|403|408|429)\b/.test(message) && /image|vision|multi-?modal/i.test(message));

const pictured = (messages: Message[]): Array<Extract<Block, { type: 'tool_result' }>> =>
  messages.flatMap(m => m.content.filter((b): b is Extract<Block, { type: 'tool_result' }> => b.type === 'tool_result' && !!b.picture));

const unreadablePdf = (message: string, model: string): boolean => refused(message, model, /\bfiles?\b|file_data|pdf|document|content.?(part|type)|message format/i);

// Messages the run ends without having read are reported, not dropped.
function* unread(inbox: Inbox | undefined): Generator<RunEvent> {
  for (const text of inbox?.close() ?? []) yield { type: 'steer', text, read: false };
}

export async function* runConversation(userMessage: string, options: RunOptions): AsyncGenerator<RunEvent> {
  const { provider, model, signal } = options;
  let steps = 0;
  const seen = new Map<string, string>();
  try {
    const key = await options.resolver.resolve(provider.id);
    const { file } = options;
    const attached: Block[] = [
      ...(options.picture ? [{ type: 'image' as const, ...options.picture }] : []),
      ...(file?.kind === 'pdf' ? [{ type: 'document' as const, name: file.name, data: file.data }] : []),
      ...(file?.kind === 'text' ? [{ type: 'text' as const, text: fileText(file.name, file.text) }] : [])
    ];
    const messages: Message[] = [...(options.history ?? []), { role: 'user', content: [...attached, { type: 'text', text: userMessage }] }];
    let { tools } = options;
    let blind = false;

    while (steps < options.maxSteps && !signal?.aborted) {
      steps += 1;
      // Providers want the roles to alternate, so added text joins the tool results when those are what came last.
      const say = (text: string): void => {
        const last = messages.at(-1)!;
        if (last.role === 'user') last.content.push({ type: 'text', text });
        else messages.push({ role: 'user', content: [{ type: 'text', text }] });
      };
      for (const text of options.inbox?.take() ?? []) {
        say(text);
        seen.clear();
        yield { type: 'steer', text, read: true };
      }
      const replyOnly = tools.length > 0 && options.maxSteps > 1 && steps === options.maxSteps;
      if (replyOnly) say(fromRunner('this is the last step of the run and no tool can be called. Reply now: what you changed, and what is unfinished or missing from the canvas.'));
      else if (tools.length > 0 && steps === Math.max(2, options.maxSteps - WRAP_UP_STEPS + 1)) {
        say(fromRunner(`this run has ${options.maxSteps - steps + 1} steps left, and the last is for your reply only. Stop improving. Put back now, in as few calls as you can, any node, label or connection you removed and have not redrawn, then reply.`));
      }
      const assistant: Block[] = [];
      let text = '';
      let stop: 'end' | 'tool_use' | 'max_tokens' = 'end';
      let usage: { outputTokens: number; reasoningTokens?: number } | undefined;
      for (;;) {
        let received = false;
        try {
          for await (const event of provider.stream({ model, system: options.system, messages, tools, noTools: replyOnly, maxTokens: options.maxOutputTokens, apiKey: key, signal })) {
            received = true;
            if (event.type === 'text') { text += event.text; yield { type: 'text', text: event.text }; }
            else if (event.type === 'tool_use') assistant.push(event);
            else if (event.type === 'usage') usage = event;
            else stop = event.reason;
          }
          break;
        } catch (error) {
          const { message } = error as Error;
          const shown = pictured(messages);
          if (received || signal?.aborted || !shown.length || !mayBePicture(message, model)) throw error;
          blind = true;
          tools = tools.filter(t => t.name !== LOOK_TOOL);
          for (const result of shown) {
            delete result.picture;
            result.content = 'Pictures are not available with this model. Check with check_layout and describe_scene instead, and do not claim to have seen the canvas.';
          }
          options.log?.(`pictures withdrawn: ${message.slice(0, 200)}`);
          yield { type: 'tool', name: LOOK_TOOL, isError: true, detail: 'The model did not accept the picture, so the run goes on without it' };
        }
      }
      for (const result of pictured(messages)) {
        delete result.picture;
        result.content += ' It was attached for one step only.';
      }
      const spent = usage ? `, ${usage.outputTokens} output tokens${usage.reasoningTokens ? ` (${usage.reasoningTokens} reasoning)` : ''}` : '';
      options.log?.(`step ${steps}: stop=${stop}${spent}`);
      if (text) assistant.unshift({ type: 'text', text });
      if (assistant.length) messages.push({ role: 'assistant', content: assistant });

      if (stop === 'max_tokens') {
        const used = usage ? ` (${usage.outputTokens} used${usage.reasoningTokens ? `, ${usage.reasoningTokens} of them on reasoning` : ''})` : '';
        throw new Error(`The model ran out of output tokens${used}; a reasoning model spends them on thinking too. Raise AI_MAX_OUTPUT_TOKENS, lower the model's reasoning effort with AI_REQUEST_EXTRA, or ask for less`);
      }
      const calls = assistant.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use');
      // Without a reply, or with a call made anyway (not run: nothing would check or undo it), the run was cut off.
      if (replyOnly && (!text || calls.length)) break;
      if (calls.length === 0) {
        if (options.inbox?.pending && steps < options.maxSteps && !signal?.aborted) continue;
        yield* unread(options.inbox);
        yield { type: 'done', steps, stopped: false };
        return;
      }

      const results: Block[] = [];
      for (const call of calls) {
        if (signal?.aborted) break;
        const result = blind && call.name === LOOK_TOOL ? { text: 'Pictures are not available with this model.', isError: true } : await runTool(call, options);
        const repeat = `${call.name} ${JSON.stringify(call.input)}`;
        const answer = `${result.text}${result.picture?.data ?? ''}`;
        const unchanged = seen.get(repeat) === answer;
        seen.set(repeat, answer);
        options.log?.(`tool ${call.name} ${result.isError ? `failed: ${result.text.slice(0, 200)}` : 'ok'}`);
        yield { type: 'tool', name: call.name, isError: result.isError, ...(result.isError ? { detail: result.text.slice(0, 200) } : {}), ...(result.canvas ? { canvas: result.canvas } : {}) };
        results.push({ type: 'tool_result', toolUseId: call.id, content: unchanged ? `${truncate(result.text)}\n\n(This is the same call with the same result as before, so it changed nothing: stop, or try something different.)` : truncate(result.text), isError: result.isError, ...(result.picture ? { picture: result.picture } : {}) });
      }
      if (signal?.aborted) break;
      messages.push({ role: 'user', content: results });
    }

    yield* unread(options.inbox);
    if (signal?.aborted) yield { type: 'done', steps, stopped: true };
    else yield { type: 'error', message: `Stopped after ${options.maxSteps} steps; raise AI_MAX_STEPS to allow more` };
  } catch (error) {
    yield* unread(options.inbox);
    if (signal?.aborted) yield { type: 'done', steps, stopped: true };
    else {
      const { message } = error as Error;
      // Past the first step the model has already taken the attachment.
      const why = steps !== 1 ? undefined
        : options.picture && refusedPicture(message, model) ? 'The model did not accept the picture; it may not be able to see images. Choose a model with vision, or describe the diagram in words.'
        : options.file?.kind === 'pdf' && unreadablePdf(message, model) ? 'The model did not accept the PDF; it may not read PDFs, or this one is encrypted, damaged or too long. Choose another model, or attach the text or pictures of the pages.'
        : undefined;
      yield { type: 'error', message: why ? `${why} (${message})` : message };
    }
  }
}
