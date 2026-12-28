# Development

```bash
npm run type-check
npm run build
npm run cli -- status      # run the CLI from the local build
npm run sync:skills        # after editing skills/daigram-skill, sync the repo-local agent copy
```

## Checks

`npm test` builds the server and runs most of the check scripts in `scripts/` one after another; each group is also an `npm run test:*` script of its own (see `package.json`). After `npm run build`, `node scripts/run-checks.mjs` runs them all in parallel, as CI does (except `check-render-parity.mjs`, which needs network access). CI also runs the type checks, both Docker builds and the browser tests.

## Browser tests

These Chromium tests drive the editor against an isolated localhost server. Build first. They refuse to reuse an
existing server; set `CANVAS_TEST_PORT` if port 51910 is occupied.

```bash
npx playwright install chromium
npm run type-check:frontend
npm run test:canvas
```

## Smoke tests

```bash
npx -y daigram start
npx -y daigram status
npx -y daigram add --one '{"type":"rectangle","x":100,"y":100,"width":300,"height":200}'
npx -y daigram describe
curl http://127.0.0.1:3000/health
```

With the MCP Inspector, after `npm run build`:

```bash
npx @modelcontextprotocol/inspector --cli \
  -e EXPRESS_SERVER_URL=http://127.0.0.1:3000 \
  -e ENABLE_CANVAS_SYNC=true -- \
  node dist/index.js --method tools/list

npx @modelcontextprotocol/inspector --cli \
  -e EXPRESS_SERVER_URL=http://127.0.0.1:3000 \
  -e ENABLE_CANVAS_SYNC=true -- \
  node dist/index.js --method tools/call --tool-name create_element \
  --tool-arg type=rectangle --tool-arg x=100 --tool-arg y=100 \
  --tool-arg width=300 --tool-arg height=200
```

For UI checks with `agent-browser`:

```bash
agent-browser install
agent-browser open http://127.0.0.1:3000
agent-browser wait --load networkidle
agent-browser screenshot /tmp/canvas.png
```
