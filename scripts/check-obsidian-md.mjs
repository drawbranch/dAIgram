// .excalidraw.md import: the Drawing block, plain and lz-string compressed. Ported from mcp_excalidraw (bc1c656).
import assert from 'node:assert/strict';
import { extractSceneJsonFromObsidianMd } from '../dist/core/obsidian-md.js';
import { packedSceneOf, SMALL_PACKED, SMALL_SCENE } from './lib/obsidian-lz-fixtures.mjs';

const block = (kind, payload) => `\n# Excalidraw Data\n## Drawing\n\`\`\`${kind}\n${payload}\n\`\`\`\n`;

assert.equal(extractSceneJsonFromObsidianMd(block('json', SMALL_SCENE)), SMALL_SCENE);
// Vault files wrap long base64 lines.
assert.equal(extractSceneJsonFromObsidianMd(block('compressed-json', SMALL_PACKED.replace(/(.{16})/g, '$1\n'))), SMALL_SCENE);
// Past the 10 MiB a scene may be, as an indented drawing of one can be; bounded all the same.
const LIMIT = 60 * 1024 * 1024;
for (const bytes of [11 * 1024 * 1024, LIMIT]) {
  assert.equal(Buffer.byteLength(extractSceneJsonFromObsidianMd(block('compressed-json', packedSceneOf(bytes)))), bytes);
}
assert.throws(() => extractSceneJsonFromObsidianMd(block('compressed-json', packedSceneOf(LIMIT + 1))), /60 MiB import limit/);

console.log('Obsidian import checks passed');
