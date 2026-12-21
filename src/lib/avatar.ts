/** Number of avatar hues defined in tokens.css (--avatar-0 .. --avatar-7). */
export const AVATAR_COLOR_COUNT = 8;

const INITIAL =
  /\p{Extended_Pictographic}(?:️|[\u{1F3FB}-\u{1F3FF}])?(?:‍\p{Extended_Pictographic}(?:️|[\u{1F3FB}-\u{1F3FF}])?)*|[\p{L}\p{N}]\p{M}*/u;

/** First visible character (letter, digit or emoji cluster) uppercased; "?" when none. */
export function initialOf(title: string): string {
  const match = INITIAL.exec(title);
  return match ? match[0].toLocaleUpperCase() : "?";
}

/** Deterministic palette index (FNV-1a hash of the title). */
export function colorOf(title: string): number {
  let hash = 0x811c9dc5;
  for (const ch of title.trim().toLocaleLowerCase()) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % AVATAR_COLOR_COUNT;
}
