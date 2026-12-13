// Why a specifier did not resolve. Every failure makes the import name
// nothing; the kind is kept where the algorithm itself branches on it.

export type ResolveErrorKind =
  | 'notFound'
  | 'specifier'
  | 'json'
  | 'io'
  | 'recursion'
  | 'extensionAlias'
  | 'tsconfigNotFound'
  /** A tsconfig that could not be read or parsed; `ioSource` when reading it
   * failed. */
  | 'tsconfigLoadFailed'
  | 'tsconfigCircularExtend'
  | 'tsconfigSelfReference'
  | 'invalidPackageConfig'
  | 'invalidPackageConfigDirectory'
  | 'invalidPackageTarget'
  | 'invalidModuleSpecifier'
  | 'packagePathNotExported'
  | 'packageImportNotDefined';

export class ResolveError extends Error {
  readonly kind: ResolveErrorKind;
  /** For `tsconfigLoadFailed`: the read failed, rather than the parse. */
  readonly ioSource: boolean;

  constructor(kind: ResolveErrorKind, detail: string, ioSource = false) {
    super(`${kind}: ${detail}`);
    this.kind = kind;
    this.ioSource = ioSource;
  }
}

/** A case the resolver does not implement. It is never swallowed where a
 * `ResolveError` is, so the whole resolution names nothing rather than a
 * guess. */
export class Unsupported extends Error {}
