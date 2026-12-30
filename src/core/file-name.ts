// A name is shown to the model on one line between quotes, so it can neither leave them nor end the line.
// Cut by code point: half a surrogate pair makes the request unreadable to a provider.
export const cleanFileName = (name: string): string => Array.from(name.replace(/[\p{Cc}\p{Cf}\u2028\u2029"<>]+/gu, ' ').trim()).slice(0, 100).join('');
