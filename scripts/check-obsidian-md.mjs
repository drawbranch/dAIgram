// .excalidraw.md import: the Drawing block, plain and lz-string compressed. Ported from mcp_excalidraw (bc1c656).
import assert from 'node:assert/strict';
import { extractSceneJsonFromObsidianMd } from '../dist/core/obsidian-md.js';
import { EXACT_LIMIT_PACKED, LIMIT_BYTES, OVER_LIMIT_PACKED, SMALL_PACKED, SMALL_SCENE } from './lib/obsidian-lz-fixtures.mjs';

const block = (kind, payload) => `\n# Excalidraw Data\n## Drawing\n\`\`\`${kind}\n${payload}\n\`\`\`\n`;

assert.equal(extractSceneJsonFromObsidianMd(block('json', SMALL_SCENE)), SMALL_SCENE);
// Vault files wrap long base64 lines.
assert.equal(extractSceneJsonFromObsidianMd(block('compressed-json', SMALL_PACKED.replace(/(.{16})/g, '$1\n'))), SMALL_SCENE);
assert.equal(Buffer.byteLength(extractSceneJsonFromObsidianMd(block('compressed-json', EXACT_LIMIT_PACKED))), LIMIT_BYTES);
assert.throws(() => extractSceneJsonFromObsidianMd(block('compressed-json', OVER_LIMIT_PACKED)), /10 MiB import limit/);

console.log('Obsidian import checks passed');
