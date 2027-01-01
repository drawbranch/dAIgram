# Diagrams

## Layout

`layout_diagram` (CLI: `layout`) takes nodes, edges and groups and places, sizes and joins them with right-angled arrows (layered layout, up to 100 nodes). Kinds `state`, `start` and `end` draw a state machine, `class` draws a UML class (with a `relation` on the edge: inheritance, implementation, composition, aggregation), and groups may hold groups (C4-style boundaries). Set `type: "swimlane"` for a lane per group across a flow, or `type: "gantt"` for tasks with `start` and `days` (the dates are read back from where the bars are). Set `type: "mindmap"` for a mind map: a tree drawn round its centre, a colour for each branch, dashed for what is planned. Set `type: "sequence"` for a sequence diagram: participants with lifelines and messages that stay attached when a participant moves; one from a participant to itself loops beside its lifeline.

`daigram extract [--mermaid]` reads the diagram back, `daigram update-diagram` changes it without moving other shapes, and `daigram diff` compares a definition with the canvas.

## ER diagrams and tables

Edges take a `cardinality` (`one`, `zero-or-one`, `one-or-many`, `zero-or-many` at each end) for ER relationships, drawn as crow's feet (Excalidraw has no zero, so an optional end looks like the plain one; `extract_diagram` still reports it). A table is drawn as one group (outline, coloured title bar, a left-aligned row for each column and thin rules between them), and an edge between tables can name a column at each end (`fromColumn`, `toColumn`): its arrow then joins that row. An edge between tables that names neither is joined by column name only when that is unambiguous (`installation_id` marked `FK`, the table `installation` with one `PK`, no role-named key such as `approver_id` that could be meant instead), from `layout_diagram`, `update_diagram` or a Mermaid `erDiagram`; otherwise it joins the tables and, if there are FK columns it could mean, a warning asks which. An arrow that means the whole table joins its title row, also one bound by hand to the table's id (made right-angled if straight would cross the rows; `route_arrows` moves older ones). A field the diagram type cannot draw is listed in `warnings`.

## Shapes

Nodes can be a `database` or `queue` (cylinders), a `cloud` or a `person`, which Excalidraw has no shape for; the editor's Library panel also holds those four, a table and a sequence participant (its header and lifeline), each placed as one group.

## Links and drill-down

A node can carry a `link` to another node, a frame (by name) or an element: Ctrl+click (Cmd+click on a Mac) on it, or its link icon, jumps there, and the Back button or Alt+Left returns, so a diagram can drill down into other frames.

## Comparing

`daigram compare <snapshot|file.excalidraw>` says what changed from that diagram to the canvas and, with `--out`, draws both with added, removed and changed parts coloured and the rest faded (`POST /api/compare`; `--focus` draws only the changes and what they are joined to, with the empty space closed up; `--around <n>`, up to 10, also keeps the n boxes lying nearest each change; `brief` in the request cuts the tables that did not change down to their names; `maxSize` in the request, in pixels, shrinks each picture so that neither side is longer).

## Descriptions

A shape, an arrow or a line can carry a **description**, plain text for what does not belong on the drawing: **Add description** in the element actions, after which a badge on its corner (half way along an arrow) opens it in a card (`description` on a node in `layout_diagram` and `update_diagram`; `extract_diagram` returns it; anyone who can view the canvas can read it).

## Evidence

A node or an arrow can carry `evidence`, where it came from and how sure that is: `parsed` (a parser found it), `cited` (a file, its lines and a quote of them) or `inferred` (nothing to check); `daigram evidence check` looks the cited quotes up in the files, from the directory it runs in (`--root <dir>` for another); `POST /api/evidence/check` does the same with files the caller sends (`{"files": {"src/pay.ts": "…"}, "frame"?}`, 10 MB at most). In the page, an element with evidence has a small `</>` badge, which opens a card with the file, lines and quote. With `DAIGRAM_EVIDENCE_URL` set (with `{file}`, `{start}`, `{end}`, `{commit}`, for example `vscode://file//path/to/repo/{file}:{start}`) the card also has an **Open source** button, and Alt/Option+click on a shape or an arrow opens the source directly.

## Link, subtext and text background

Selecting an element adds sections to the end of the format panel at the left: **Link** with **Copy link to this** and **Set link** (a URL or a frame), and **Text** with a **Subtext** field (a smaller, muted line under a shape's label, so `Apollo` can carry `{key}`; it follows the shape and is its own text, which you can also move or edit on the canvas) or, for a text, **Text background** (a snug box behind it, so it stays readable over arrows and shapes; in the canvas colour unless you pick another).

## Checking the layout

`check_layout` reports labels that do not fit, overlaps, arrows through shapes, labels struck out by arrows and clipped frames; `fit_to_text`, `route_arrows` and the bulk tools fix them. `daigram check` is the same from the CLI.

## Headless rendering

`screenshot`, `export_to_image` and `get_canvas_screenshot` render without a browser. Inside the canvas server, the scene is prepared with the canvas tab's own code (label sizing, wrapping and centering, defaults) and Excalidraw's own `exportToSvg` draws it under Node (a small jsdom shim supplies the DOM it expects, and text is measured with the bundled fonts' real glyph widths); [resvg](https://github.com/thx/resvg-js) rasterizes the SVG to PNG. The output is what the Excalidraw canvas draws — same SVG structure as a browser export, text within half a pixel — and it is deterministic: an unchanged scene renders to byte-identical SVG and PNG, so committed images stay diff-clean.

- **Fonts**: Excalifont, Virgil, Cascadia Code and Liberation Sans ship as TTFs in `assets/fonts` (all SIL OFL 1.1; see `assets/fonts/LICENSES.md`). SVGs embed the faces they use, so they look right in browsers, GitHub and editors. Nunito, Lilita One and Comic Shanns render with the closest bundled face for now. Text in other scripts (CJK, emoji) falls back to the machine's fonts, with a warning.
- **Load:** the server rasterizes two PNGs at a time and queues twenty more; beyond that an export answers `503`.
- **Options** (CLI flags / REST body / MCP params): `background`, `dark`, `scale` 1–4 (PNG), `padding`, `elementIds` or `frameId` to render a subset, `embedFonts` (CLI/REST only), `embedScene` (PNG only, default false, though the editor's export dialog starts with Embed scene on, offers Dark (following the editor's theme until changed) and a PNG size of 1×, 2× or 3× (2× to start), and can also download every frame as one zip; a headless export, as `screenshot`, `export_to_image` and `POST /api/export/image` do, also names the canvas it was exported from by its `uid`, and the frame if one is drawn, so a picture can be matched to its canvas; an export through an open browser tab does not). `DAIGRAM_RENDER_MAX_DIM` (default 4096) caps the PNG's largest side: a larger scene is scaled down, with a warning, however far it spreads, and one that cannot be (too long and thin, or beyond any scale) is refused with a 400, as is a scene with more hatch strokes than can be drawn. An SVG over `DAIGRAM_SVG_MAX_MB` (default 10) is refused with a 400: export a frame or a selection, or a PNG. `.excalidraw` files have no such limit.
- **`--renderer browser`** asks an open canvas tab to render instead (the pre-2.1 path). Useful for a second opinion; it is slower.
- **Offline**: `render docs/arch.excalidraw --out docs/arch.png` needs no canvas server at all — a natural fit for CI jobs that keep images next to committed diagrams.
- **Mermaid** (`mermaid`, `create_from_mermaid`) also converts headless: `@excalidraw/mermaid-to-excalidraw` v3 (Pele layout engine) runs in the server under the same jsdom setup and bundled font metrics, and open tabs just receive the resulting elements. Optional `config` (REST/MCP): `elbow` (`true`, or `{flowchart, state}`), `themeVariables.fontSize` (`8px`–`72px`), and lower-only limits `maxEdges` (≤ 1000, default 500) and `maxTextSize` (≤ 100000, default 50000); old mermaid.js options such as `startOnLoad` are ignored and reported in `warnings`. A `sequenceDiagram` and an `erDiagram` are drawn by daigram's own layouts instead: messages stay attached to the lifelines, and ER entities are tables with a crow's foot for each relationship's cardinality.
- **Still browser-bound**: `set_viewport`.

The renderer bundle is built by `npm run build:server` (`dist/render/excalidraw-node.mjs`); `npm run test:render` exercises it without a browser.
