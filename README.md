# daigram

[![NPM Version](https://img.shields.io/npm/v/daigram)](https://www.npmjs.com/package/daigram)
[![License](https://img.shields.io/badge/license-AGPL--3.0--only%20AND%20MIT-blue.svg)](https://github.com/drawbranch/dAIgram/blob/main/LICENSE)

**A whiteboard you and your AI agent share.** Ask for a diagram, then drag a box, leave a comment or ask for a change. The agent sees what you did and works from there, so the diagram stays yours to edit instead of being generated again.

![In the built-in chat: a checkout architecture is drawn from one sentence, then two comments pinned on it are worked through](https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/demo-chat.gif)

It runs on your machine, draws on a live [Excalidraw](https://excalidraw.com) canvas and needs no account or API key. Say it like "diagram" without the middle syllable: /ˈdaɪ.ɡræm/.

## Why it is different

- **One canvas, both ways.** You edit, comment and chat where the agent draws.
- **The agent can check its work.** It reads the scene, takes screenshots without a browser and runs a layout check.
- **Diagrams can say why.** A box or arrow can carry a description, and the file and lines it came from.
- **Three ways in.** A CLI with an agent skill, an MCP server (stdio or HTTP) and a REST API.

Excalidraw's [official MCP](https://github.com/excalidraw/excalidraw-mcp) shows a diagram inside your chat. daigram is a canvas that stays, which your agent changes element by element and you keep as a file.

## Install

You need Node.js 20.3 or newer. Paste this into your coding agent:

```text
Install daigram so you can draw diagrams for me:
1. Run: npx -y daigram install-skill --dir <your skills directory>
2. Read the installed daigram-skill/SKILL.md.
3. Run: npx -y daigram start, and tell me to open http://127.0.0.1:3000
4. Draw two connected boxes, take a screenshot and show me.
```

Or do it yourself:

```bash
npx -y daigram install-skill                # the skill, for Claude Code and Codex
claude mcp add daigram -- npx -y daigram    # or MCP instead
```

Claude Desktop, Cursor, Codex CLI, OpenCode, Antigravity and Docker: see [setup](https://github.com/drawbranch/dAIgram/blob/main/docs/setup.md#mcp-clients).

## First five minutes

In an empty directory (bash or zsh):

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

(**Open source** appears once you set [`DAIGRAM_EVIDENCE_URL`](https://github.com/drawbranch/dAIgram/blob/main/docs/diagrams.md#evidence).)

## With your coding agent

An agent reads a repository and draws it, each box citing the lines it came from. A question pinned to a box is answered on the diagram.

![A coding agent in a terminal clones this repository and draws how its AI chat works; a comment pinned to a box asks what happens on failure, and the agent adds that path](https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/demo-agent.gif)

## Features

- **Layout from a description:** flowcharts and architecture with groups, sequence, ER and UML class diagrams, state machines, mind maps, swimlanes, Gantt charts and tables. Mermaid imports too.
- **Change without redrawing:** add, rename or remove parts while the rest stays put, and compare with an earlier version in colour.
- **Built-in AI chat** with your own model, which draws from what you attach (a picture of a diagram, a text file or a PDF) and, if the model sees images, looks at the canvas to check its work.
- **Files:** `.excalidraw`, SVG, PNG and Obsidian notes. A PNG can carry its own scene, so `daigram edit picture.excalidraw.png` changes it in place.
- **Bigger work:** several canvases, frames, links from a box to a detail view, and a layout that works on a phone.

## Your own key

The chat can use a model and key you enter in the browser, so nothing needs setting on the server.

<img src="https://raw.githubusercontent.com/drawbranch/dAIgram/main/docs/demo-own-key.gif" width="300" alt="Entering a provider, model and API key in the chat panel, then getting a first reply">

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

[Issues](https://github.com/drawbranch/dAIgram/issues) and pull requests are welcome; see [CONTRIBUTING](https://github.com/drawbranch/dAIgram/blob/main/CONTRIBUTING.md) and [SECURITY](https://github.com/drawbranch/dAIgram/blob/main/SECURITY.md). If daigram helps you, a star helps others find it.

[AGPL-3.0-only](https://github.com/drawbranch/dAIgram/blob/main/LICENSE) for the changes and additions in this project; the work it is based on, [mcp_excalidraw](https://github.com/yctimlin/mcp_excalidraw) 2.2.0 © [yctimlin](https://github.com/yctimlin), stays under its [MIT licence](https://github.com/drawbranch/dAIgram/blob/main/LICENSE-MIT) (see [NOTICE](https://github.com/drawbranch/dAIgram/blob/main/NOTICE)). Its release notes are on [its releases page](https://github.com/yctimlin/mcp_excalidraw/releases). [Excalidraw](https://github.com/excalidraw/excalidraw) is its own MIT-licensed project; daigram is not affiliated with its team.
