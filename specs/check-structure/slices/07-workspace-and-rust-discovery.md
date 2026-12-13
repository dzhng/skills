# 07: Workspace scaffolding and Rust discovery

**Contract:** for a Cargo workspace, under every configuration, the port's
layout matches upstream's: root, members, `exclude`, bins, tests, benches,
`#[path]`, inline-file includes, and cfg gates under target, features and
`RUSTFLAGS`/`CARGO_ENCODED_RUSTFLAGS`.

## Seam

- `src/workspace/layout.ts`:
  - `WorkspaceLayout`, `DiscoveredFile`, `ResolvedImport`;
  - the `Frontend` interface (`detect`, `discover`, `lowerFile`, `bindImport`),
    shaped like `LanguageFrontend` at `treesitter/lang/mod.rs:88`.
- `src/workspace/root.ts`: `findWorkspaceRoot`. It ports `treesitter/mod.rs:131`
  for the Cargo and JS manifests only; foreign roots are the README's
  permitted difference 4.
- `src/workspace/walk.ts`: walks the tree as the `ignore` crate's
  `standard_filters` do, sorted by path:
  - hidden entries are skipped;
  - `.gitignore` applies only inside a git repo (`require_git`);
  - `.ignore`, parent directories' ignore files, `.git/info/exclude` and the
    global excludes file also apply.
- `src/workspace/gitignore.ts`: a pure matcher. Port it, or vendor the npm
  `ignore` package (MIT).
- `src/workspace/{glob,pnpm}.ts`: ports of upstream's glob helpers and its
  line-oriented pnpm parser.
- `src/workspace/toml.ts`: wraps a vendored pure-JS TOML parser, either
  `smol-toml` (BSD-3) or `@iarna/toml` (ISC). Add it to `SOURCES.md` and the
  notices file.
- `src/workspace/configuration.ts`: ports `configuration.rs`, plus
  `hostTarget()` built from `process.platform` and `process.arch`.
- `src/lang/rust/cfg.ts`: `evalCfg`, `ofAttrs`, `pathOf`, `rustflagsCfgs(env)`.
  These are pure, with `env` injected.
- `src/lang/rust/discovery.ts`: `discoverRust(root, cfg, layout, io, parsers)`.
  It uses tree-sitter for `mod` declarations, as `discovery.rs:481` does.
- A temporary layout-only IR emitter, enough to compute `projectLayout`.
  - It is the one short-lived seam in this plan.
  - Slice 09 deletes it, once `bind` emits the real IR.

## Probe

- `node dev/walk.ts <dir>`
- In `<dir>`: `node check-structure.mjs --lang rust [--target …] [-F …] --write-ir <out.ir>`

## Gate

- Port `configuration.rs` (4), `rust/cfg.rs` (11) and `rust/discovery.rs`
  (15).
- Gitignore matcher table tests: negation, anchoring, a trailing `/`, `**`,
  and nested files.
- A walker test against a git repo built in a temp dir.
- **L2** on every Rust fixture and variant.
- **L2** on `gated` under each configuration, recorded as goldens with the
  same arguments:
  - `--target x86_64-pc-windows-msvc`
  - `--target aarch64-apple-darwin`
  - `-F export`
  - `--all-features`
  - `--no-default-features`
  - `-F export --no-default-features`
  - `RUSTFLAGS='--cfg rustflags_console'`
- **L2 live** on upstream's own repo.

## Delegated

- Vendor or port the gitignore matcher, and which TOML library to use.
- What `hostTarget()` does on platforms upstream's `consts::OS` doesn't name.
  Follow upstream where it has a mapping.
