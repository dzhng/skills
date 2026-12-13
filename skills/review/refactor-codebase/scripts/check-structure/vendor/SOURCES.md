# Vendored files

Each file is copied unchanged from the source named here. The tests check every
sha256 below, and that every vendored file but our own (below) has a row.

| File | Source | sha256 |
|---|---|---|
| `web-tree-sitter/tree-sitter.js` | npm `web-tree-sitter@0.25.10` | `d4fc466df6358055253bc4cdaab23cdf84fe00741fa5a4ff56506c06c533da42` |
| `web-tree-sitter/tree-sitter.wasm` | built from `tree-sitter/tree-sitter` v0.25.10 with `utf8-input.patch` (see below) | `eeb431aac050caf26f59e086a147dadf12381e62f585cc96a62c0e5fa9fca613` |
| `web-tree-sitter/web-tree-sitter.d.ts` | npm `web-tree-sitter@0.25.10` | `6b399f896607ce2567b6fb2fe5e0b9fb703b900add968c818c4018caa338af16` |
| `web-tree-sitter/package.json` | npm `web-tree-sitter@0.25.10` | `6636903505f3a3739fa8f11d6de7264cf3cc0ae6e0c2e2aec0f079656899cc06` |
| `web-tree-sitter/LICENSE` | npm `web-tree-sitter@0.25.10` | `5f9cf9fb6acb1972b35ae29119ce563bb60ec097656bc4b69b9bac2d04c7a147` |
| `grammars/tree-sitter-rust.wasm` | GitHub release `tree-sitter/tree-sitter-rust` v0.24.2 | `24c89bd9252255e4aebbcbd7d2d308bd92c86dd95a130fdc80efa49577b8d738` |
| `grammars/tree-sitter-typescript.wasm` | npm `tree-sitter-typescript@0.23.2` | `778025db5a8be0e70f8ccc3671e486dfeddd048c25d9e8a70c26de2e1bf6f97d` |
| `grammars/tree-sitter-tsx.wasm` | npm `tree-sitter-typescript@0.23.2` | `79e5da75ea62855a0cd67177685f0164eac87d5f630b3cbe1e0a099751ad30f8` |
| `grammars/LICENSE-tree-sitter-rust` | `LICENSE` at the `tree-sitter/tree-sitter-rust` v0.24.2 tag | `31d5b6f4243d5c7c6e1c4ebbbb9f6407bd1457a08bcc4f706521710341acba36` |
| `grammars/LICENSE-tree-sitter-typescript` | npm `tree-sitter-typescript@0.23.2` | `49bf33cf78ef5897e4e161ce1517df7de1ae5042a65b6bcfd44401e0fc606559` |
| `ignore/LICENSE-MIT` | npm `ignore@7.0.5` | `9c94db23dc4b1e9aaee5d195668b916afc71efed54af226b66cf0ccc4389c1c0` |
| `ignore/index.d.ts` | npm `ignore@7.0.5` | `8b61608c154f87e13c88b21b5208a3acb906ddcee5e3001f3b27ef13703b61e8` |
| `ignore/index.js` | npm `ignore@7.0.5` | `56e047fefe8e36a8a1529b31e2992314006372bd271703d9d62ba4b5d5777340` |
| `ignore/package.json` | npm `ignore@7.0.5` | `9aea50de5a5f199b29b8f6d5e3c46ffac58958dd4d4f525bfde14214ad39417f` |
| `smol-toml/LICENSE` | npm `smol-toml@1.9.1` | `fa5659948374d4f555594f47f6da073b40dc503e921aeeece30df4362b3051a5` |
| `smol-toml/dist/date.d.ts` | npm `smol-toml@1.9.1` | `c7ad3531c131f2b5b246b2d208b75c5403475ad155b7661fa2d673104b806791` |
| `smol-toml/dist/date.js` | npm `smol-toml@1.9.1` | `ef924a2a42c7f16761e7098c3ed8e04195ecbcb02d5c369db0aee76f251a409c` |
| `smol-toml/dist/error.d.ts` | npm `smol-toml@1.9.1` | `02e33cdc5ca75f517f44b31070640be0fe6d0169dd91c266d02a1e2a71e064ac` |
| `smol-toml/dist/error.js` | npm `smol-toml@1.9.1` | `76f8e47f5fc57273748242d59570656d7c921a80bceb2291ca5a4d7a723e9f29` |
| `smol-toml/dist/extract.js` | npm `smol-toml@1.9.1` | `3e6f1e5764a091acf2df6a3f257d0467c37a2b9dbfecab1573f17a6489349c90` |
| `smol-toml/dist/index.d.ts` | npm `smol-toml@1.9.1` | `b4556819c2ed0cd4016d05a6bfd7d4773c0b5ffb39c8ed547796ce4a1093d9b8` |
| `smol-toml/dist/index.js` | npm `smol-toml@1.9.1` | `dc8e0afc74477e514f5cb8492b587560c1d7d68cec03a994cc8bc4af99c8da2a` |
| `smol-toml/dist/parse.d.ts` | npm `smol-toml@1.9.1` | `2b230dc984b6e51b545bfe222f9965cc2ff434164ed9428bec415c5e508a9854` |
| `smol-toml/dist/parse.js` | npm `smol-toml@1.9.1` | `195e33ea068bf6f3acb5b3342792ac4aa954bba7e751519ba869c00da395ecdb` |
| `smol-toml/dist/primitive.js` | npm `smol-toml@1.9.1` | `be47fe90bf9a410af0b9204b6b34617f4b38e57f08198b10cb024a0272eb5936` |
| `smol-toml/dist/stringify.d.ts` | npm `smol-toml@1.9.1` | `628a6a55714fcf4a4eb0e59866ab1e5cc67c1b9e0cfc8524ccc8d6b5ee24ad7c` |
| `smol-toml/dist/stringify.js` | npm `smol-toml@1.9.1` | `c717d95456426dc8a0b07c9d03a4e434d5dea8254fca24e5fd93a22de3bcd44c` |
| `smol-toml/dist/struct.js` | npm `smol-toml@1.9.1` | `736742cfa645bbd08bc5396c5f7ddbea5c3b7ac5d61fe86031846f5769131deb` |
| `smol-toml/dist/util.d.ts` | npm `smol-toml@1.9.1` | `e6b1d3eecb240dc71d0dc28d1beee69cefd6ee014507c822909be0a7117517e0` |
| `smol-toml/dist/util.js` | npm `smol-toml@1.9.1` | `6327e40efd957128da15867c3a32293950a925570b457b1b78c735452cebc08e` |
| `smol-toml/package.json` | npm `smol-toml@1.9.1` | `d7ad6488e35b31d46bac6412d2d35225db4d693f02a415d872714ceb7e3d7138` |

Licenses: `web-tree-sitter/LICENSE`, `grammars/LICENSE-tree-sitter-rust` (from
the v0.24.2 tag), `grammars/LICENSE-tree-sitter-typescript`,
`ignore/LICENSE-MIT` and `smol-toml/LICENSE`.

## Why these versions

The grammars match the crates the original Rust tool is built with
(`tree-sitter-rust 0.24.2`, `tree-sitter-typescript 0.23.2`). Checked on
2026-12-13: `src/grammar.json` at the `tree-sitter-rust` v0.24.2 tag, and
`typescript/src/grammar.json` and `tsx/src/grammar.json` in the npm package, are
byte-identical to those in the crates. npm's newest `tree-sitter-rust` is 0.24.0,
whose grammar differs (`unsafe extern`, `&raw const`), so the Rust WASM comes
from the GitHub release. The runtime matches the crate `tree-sitter 0.25.10`.

`web-tree-sitter/tree-sitter.d.ts` and `web-tree-sitter/utf8-input.patch` are ours. The `.d.ts` is a one-line re-export, so that
TypeScript finds the runtime's declarations (which declare the module
`web-tree-sitter`) beside `tree-sitter.js`.

`smol-toml` reads `Cargo.toml` (BSD-3-Clause; its `dist/` is copied whole, with
its declarations, minus the CommonJS build). `ignore` matches `.gitignore`
patterns (MIT). 7.0.5 rather than the newest 7.0.x: the later releases rewrote
the rule matcher that `src/workspace/gitignore.ts` calls.

## The runtime reads UTF-8

npm's `web-tree-sitter` hands source to the parser as UTF-16, so every
character counts as two bytes or more. Tree-sitter weighs error recovery by bytes
skipped (`ERROR_COST_PER_SKIPPED_CHAR` in `lib/src/error_costs.h`), so on text
that doesn't parse cleanly it recovers differently from the native runtime the
original tool uses. Rust macro arguments, which are parsed on their own, are
one example. A native parse through `parse_utf16_le` gives the same trees as the WASM one,
which confirms the cause.

`utf8-input.patch` changes only `lib/binding_web/lib/tree-sitter.c`:

- positions pass through unchanged instead of being halved or doubled;
- the parse input is declared UTF-8;
- the input callback's UTF-16 units, one per source byte, are narrowed back to
  bytes.

`src/parse/grammars.ts` feeds the parser one UTF-16 unit per UTF-8 byte and
decodes node text back. The WASM's imports and exports are the same as npm's,
so the vendored `tree-sitter.js` glue is unchanged.

To rebuild, run inside a checkout of `tree-sitter/tree-sitter` at `v0.25.10`
(needs Docker):

```
git apply <this dir>/web-tree-sitter/utf8-input.patch
cargo xtask build-wasm --docker
cp lib/binding_web/lib/tree-sitter.wasm <this dir>/web-tree-sitter/
```

Builds are not bit-for-bit reproducible, so update the sha256 above after a
rebuild.
