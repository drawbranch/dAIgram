export interface SecretResolver {
  resolve(provider: string): Promise<string>;
}

export interface Picture {
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  // base64, without the data: prefix
  data: string;
}

// The built-in AI's way to see the canvas; the runner withdraws it from a model that takes no pictures.
export const LOOK_TOOL = 'get_canvas_screenshot';

export type Attachment =
  | { kind: 'text'; name: string; text: string }
  // data: base64
  | { kind: 'pdf'; name: string; data: string };

export type Block =
  | { type: 'text'; text: string }
  | ({ type: 'image' } & Picture)
  // A PDF, given to the model as it is.
  | { type: 'document'; name: string; data: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  // picture: sent with the next request only.
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean; picture?: Picture };

export interface Message {
  role: 'user' | 'assistant';
  content: Block[];
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type ProviderEvent =
  | { type: 'text'; text: string }
  // invalid: the arguments were not valid JSON; the model is told so instead of the call running.
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown>; invalid?: boolean }
  // For the log and the out-of-tokens message; reasoning tokens are part of outputTokens.
  | { type: 'usage'; outputTokens: number; reasoningTokens?: number }
  | { type: 'stop'; reason: 'end' | 'tool_use' | 'max_tokens' };

export interface ToolOutcome {
  text: string;
  isError: boolean;
  // canvas: the name of the other canvas the call was on.
  canvas?: string;
  picture?: Picture;
}

export interface ProviderRequest {
  model: string;
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  // The model may not call any of them this time; each provider says so in the way its API takes with a history of calls.
  noTools?: boolean;
  maxTokens: number;
  apiKey: string;
  signal?: AbortSignal;
}

export interface AiProvider {
  id: string;
  stream(request: ProviderRequest): AsyncIterable<ProviderEvent>;
}

export type RunEvent =
  | { type: 'text'; text: string }
  // canvas: the name of the other canvas the call was on.
  | { type: 'tool'; name: string; isError: boolean; detail?: string; canvas?: string }
  // A message added to the run: read when the model is given it, not read when the run ended first.
  | { type: 'steer'; text: string; read: boolean }
  | { type: 'done'; steps: number; stopped: boolean }
  | { type: 'error'; message: string };
