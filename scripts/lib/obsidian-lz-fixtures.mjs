// lz-string compressToBase64 fixtures (pieroxy/lz-string, MIT).
// Generated, not compressed at test time.
export const SMALL_SCENE = "{\"type\":\"excalidraw\",\"version\":2,\"elements\":[{\"id\":\"box\",\"type\":\"rectangle\"}],\"files\":{}}";
export const SMALL_PACKED = "N4IgLgngDgpiBcIYA8DGBDANgSwCYCd0B3EAGhADcZ8BnbAewDsEAmcmTGAWxkbBoQBtUHgQgARvWRlw0OInwxUYdIwDmnEAF8AuuQBm2TgPjAtWoA==";

// A compressed scene of `bytes` bytes, nearly all one letter: each code is the entry being defined, one longer than the
// last, so a few kilobytes stand for megabytes. lz-string itself takes many minutes to compress a run that long.
export function packedSceneOf(bytes) {
  const [head, tail] = ['{"type":"excalidraw","elements":[],"pad":"', '"}'];
  const bits = [];
  const put = (value, width) => { for (let i = 0; i < width; i++) bits.push((value >> i) & 1); };
  let size = 4, width = 3, left = 4;
  const grow = () => { if (--left === 0) left = 2 ** width++; };
  const code = c => { put(c, width); size++; grow(); };
  const literal = ch => { put(0, width); put(ch.charCodeAt(0), 8); size++; grow(); size++; grow(); };

  put(0, 2);
  put(head.charCodeAt(0), 8);
  for (const ch of head.slice(1)) literal(ch);
  let run = bytes - head.length - tail.length - 1;
  literal('a');
  const codes = [];
  for (let length = 2; length <= run; run -= length++) {
    codes[length] = size;
    code(size);
  }
  if (run === 1) literal('a');
  else if (run > 1) code(codes[run]);
  for (const ch of tail) literal(ch);
  put(2, width);

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  let packed = '';
  for (let i = 0; i < bits.length; i += 6) packed += alphabet[[0, 1, 2, 3, 4, 5].reduce((n, j) => n * 2 + (bits[i + j] ?? 0), 0)];
  return packed;
}
