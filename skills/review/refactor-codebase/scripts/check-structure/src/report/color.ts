// Whether output is colored, and rustc's colors: bold red errors, bold blue
// gutter, bold green success.

/** Like cargo: `CARGO_TERM_COLOR=always|never` decides, then `NO_COLOR`, then
 * whether stdout is a terminal. */
export function colorEnabled(env: Readonly<Record<string, string | undefined>>, isTTY: boolean): boolean {
  switch (env.CARGO_TERM_COLOR) {
    case 'always':
      return true;
    case 'never':
      return false;
    default:
      return (env.NO_COLOR === undefined || env.NO_COLOR === '') && isTTY;
  }
}

export class Paint {
  private readonly color: boolean;

  constructor(color: boolean) {
    this.color = color;
  }

  error(text: string): string {
    return this.sgr('1;31', text);
  }

  gutter(text: string): string {
    return this.sgr('1;34', text);
  }

  ok(text: string): string {
    return this.sgr('1;32', text);
  }

  bold(text: string): string {
    return this.sgr('1', text);
  }

  private sgr(code: string, text: string): string {
    return this.color ? `\x1b[${code}m${text}\x1b[0m` : text;
  }
}
