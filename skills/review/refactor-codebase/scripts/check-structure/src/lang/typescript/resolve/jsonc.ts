// JSON with comments, as a tsconfig is written: `//`, `/* */` and `#`
// comments and trailing commas are blanked out in place, so a JSON parser
// reads what is left. Strings are double-quoted, with `\` escapes.

const QUOTE = 0x22;
const SLASH = 0x2f;
const HASH = 0x23;
const COMMA = 0x2c;
const STAR = 0x2a;
const BACKSLASH = 0x5c;
const NEWLINE = 0x0a;
const SPACE = 0x20;
const CLOSE_BRACE = 0x7d;
const CLOSE_BRACKET = 0x5d;

type State = 'top' | 'inString' | 'stringEscape' | 'inComment' | 'inBlockComment' | 'maybeCommentEnd' | 'inLineComment';

/** `u8::is_ascii_whitespace`. */
export function isAsciiWhitespace(b: number): boolean {
  return b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d;
}

/** Blanks the comments and trailing commas of `buf` in place. Stops at a `/`
 * that is followed by neither `/` nor `*`, and returns `false` there. */
export function stripComments(buf: Uint8Array): boolean {
  const len = buf.length;
  let i = 0;
  let s: State = 'top';
  // A comma followed only by whitespace and comments so far. It is blanked out
  // if the next significant byte is `}` or `]`.
  let pendingComma: number | undefined;
  while (i < len) {
    switch (s) {
      case 'top': {
        if (pendingComma !== undefined) {
          while (i < len && isAsciiWhitespace(buf[i]!)) i += 1;
          if (i === len) break;
          const b = buf[i];
          if (b === CLOSE_BRACE || b === CLOSE_BRACKET) {
            buf[pendingComma] = SPACE;
            pendingComma = undefined;
          } else if (b === SLASH || b === HASH) {
            // A comment may sit between the comma and the closing bracket.
          } else if (b === COMMA) {
            // A comma right after a pending comma is not tracked itself, so
            // `[1,,]` is left unchanged.
            pendingComma = undefined;
            i += 1;
            continue;
          } else {
            pendingComma = undefined;
          }
        }
        while (i < len && !isTopSpecial(buf[i]!)) i += 1;
        if (i === len) break;
        const b = buf[i];
        if (b === QUOTE) {
          s = 'inString';
        } else if (b === SLASH) {
          buf[i] = SPACE;
          s = 'inComment';
        } else if (b === HASH) {
          buf[i] = SPACE;
          s = 'inLineComment';
        } else {
          pendingComma = i;
        }
        i += 1;
        break;
      }
      case 'inString': {
        let at = i;
        while (at < len && buf[at] !== QUOTE && buf[at] !== BACKSLASH) at += 1;
        if (at === len) {
          i = len;
        } else {
          s = buf[at] === QUOTE ? 'top' : 'stringEscape';
          i = at + 1;
        }
        break;
      }
      case 'stringEscape':
        s = 'inString';
        i += 1;
        break;
      case 'inComment': {
        const b = buf[i];
        if (b === STAR) s = 'inBlockComment';
        else if (b === SLASH) s = 'inLineComment';
        else return false;
        buf[i] = SPACE;
        i += 1;
        break;
      }
      case 'inBlockComment': {
        const end = buf.indexOf(STAR, i);
        if (end < 0) {
          buf.fill(SPACE, i);
          i = len;
        } else {
          buf.fill(SPACE, i, end + 1);
          i = end + 1;
          s = 'maybeCommentEnd';
        }
        break;
      }
      case 'maybeCommentEnd': {
        const b = buf[i];
        s = b === SLASH ? 'top' : b === STAR ? 'maybeCommentEnd' : 'inBlockComment';
        buf[i] = SPACE;
        i += 1;
        break;
      }
      case 'inLineComment': {
        const end = buf.indexOf(NEWLINE, i);
        if (end < 0) {
          buf.fill(SPACE, i);
          i = len;
        } else {
          // The newline itself is kept and handled in `top`.
          buf.fill(SPACE, i, end);
          i = end;
          s = 'top';
        }
        break;
      }
    }
  }
  return true;
}

function isTopSpecial(b: number): boolean {
  return b === QUOTE || b === SLASH || b === HASH || b === COMMA;
}
