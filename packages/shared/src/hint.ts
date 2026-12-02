/**
 * The half-time hint for a type-the-answer question: the first letter of each word, a gap for every other letter
 * or digit, and spaces and punctuation kept, so "New Delhi" becomes "N _ _   D _ _ _ _". The server sends it only once
 * half the time has gone, so phones still get nothing about the answer up front.
 */
export interface TextHint {
  /** What is shown, e.g. "N _ _   D _ _ _ _". */
  pattern: string;
  /** What a screen reader says, e.g. "2 words, 8 letters, starts with N". */
  spoken: string;
}

const isChar = (c: string) => /[\p{L}\p{N}]/u.test(c);

export function makeHint(answer: string): TextHint | null {
  const a = answer.trim().replace(/\s+/g, ' ');
  if (!a) return null;
  const chars = [...a];
  const count = chars.filter(isChar).length;
  if (!count) return null;
  const words = a.split(' ').filter((w) => [...w].some(isChar));
  const kind = /^[\p{N}\s.,-]+$/u.test(a) ? (count === 1 ? 'digit' : 'digits') : count === 1 ? 'letter' : 'letters';
  const first = chars.find(isChar)!;
  // Very short answers: telling the first letter would give the whole thing away.
  if (count <= 2) {
    return { pattern: chars.map((c) => (isChar(c) ? '_' : c)).join(' '), spoken: `${count} ${kind}` };
  }
  const shown = chars.map((c, i) => {
    if (c === ' ') return ' ';
    if (!isChar(c)) return c;
    const startsWord = i === 0 || !isChar(chars[i - 1]!);
    return startsWord ? c.toUpperCase() : '_';
  });
  const pattern = shown.join(' ').replace(/ {3}/g, '   ');
  const spoken = `${words.length > 1 ? `${words.length} words, ` : ''}${count} ${kind}, starts with ${first.toUpperCase()}`;
  return { pattern, spoken };
}
