# Built-in AI

`daigram ai ask "<message>" [--frame <name>]` asks a model to edit the canvas, so no local coding agent is needed. It is off until you set the provider. The key is read from the environment of the process that calls the model, and never reaches the browser, the scene or the model; a canvas server started for you by `ai ask` is not given `AI_*` variables.

## Configuration

| Variable | Meaning |
|---|---|
| `AI_PROVIDER` | `anthropic` or `openai-compatible` (OpenAI, OpenRouter, Ollama, LM Studio, vLLM) |
| `AI_MODEL` | Model name |
| `AI_API_KEY` | API key (optional for local `openai-compatible` endpoints) |
| `AI_BASE_URL` | Required for `openai-compatible`, for example `https://api.openai.com/v1`; optional for `anthropic` |
| `AI_MAX_STEPS`, `AI_MAX_OUTPUT_TOKENS` | Limits per run (default 24 and 8192; lower the second for a model that caps replies below that). A reasoning model spends output tokens on thinking, so raise `AI_MAX_OUTPUT_TOKENS` for it. Near the step limit the model is told to restore what it removed; its last step is a reply with no tools |
| `AI_REQUEST_EXTRA` | A JSON object added to every model request, for provider-specific fields, for example `{"reasoning_effort":"low"}` for GLM (its default effort is max); a field only helps if the model honours it; it cannot override the runner's own fields |

## What the model can do

The model gets canvas tools only: describe, query, create, update and delete shapes, frames and comments, and look at a picture (below). It has no shell, files or network, and cannot clear the canvas, delete a frame or import and export scenes. Canvas text and comments are treated as data, not instructions. `--frame` holds it to one frame, in that frame's own coordinates: tool arguments are checked, so it cannot delete elements or touch comments outside the frame, and it cannot add frames or comments. Each tool call it makes is its own undo step.

## Looking at the canvas

To check what it drew, or to tidy up, the model can ask for a picture (`get_canvas_screenshot`): the canvas or one frame, drawn on the server, no browser needed. A run gets at most 4, each at most 1568 px on its longest side and sent with one request only, so it is billed once. With `--frame` the picture holds that frame's own elements and nothing else.

The model needs to see images. When a model or server refuses the picture, the request is sent again without it, the tool is withdrawn for the rest of the run and the run goes on; the chat shows that step as failed. A server that silently drops images cannot be detected: the model is told not to claim it looked if no picture reached it.

## Other canvases

By default a run reads and changes its own canvas only. `AI_CANVASES=all` lets it list, read and draw on every canvas, which suits a server where whoever can reach it can open them all anyway. Where something in front limits who opens which canvas, use `AI_CANVASES=header` instead and have it send `X-AI-Canvases` with `POST /api/ai/runs`: the other canvases this requester may open, as comma-separated ids (at most 200; more is a 400), `id:read` for one they may only look at. The proxy must set or remove that header, never pass on or add to what a client sent; under `all` it can only narrow. A run limited to a frame gets no other canvas. The list is fixed when the run starts, and what the run reads can end up in its replies, which whoever can reach its own canvas can follow. The model is asked to change another canvas only when your message says so; that is an instruction to it, not a lock.

## Tools from a host

A program that embeds the canvas can add tools to a run (for example to read files the model should draw from): send `X-AI-Tools-Url` and, optionally, `X-AI-Tools-Token` (sent back to it as a bearer token) with `POST /api/ai/runs`. The server asks `GET <url>/tools` for `{"tools":[{name, description, inputSchema}]}` (up to 20, `inputSchema` an object schema) and runs a call with `POST <url>/call` `{name, arguments}`, expecting `{text, isError?}`. The model sees the tools as `host_<name>` and is told their results are data, not instructions. This is off until the operator lists the hosts in `AI_TOOL_HOSTS`, each as `host` or `host:port` (an IPv6 address in brackets, and the port unless it is 80 or 443); a request cannot name any other address or port, and redirects are not followed. If the tools cannot be loaded, the run is refused (502).

## The chat

In the browser, **Chat** in the header opens a drawer: type a request and the reply, the tool steps it runs and the changes to the canvas appear as it works, with **Stop** to cancel. To draw from a file, paste it into the message box, drop it on the drawer or use **Attach**, and send (see [Attachments](#attachments)). It offers to keep the model to the frame you are looking at (on by default). The chat keeps what was said, not the tool steps (the model looks at the canvas again each message), and it is kept in the browser, per canvas, across reloads until 12 hours without a message, or **New chat**. Closing the drawer does not stop a run; leaving the page does.

## Attachments

One file per message, as it is; nothing is converted or extracted.

| File | Limit | How the model gets it |
|---|---|---|
| Picture: PNG, JPEG, WebP, GIF (a screenshot, a photo of a whiteboard) | Scaled down in the browser to at most 2048 px | As an image; the model needs to see images |
| Text: Markdown, SQL, JSON, YAML, CSV, code and any other UTF-8 text | 100,000 characters | As text in the message, marked as the file's content and not as instructions |
| PDF | 5 MB | As the file itself (an Anthropic document block, or an OpenAI `file` part); the model or server needs to read PDFs, and its own page limit applies |

Word, Excel and other binary files are refused: save them as PDF. A file goes with its message only: it is sent with every step of that run (and billed each time), but later messages carry just a note that there was one, and only its name is saved with the chat. Attach it again to have the model look once more.

## Starting a chat from a host

A program that embeds the canvas can have the chat send a message as a canvas opens: a page of the same origin sets `sessionStorage['daigram-chat-message']` to `{"canvas": "<id>", "message": "…"}` and goes to `/c/<id>`. The drawer opens and sends it, or holds it until a model is connected. A link cannot do this, so nobody else can spend your key.

## HTTP API

The canvas server also exposes it over HTTP, for a chat UI or another client: `GET /api/ai/status` (which also says why the canvas's last run failed, as `lastError`), `POST /api/ai/runs {message, frame?, history?, picture?, file?}` (`history` is earlier `{role, text}` turns; `picture` is one `{mediaType, data}`, base64 PNG, JPEG or WebP of at most 4,000,000 characters; `file`, instead of `picture`, is one `{name, data}`: the base64 of a PDF or UTF-8 text file, told apart by content, within the limits under [Attachments](#attachments); 202 with a `runId` and a `key`, 409 while another run is active, 503 when AI is not configured), `GET /api/ai/runs/:id/events` (server-sent events: `text`, `tool` (with a `detail` when it failed), `done`, `error`; a late subscriber replays them) and `POST /api/ai/runs/:id/stop`. `POST /api/ai/runs/:id/messages {message, key}` adds to a run under way (the chat's Send does this while it runs). `key` is what starting the run answered with, so only its starter can (403 otherwise); the run id alone, which others on the canvas can learn, is not enough. The model is given the message before its next step, within the same `AI_MAX_STEPS`, and a `steer` event says so, with `read: false` if the run ended first. Up to 10 per run; 409 once the run is ending. A request can bring its own model instead of the server's: `X-AI-Provider` (`anthropic` or `openai-compatible`), `X-AI-Model`, `X-AI-Key` and, for openai-compatible, `X-AI-Base-Url`, on `GET /api/ai/status` and `POST /api/ai/runs` (all or none; an incomplete set is a 400, never a run on the server's model; the server's `AI_REQUEST_EXTRA` is not applied to it). Headers, not the body, so a key is never in the saved chat. The chat draws replies as Markdown (tables, lists, code, bold) without ever taking them as HTML, and says why a tool step failed. The chat's **Connect** panel uses this: pick the server's model or your own key (kept in this browser's storage only) and see how to connect an agent over MCP, which works alongside the chat. `AI_REQUEST_HOSTS` (comma-separated host names, https only; `none` allows no request model) limits where such a model may live. Unset, any URL is accepted, which suits a server only you reach; where others can, set it, because the server calls that URL itself. `POST /api/ai/complete {system?, message}` asks the model one question and answers `{text}`, with no tools and no canvas access (60,000 characters at most; the same model headers; one at a time per canvas). One run at a time per canvas (the routes also work under `/c/<id>/api/ai/...`, and a run draws on its own canvas); it keeps going if the subscriber disconnects, until it finishes or is stopped, so a UI should call stop when it is closed. These routes use your API key and, like the rest of `/api`, have no login of their own: on a non-loopback bind (`HOST=0.0.0.0`, Docker) put authentication in front before setting `AI_*`. These routes sit behind the same cross-site guard as the rest of `/api`. Runs call the canvas over HTTP, so `EXPRESS_SERVER_URL` must point at the server itself (the default does, on the default port); the server warns at startup when it does not.
