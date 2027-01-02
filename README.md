<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/daigram-mark-dark.svg">
  <img src="https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/daigram-mark.svg" alt="" width="80">
</picture>

# dAIgram

Pronounced “DYE-gram” (/ˈdaɪ.ɡræm/)

**A whiteboard you and your AI agent share.**

</div>

[![NPM Version](https://img.shields.io/npm/v/daigram)](https://www.npmjs.com/package/daigram)
[![License](https://img.shields.io/badge/license-AGPL--3.0--only%20AND%20MIT-blue.svg)](https://github.com/drawbranch/dAIgram/blob/main/LICENSE)

Ask your agent to draw a diagram. Move a box, pin a question, or draw something yourself. Your agent sees your changes and builds on them instead of starting over.

**Don't just generate diagrams with AI. Build and refine them together.**

![In the built-in chat: a checkout architecture is drawn from one sentence, then two comments pinned on it are worked through](https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/demo-chat.gif)

**[Get started with your coding agent](#quickstart-your-coding-agent)** or **[with the built-in chat](#quickstart-the-built-in-chat)**.

**Local-first and open source.** It runs on your machine, draws on a live [Excalidraw](https://excalidraw.com) canvas and needs no account or hosted service. You choose the coding agent or model, and what it reads from the canvas goes to that model's provider.

## Why daigram

- **Edit both ways.** Drag a box, rename it or draw your own; the agent reads the canvas as it is and works from there.
- **Point instead of describing.** Pin a comment to a shape and ask the agent to deal with it: no "the box on the left, under the queue".
- **See why something is there.** A box or arrow can cite the file and lines it came from, and `daigram evidence check` says when a quoted line is no longer there.
- **Use what you already use.** A coding agent through a CLI and skill or through MCP, the built-in AI chat, or plain REST, all on the same canvas.

## Understand a codebase

Ask your coding agent how something works and get a diagram you can check: its boxes and arrows can cite the file, lines and quote they came from. When a question comes up, pin it to the box and the answer lands on the diagram.

![A coding agent in a terminal clones this repository and draws how its AI chat works; a comment pinned to a box asks what happens on failure, and the agent adds that path](https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/demo-agent.gif)

Open a citation to read it:

![The card for a cited source: file, lines, quote and an Open source button](https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/evidence.png)

(**Open source** appears once you set [`DAIGRAM_EVIDENCE_URL`](https://github.com/drawbranch/dAIgram/blob/main/docs/diagrams.md#evidence).)

## Quickstart: your coding agent

Your agent brings its own model, so **daigram needs no API key**. You need Node.js 20.19+, 22.13+ or 24+. Paste this into Claude Code, Codex or another coding agent:

```text
Install daigram so you can draw diagrams for me:
1. Run: npx -y daigram install-skill --dir <your skills directory>
2. Read the installed daigram-skill/SKILL.md.
3. Run: npx -y daigram start, and tell me to open http://127.0.0.1:3000
4. Draw two connected boxes, take a screenshot and show me.
```

Or do it yourself:

```bash
npm install -g daigram   # optional: lets you type `daigram` instead of `npx -y daigram`
npx -y daigram install-skill                # the skill, for Claude Code and Codex
claude mcp add daigram -- npx -y daigram    # or MCP instead
```

Claude Desktop, Cursor, Codex CLI, OpenCode, Antigravity and Docker: see [setup](https://github.com/drawbranch/dAIgram/blob/main/docs/setup.md#mcp-clients).

## Quickstart: the built-in chat

No coding agent needed, but **you do need a model**: an API key from Anthropic, OpenAI or a compatible provider, or a local server such as Ollama.

```bash
npx -y daigram start    # open http://127.0.0.1:3000, then Chat
```

Port 3000 taken? Set `EXPRESS_SERVER_URL=http://127.0.0.1:3001` ([troubleshooting](https://github.com/drawbranch/dAIgram/blob/main/docs/setup.md#troubleshooting)).

In the chat, choose **Connect**, then **My own key**, and enter the provider, model and key (a local server may need no key). The key is kept in your browser. To set one model for the server instead, see [Built-in AI](https://github.com/drawbranch/dAIgram/blob/main/docs/ai.md).

<img src="https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/demo-own-key.gif" width="300" alt="Entering a provider, model and API key in the chat panel, sending Ping and getting a reply">

## Try it by hand

No agent and no API key: this draws a small diagram with a cited source. In an empty directory (bash or zsh):

```bash
echo 'const db = new Pool({ connectionString: process.env.DATABASE_URL })' > app.js

cat > diagram.json <<'JSON'
{"direction": "right",
 "nodes": [
  {"id": "web", "label": "Web app"},
  {"id": "api", "label": "API", "description": "Serves the web app. Stateless, so it can be scaled out."},
  {"id": "db", "label": "Postgres", "kind": "database"}],
 "edges": [
  {"from": "web", "to": "api", "label": "HTTPS"},
  {"from": "api", "to": "db", "label": "SQL", "evidence": {"grade": "cited", "file": "app.js", "lines": [1, 1],
    "quote": "new Pool({ connectionString: process.env.DATABASE_URL })"}}]}
JSON

npx -y daigram start                        # open http://127.0.0.1:3000
npx -y daigram layout diagram.json          # placed and joined for you
npx -y daigram evidence check               # is the quoted line really there?
npx -y daigram screenshot --out diagram.png
npx -y daigram export --out architecture.excalidraw
```

In the browser, click the badge on **API** to read its description and the `</>` badge on **SQL** to see the source. Move a box, then Ctrl+right-click (Cmd on a Mac) to leave a comment, and ask your agent to resolve the open comments.

## How it compares

Each of these is good at something; pick by how the diagram will be used. This is how their own documentation described them in December 2026.

| If you use | It suits | What differs with daigram |
|---|---|---|
| [Mermaid](https://github.com/mermaid-js/mermaid) | Diagrams written as text, reviewed in a diff and rendered in Markdown | You move and draw shapes by hand, and comment on them. The cost: a canvas file is harder to diff than text. daigram imports Mermaid |
| [draw.io](https://www.drawio.com) or [Excalidraw](https://excalidraw.com) by hand | Full manual control and, in draw.io, a very large shape library | An agent edits the same canvas, shape by shape. daigram draws with Excalidraw and reads its files |
| [draw.io MCP](https://github.com/jgraph/drawio-mcp) | Generating a diagram in your chat, marking shapes to ask about them (a prototype), and opening or saving it as a draw.io file | A canvas that stays, with comment threads pinned to shapes that the agent can answer and resolve later, and source citations |
| [Excalidraw MCP](https://github.com/excalidraw/excalidraw-mcp) (official) | A diagram drawn inside your chat app, with nothing to run yourself | A canvas that stays outside the chat, that a coding agent can change element by element and check |
| [mcp_excalidraw](https://github.com/yctimlin/mcp_excalidraw) | A live canvas for coding agents: CLI, MCP, REST, screenshots, under the MIT licence | daigram is built on it and adds comments, source citations, layout from a description and a built-in chat, under the AGPL |

daigram exists because of [mcp_excalidraw](https://github.com/yctimlin/mcp_excalidraw) by [yctimlin](https://github.com/yctimlin) and [Excalidraw](https://github.com/excalidraw/excalidraw).

## Features

- **Layout from a description:** say what is in it, and the shapes are placed and joined for you. Mermaid imports too.
- **Change without redrawing:** add, rename or remove parts while the rest stays put, and compare with an earlier version in colour.
- **Built-in AI chat** with your own model, which draws from what you attach (a picture of a diagram, a text file or a PDF) and, if the model sees images, looks at the canvas to check its work.
- **Files:** `.excalidraw`, SVG, PNG and Obsidian notes. A PNG can carry its own scene, so `daigram edit picture.excalidraw.png` changes it in place.
- **Together:** others on the same canvas show as named pointers and selections, and you can chat with them.
- **Bigger work:** several canvases, frames, links from a box to a detail view, and a layout that works on a phone.

### Diagram types

| Type | Good for |
|---|---|
| Flowchart and architecture | Steps, decisions and services, with groups |
| Sequence | Who calls whom, in order |
| Entity-relationship and tables | A database's tables and keys |
| UML class | Classes and how they relate |
| State machine | What a thing can be, and what changes it |
| Mind map | Breaking an idea down |
| Swimlane | A process across people or teams |
| Gantt | A plan over time |

### Entity-relationship diagrams

Draw an editable database schema from SQL. Foreign-key arrows attach to the relevant columns and follow the tables as you move them. The agent can cite the schema behind a relationship.

![A coding agent generates an ER diagram from SQL, opens a foreign-key citation, and a human repositions a table on the shared canvas](https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/demo-er.gif)

## Documentation

- [The canvas](https://github.com/drawbranch/dAIgram/blob/main/docs/canvas.md): canvases, frames, comments, phones, embedding
- [Diagrams](https://github.com/drawbranch/dAIgram/blob/main/docs/diagrams.md): layout, tables, links, comparing, descriptions, evidence, rendering
- [CLI, MCP tools and the agent skill](https://github.com/drawbranch/dAIgram/blob/main/docs/cli.md)
- [Built-in AI](https://github.com/drawbranch/dAIgram/blob/main/docs/ai.md)
- [Setup and configuration](https://github.com/drawbranch/dAIgram/blob/main/docs/setup.md): install, MCP clients, environment variables, security, Docker, troubleshooting
- [Development](https://github.com/drawbranch/dAIgram/blob/main/docs/development.md)

## Good to know

- The canvas is kept in memory unless you set `DAIGRAM_DATA_DIR`.
- The server listens on `127.0.0.1` by default and has no sign-in. Read [security](https://github.com/drawbranch/dAIgram/blob/main/docs/setup.md#security) before exposing it.
- Drawing needs no network service. `share` uploads an encrypted scene to excalidraw.com (or your own server), and the built-in AI calls the model you configure.

## Contributing and licence

daigram is the open-source foundation maintained by [DrawBranch](https://github.com/drawbranch). [Issues](https://github.com/drawbranch/dAIgram/issues) and pull requests are welcome; see [CONTRIBUTING](https://github.com/drawbranch/dAIgram/blob/main/CONTRIBUTING.md) and [SECURITY](https://github.com/drawbranch/dAIgram/blob/main/SECURITY.md). If daigram helps you, a star helps others find it.

[AGPL-3.0-only](https://github.com/drawbranch/dAIgram/blob/main/LICENSE) for the changes and additions in this project; the work it is based on, [mcp_excalidraw](https://github.com/yctimlin/mcp_excalidraw) 2.2.0 © [yctimlin](https://github.com/yctimlin), stays under its [MIT licence](https://github.com/drawbranch/dAIgram/blob/main/LICENSE-MIT) (see [NOTICE](https://github.com/drawbranch/dAIgram/blob/main/NOTICE)). Its release notes are on [its releases page](https://github.com/yctimlin/mcp_excalidraw/releases). [Excalidraw](https://github.com/excalidraw/excalidraw) is its own MIT-licensed project; daigram is not affiliated with its team.
