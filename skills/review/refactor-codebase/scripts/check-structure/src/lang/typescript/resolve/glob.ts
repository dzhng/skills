// The glob a tsconfig's `include` and `exclude` are matched with: `?`, `*`,
// `**`, `[a-z]`, `{a,b}`, `\` escapes and a leading `!`, matched over UTF-8
// bytes. An invalid pattern matches nothing.

const MAX_BRACE_NESTING = 10;
const MAX_BRACE_GROUPS = 10;

const encoder = new TextEncoder();

const SLASH = 0x2f;
const BACKSLASH = 0x5c;
const STAR = 0x2a;
const QUESTION = 0x3f;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const COMMA = 0x2c;
const BANG = 0x21;
const CARET = 0x5e;
const DASH = 0x2d;

/** `std::path::is_separator` on Unix. */
function isSeparator(c: number): boolean {
  return c === SLASH;
}

type Wildcard = { globIndex: number; pathIndex: number; braceDepth: number };

/** The open brace's index and the branch chosen for it. */
type BraceStack = [number, number][];

type Invalid = { pattern: boolean };

/** Whether `glob` matches `path`. */
export function globMatch(glob: string, path: string): boolean {
  const [matched, invalid] = globMatchInternal(encoder.encode(glob), encoder.encode(path));
  return matched && !invalid;
}

/** Whether `glob` is a valid pattern. */
function validate(glob: Uint8Array): boolean {
  let index = 0;
  while (index < glob.length && glob[index] === BANG) index += 1;
  const openBraces: number[] = [];
  let braceGroups = 0;
  while (index < glob.length) {
    switch (glob[index]) {
      case BACKSLASH:
        if (index + 1 >= glob.length) return false;
        index += 2;
        break;
      case OPEN_BRACKET: {
        const next = skipClass(glob, index);
        if (next === undefined) return false;
        index = next;
        break;
      }
      case OPEN_BRACE:
        if (openBraces.length >= MAX_BRACE_NESTING) return false;
        openBraces.push(index);
        braceGroups += 1;
        if (braceGroups > MAX_BRACE_GROUPS) return false;
        index += 1;
        break;
      // A `}` without a matching `{` is an ordinary character.
      case CLOSE_BRACE:
        openBraces.pop();
        index += 1;
        break;
      default:
        index += 1;
    }
  }
  return openBraces.length === 0;
}

function globMatchInternal(glob: Uint8Array, path: Uint8Array): [boolean, boolean] {
  const state = new State();
  const [negated, matchStart] = state.skipNegations(glob);
  const braceStack: BraceStack = [];
  const invalid: Invalid = { pattern: false };
  const matched = state.globMatchFrom(glob, path, matchStart, braceStack, invalid);
  if (negated && !matched && !invalid.pattern && !validate(glob)) return [false, true];
  return [negated !== matched, invalid.pattern];
}

/** The index just past the `]` closing the class opened at `index`, or
 * `undefined` if the class is unclosed. */
function skipClass(glob: Uint8Array, start: number): number | undefined {
  let index = start + 1;
  if (glob[index] === CARET || glob[index] === BANG) index += 1;
  let first = true;
  for (;;) {
    const c = glob[index];
    if (c === undefined) return undefined;
    if (c === CLOSE_BRACKET && !first) return index + 1;
    if (c === BACKSLASH) index += 1;
    first = false;
    index += 1;
  }
}

/** The byte `glob[state.globIndex]` stands for, a `\` escape read; `undefined`
 * for a trailing `\`, which makes the pattern invalid. */
function unescape(c: number, glob: Uint8Array, state: State, invalid: Invalid): number | undefined {
  if (c !== BACKSLASH) return c;
  state.globIndex += 1;
  if (state.globIndex >= glob.length) {
    invalid.pattern = true;
    return undefined;
  }
  const escaped = glob[state.globIndex]!;
  switch (escaped) {
    case 0x61: // a
      return 0x61;
    case 0x62: // b
      return 0x08;
    case 0x6e: // n
      return 0x0a;
    case 0x72: // r
      return 0x0d;
    case 0x74: // t
      return 0x09;
    default:
      return escaped;
  }
}

class State {
  pathIndex = 0;
  globIndex = 0;
  braceDepth = 0;
  wildcard: Wildcard = { globIndex: 0, pathIndex: 0, braceDepth: 0 };
  globstar: Wildcard = { globIndex: 0, pathIndex: 0, braceDepth: 0 };

  clone(): State {
    const copy = new State();
    copy.pathIndex = this.pathIndex;
    copy.globIndex = this.globIndex;
    copy.braceDepth = this.braceDepth;
    copy.wildcard = { ...this.wildcard };
    copy.globstar = { ...this.globstar };
    return copy;
  }

  backtrack(): void {
    this.globIndex = this.wildcard.globIndex;
    this.pathIndex = this.wildcard.pathIndex;
    this.braceDepth = this.wildcard.braceDepth;
  }

  /** Steps past the pattern's leading `!`s: whether they negate it, and where
   * the rest of it starts. */
  skipNegations(glob: Uint8Array): [boolean, number] {
    let negated = false;
    while (this.globIndex < glob.length && glob[this.globIndex] === BANG) {
      negated = !negated;
      this.globIndex += 1;
    }
    return [negated, this.globIndex];
  }

  skipGlobstars(glob: Uint8Array): void {
    let globIndex = this.globIndex + 2;
    while (globIndex + 4 <= glob.length && isSlashStarStarSlash(glob, globIndex)) globIndex += 3;
    if (glob.length - globIndex === 3 && glob[globIndex] === SLASH && glob[globIndex + 1] === STAR && glob[globIndex + 2] === STAR) {
      globIndex += 3;
    }
    this.globIndex = globIndex - 2;
  }

  skipToSeparator(path: Uint8Array, isEndInvalid: boolean): void {
    if (this.pathIndex === path.length) {
      this.wildcard.pathIndex += 1;
      return;
    }
    let pathIndex = this.pathIndex;
    while (pathIndex < path.length && !isSeparator(path[pathIndex]!)) pathIndex += 1;
    if (isEndInvalid || pathIndex !== path.length) pathIndex += 1;
    this.wildcard.pathIndex = pathIndex;
    this.globstar = { ...this.wildcard };
  }

  skipBranch(glob: Uint8Array): void {
    const endBraceDepth = this.braceDepth - 1;
    while (this.globIndex < glob.length) {
      switch (glob[this.globIndex]) {
        case OPEN_BRACE:
          this.braceDepth += 1;
          break;
        case CLOSE_BRACE:
          this.braceDepth -= 1;
          if (this.braceDepth === endBraceDepth) {
            this.globIndex += 1;
            return;
          }
          break;
        case OPEN_BRACKET:
          // An unclosed class swallows the rest of the glob.
          this.globIndex = skipClass(glob, this.globIndex) ?? glob.length;
          continue;
        case BACKSLASH:
          this.globIndex += 1;
          break;
      }
      this.globIndex += 1;
    }
  }

  skipBranchEnds(glob: Uint8Array): void {
    while (this.braceDepth > 0 && (glob[this.globIndex] === COMMA || glob[this.globIndex] === CLOSE_BRACE)) {
      this.skipBranch(glob);
    }
  }

  matchBraceBranch(
    glob: Uint8Array,
    path: Uint8Array,
    openBraceIndex: number,
    branchIndex: number,
    braceStack: BraceStack,
    invalid: Invalid,
  ): boolean {
    if (braceStack.length >= MAX_BRACE_GROUPS) {
      invalid.pattern = true;
      return false;
    }
    braceStack.push([openBraceIndex, branchIndex]);
    const branch = this.clone();
    branch.globIndex = branchIndex;
    branch.braceDepth = this.braceDepth + 1;
    const matched = branch.globMatchFrom(glob, path, branchIndex, braceStack, invalid);
    braceStack.pop();
    return matched;
  }

  matchBrace(glob: Uint8Array, path: Uint8Array, braceStack: BraceStack, invalid: Invalid): boolean {
    let braceDepth = 0;
    let hasClosingBrace = false;
    let matched = false;
    const openBraceIndex = this.globIndex;
    let branchIndex = 0;
    while (this.globIndex < glob.length) {
      const c = glob[this.globIndex];
      if (c === OPEN_BRACE) {
        braceDepth += 1;
        if (braceDepth === 1) branchIndex = this.globIndex + 1;
      } else if (c === CLOSE_BRACE) {
        braceDepth -= 1;
        if (braceDepth === 0) {
          hasClosingBrace = true;
          if (this.matchBraceBranch(glob, path, openBraceIndex, branchIndex, braceStack, invalid)) matched = true;
          break;
        }
      } else if (c === COMMA && braceDepth === 1) {
        if (this.matchBraceBranch(glob, path, openBraceIndex, branchIndex, braceStack, invalid)) matched = true;
        branchIndex = this.globIndex + 1;
      } else if (c === OPEN_BRACKET) {
        // An unclosed class swallows the rest of the glob, leaving the brace
        // unclosed as well.
        this.globIndex = skipClass(glob, this.globIndex) ?? glob.length;
        continue;
      } else if (c === BACKSLASH) {
        this.globIndex += 1;
      }
      this.globIndex += 1;
    }
    if (!hasClosingBrace) {
      invalid.pattern = true;
      return false;
    }
    return matched;
  }

  globMatchFrom(glob: Uint8Array, path: Uint8Array, matchStart: number, braceStack: BraceStack, invalid: Invalid): boolean {
    while (this.globIndex < glob.length || this.pathIndex < path.length) {
      if (this.globIndex < glob.length) {
        const c = glob[this.globIndex]!;
        if (c === STAR) {
          const isGlobstar = this.globIndex + 1 < glob.length && glob[this.globIndex + 1] === STAR;
          if (isGlobstar) this.skipGlobstars(glob);
          this.wildcard = { globIndex: this.globIndex, pathIndex: this.pathIndex + 1, braceDepth: this.braceDepth };
          let inGlobstar = false;
          if (isGlobstar) {
            this.globIndex += 2;
            // A selected brace branch ends at `,` or `}`, but brace expansion
            // makes the suffix after the group logically adjacent to this
            // branch. Resolve those boundaries before deciding whether `**`
            // occupies a complete path segment.
            const afterGlobstar = this.clone();
            afterGlobstar.skipBranchEnds(glob);
            const isEndInvalid = afterGlobstar.globIndex < glob.length;
            if (
              (Math.max(0, this.globIndex - matchStart) < 3 || glob[this.globIndex - 3] === SLASH) &&
              (afterGlobstar.globIndex >= glob.length || glob[afterGlobstar.globIndex] === SLASH)
            ) {
              this.globIndex = afterGlobstar.globIndex;
              this.braceDepth = afterGlobstar.braceDepth;
              if (isEndInvalid) this.globIndex += 1;
              this.skipToSeparator(path, isEndInvalid);
              inGlobstar = true;
            }
          } else {
            this.globIndex += 1;
          }
          if (!inGlobstar && this.pathIndex < path.length && isSeparator(path[this.pathIndex]!)) {
            this.wildcard = { ...this.globstar };
          }
          continue;
        }
        if (c === QUESTION && this.pathIndex < path.length && !isSeparator(path[this.pathIndex]!)) {
          this.globIndex += 1;
          this.pathIndex += 1;
          continue;
        }
        if (c === OPEN_BRACKET && this.pathIndex < path.length) {
          this.globIndex += 1;
          let negated = false;
          if (this.globIndex < glob.length && (glob[this.globIndex] === CARET || glob[this.globIndex] === BANG)) {
            negated = true;
            this.globIndex += 1;
          }
          let first = true;
          let isMatch = false;
          const p = path[this.pathIndex]!;
          while (this.globIndex < glob.length && (first || glob[this.globIndex] !== CLOSE_BRACKET)) {
            const low = unescape(glob[this.globIndex]!, glob, this, invalid);
            if (low === undefined) return false;
            this.globIndex += 1;
            let high = low;
            if (this.globIndex + 1 < glob.length && glob[this.globIndex] === DASH && glob[this.globIndex + 1] !== CLOSE_BRACKET) {
              this.globIndex += 1;
              const escaped = unescape(glob[this.globIndex]!, glob, this, invalid);
              if (escaped === undefined) return false;
              this.globIndex += 1;
              high = escaped;
            }
            if (low <= p && p <= high) isMatch = true;
            first = false;
          }
          if (this.globIndex >= glob.length) {
            invalid.pattern = true;
            return false;
          }
          this.globIndex += 1;
          if (isMatch !== negated && !isSeparator(p)) {
            this.pathIndex += 1;
            continue;
          }
        } else if (c === OPEN_BRACE) {
          const chosen = braceStack.find(([openBraceIndex]) => openBraceIndex === this.globIndex);
          if (chosen !== undefined) {
            this.globIndex = chosen[1];
            this.braceDepth += 1;
            continue;
          }
          return this.matchBrace(glob, path, braceStack, invalid);
        } else if ((c === COMMA || c === CLOSE_BRACE) && this.braceDepth > 0) {
          this.skipBranch(glob);
          continue;
        } else if (this.pathIndex < path.length) {
          const unescaped = unescape(c, glob, this, invalid);
          if (unescaped === undefined) return false;
          const isMatch = unescaped === SLASH ? isSeparator(path[this.pathIndex]!) : path[this.pathIndex] === unescaped;
          if (isMatch) {
            this.globIndex += 1;
            this.pathIndex += 1;
            if (unescaped === SLASH) this.wildcard = { ...this.globstar };
            continue;
          }
        }
      }
      if (this.wildcard.pathIndex > 0 && this.wildcard.pathIndex <= path.length) {
        this.backtrack();
        continue;
      }
      return false;
    }
    return true;
  }
}

function isSlashStarStarSlash(glob: Uint8Array, at: number): boolean {
  return glob[at] === SLASH && glob[at + 1] === STAR && glob[at + 2] === STAR && glob[at + 3] === SLASH;
}
