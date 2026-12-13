// Which Rust configuration of the workspace is checked: a target and the
// features, chosen by the flags `cargo check` takes. One configuration is
// checked per run — the host's target with default features unless the flags
// say otherwise — and code behind a `cfg` that configuration leaves off is
// skipped. Custom `--cfg` flags in `CARGO_ENCODED_RUSTFLAGS` / `RUSTFLAGS` are
// also honored.

import { compareBytes, SortedSet } from '../util/order.ts';
import { isWhiteSpace } from '../util/text.ts';

/** `std::env::consts::OS` for the host Node runs on. */
export function hostOs(): string {
  switch (process.platform) {
    case 'darwin':
      return 'macos';
    case 'win32':
      return 'windows';
    default:
      return process.platform;
  }
}

/** `std::env::consts::ARCH` for the host Node runs on. An architecture Rust
 * does not name otherwise keeps Node's name. */
export function hostArch(): string {
  switch (process.arch as string) {
    case 'x64':
      return 'x86_64';
    case 'arm64':
      return 'aarch64';
    case 'ia32':
      return 'x86';
    case 'ppc':
      return 'powerpc';
    case 'ppc64':
      return 'powerpc64';
    case 'loong64':
      return 'loongarch64';
    case 'mipsel':
      return 'mips';
    default:
      return process.arch;
  }
}

/** `--target`, `--features`, `--all-features` and `--no-default-features`, as
 * `cargo check --workspace` reads them: a feature is turned on in every member
 * that has it, and `member/feature` in that member only. */
export class Configuration {
  private triple: string | undefined;
  private readonly features = new SortedSet<string>(compareBytes);
  private all = false;
  private noDefault = false;

  /** `--target <triple>`: one target per run. Returns an error message, if
   * any. */
  target(triple: string): string | undefined {
    if (triple === '') return "'--target' needs a target triple";
    if (this.triple !== undefined && this.triple !== triple) {
      return `'--target ${this.triple}' and '--target ${triple}': only one target per run is supported, so run once for each`;
    }
    this.triple = triple;
    return undefined;
  }

  /** `--features <features>`: separated by commas or spaces, as cargo takes
   * them. */
  addFeatures(list: string): void {
    let name = '';
    for (const c of list) {
      if (c === ',' || isWhiteSpace(c)) {
        if (name !== '') this.features.add(name);
        name = '';
      } else {
        name += c;
      }
    }
    if (name !== '') this.features.add(name);
  }

  allFeatures(): void {
    this.all = true;
  }

  noDefaultFeatures(): void {
    this.noDefault = true;
  }

  /** The host's target with default features: what no flag changes. */
  isDefault(): boolean {
    return this.triple === undefined && this.features.size === 0 && !this.all && !this.noDefault;
  }

  /** The target triple `--target` names, if any. */
  targetTriple(): string | undefined {
    return this.triple;
  }

  /** The target OS `--target` names, or the host's when it names none. */
  targetOs(): string {
    const triple = this.triple;
    if (triple !== undefined) {
      if (triple.includes('windows')) return 'windows';
      if (triple.includes('darwin') || triple.includes('macos')) return 'macos';
      if (triple.includes('linux')) return 'linux';
      if (triple.includes('freebsd')) return 'freebsd';
      if (triple.includes('wasm')) return 'unknown';
    }
    return hostOs();
  }

  /** The target family `--target` names, or the host's: `unix`, `windows`, or
   * `wasm`. */
  targetFamily(): string {
    switch (this.targetOs()) {
      case 'windows':
        return 'windows';
      case 'unknown':
        return 'wasm';
      default:
        return 'unix';
    }
  }

  /** The features `--features` names, on top of the default ones. */
  featureNames(): string[] {
    return this.features.values();
  }

  /** Whether `--all-features` asks for every feature of every member. */
  allFeaturesSelected(): boolean {
    return this.all;
  }

  /** Whether `--no-default-features` leaves the `default` feature off. */
  noDefaultFeaturesSelected(): boolean {
    return this.noDefault;
  }

  /** `--target x86_64-pc-windows-msvc --features a,b`: the flags that choose
   * it. */
  toString(): string {
    const flags: string[] = [];
    if (this.triple !== undefined) flags.push('--target', this.triple);
    if (this.features.size > 0) flags.push('--features', this.features.values().join(','));
    if (this.all) flags.push('--all-features');
    if (this.noDefault) flags.push('--no-default-features');
    return flags.join(' ');
  }
}
