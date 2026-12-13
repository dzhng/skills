// Rust's text semantics, where JavaScript's built-ins differ from them.

/** `str::lines`: splits at `\n` and `\r\n`. A bare `\r` stays in the line, and a
 * final line ending adds no empty line. */
export function rustLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  for (let i = 0; i < lines.length; i++) {
    const endedByNewline = i < lines.length - 1 || text.endsWith('\n');
    if (endedByNewline && lines[i]!.endsWith('\r')) lines[i] = lines[i]!.slice(0, -1);
  }
  return lines;
}

/** `str::lines().count()`. */
export function lineCount(text: string): number {
  return rustLines(text).length;
}

// Unicode White_Space, which Rust's `trim` strips. JavaScript's `trim` also
// strips U+FEFF and keeps U+0085.
const WHITE_SPACE = '\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const TRIM = new RegExp(`^[${WHITE_SPACE}]+|[${WHITE_SPACE}]+$`, 'g');
const TRIM_START = new RegExp(`^[${WHITE_SPACE}]+`);
const TRIM_END = new RegExp(`[${WHITE_SPACE}]+$`);

const IS_WHITE_SPACE = new RegExp(`^[${WHITE_SPACE}]$`);

/** `char::is_whitespace`. */
export function isWhiteSpace(c: string): boolean {
  return IS_WHITE_SPACE.test(c);
}

const WHITE_SPACE_RUN = new RegExp(`[${WHITE_SPACE}]+`);

/** `str::split_whitespace`. */
export function splitWhitespace(text: string): string[] {
  return text.split(WHITE_SPACE_RUN).filter((part) => part !== '');
}

export function rustTrim(text: string): string {
  return text.replace(TRIM, '');
}

export function rustTrimStart(text: string): string {
  return text.replace(TRIM_START, '');
}

export function rustTrimEnd(text: string): string {
  return text.replace(TRIM_END, '');
}

/** `to_ascii_lowercase`: only A–Z change. */
export function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

/** `to_ascii_uppercase`: only a–z change. */
export function asciiUpper(text: string): string {
  return text.replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 32));
}

const LOSSY = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });

/** `String::from_utf8_lossy`: invalid sequences become U+FFFD, and a BOM is
 * kept. */
export function decodeLossy(bytes: Uint8Array): string {
  return LOSSY.decode(bytes);
}

/** `str::chars().count()`: the number of code points. */
export function charCount(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

/** `str::len()`: the number of UTF-8 bytes. */
export function utf8Len(text: string): number {
  let bytes = 0;
  for (const c of text) {
    const point = c.codePointAt(0)!;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** `format!("{text:<width$}")`: pads with spaces to `width` code points. */
export function padChars(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - charCount(text)));
}

const UPPERCASE = /^\p{Uppercase}$/u;
const ALPHABETIC = /^\p{Alphabetic}$/u;
const ALPHANUMERIC = /^[\p{Alphabetic}\p{N}]$/u;

/** `char::is_uppercase`, of one code point. */
export function isUppercase(c: string): boolean {
  return UPPERCASE.test(c);
}

/** `char::is_alphabetic`, of one code point. */
export function isAlphabetic(c: string): boolean {
  return ALPHABETIC.test(c);
}

/** `char::is_alphanumeric`, of one code point. */
export function isAlphanumeric(c: string): boolean {
  return ALPHANUMERIC.test(c);
}

/** The first code point of `text`, if it has one. */
export function firstChar(text: string): string | undefined {
  const point = text.codePointAt(0);
  return point === undefined ? undefined : String.fromCodePoint(point);
}

/** The last code point of `text`, if it has one. */
export function lastChar(text: string): string | undefined {
  if (text === '') return undefined;
  const chars = Array.from(text.slice(-2));
  return chars[chars.length - 1];
}

/** `str::split_whitespace`. */
export function splitWhitespace(text: string): string[] {
  const words: string[] = [];
  let word = '';
  for (const c of text) {
    if (isWhiteSpace(c)) {
      if (word !== '') words.push(word);
      word = '';
    } else word += c;
  }
  if (word !== '') words.push(word);
  return words;
}

/** `char::is_ascii_alphabetic`. */
export function isAsciiAlphabetic(c: string): boolean {
  return /^[A-Za-z]$/.test(c);
}
