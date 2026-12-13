# Third-party notices

## deslop-please

`scripts/check-structure/` is a TypeScript port of
[deslop-please](https://github.com/deterministic-machines/deslop-please) at
commit `18337978d886e819c96e540740fe81cf1ec11c1f`. Ported paths, upstream →
here (under `scripts/check-structure/`):

- `src/treesitter/mod.rs` (`STACK`, `line_count`) → `src/parse/host.ts`, `src/util/text.ts`
- `tests/fixtures/` and `tests/variants/` for the Rust and TypeScript fixtures,
  copied unchanged except that `mixed` leaves out its Go and Python parts →
  `test/fixtures/upstream/`
- `tests/end_to_end.rs` (`workspace()` and the scenario cases) →
  `test/parity/materialize.ts`, `test/parity/corpus.ts`
- the output of deslop-please on those cases → `test/parity/golden/`
- `src/ir/mod.rs`, `src/ir/types.rs` → `src/ir/model.ts`
- `src/ir/json.rs` → `src/ir/jsonl.ts`
- `src/ir/validate.rs` → `src/ir/validate.ts`
- `src/ir/print.rs` → `src/ir/print.ts`
- `src/ir/tests.rs` → `src/ir/model.test.ts`
- `src/tree.rs` → `src/model/tree.ts`
- `src/language.rs` (Rust and TypeScript only) → `src/model/language.ts`
- `src/configuration.rs` → `src/workspace/configuration.ts`
- `src/analysis/` (the Rust and TypeScript tables only, without the
  Go-only `fresh.rs`) → `src/analysis/`, with `mod.rs` split into
  `program.ts` and `analyze.ts`, and `lang/mod.rs` → `lang/lang.ts`
- `src/analysis/tests.rs` (`Sample`) → `test/support/sample.ts`, and its
  tests → `src/analysis/analyze.test.ts`
- `src/analysis/lang/tests/` (Rust and TypeScript) →
  `test/support/lang-uses.ts`, `src/analysis/lang/{rust,typescript}.test.ts`
- `src/graph/mod.rs`, `src/graph/components.rs` → `src/graph/graph.ts`,
  `src/graph/components.ts`
- `src/lint/mod.rs` (the diagnostic, ties, names) → `src/lint/diagnostic.ts`,
  `src/lint/circles/circle.ts`, `src/lint/naming.ts`
- `src/lint/mod.rs` (`check`, `resolve_node`) → `src/lint/check.ts`
- `src/lint/{cycles,tangles}.rs` → `src/lint/circles/{cycles,tangles}.ts`
- `src/lint/{leaks,shallow,layout,clocks}.rs` →
  `src/lint/{leaks,shallow,layout,clocks}.ts`
- `src/format/mod.rs` → `src/report/text.ts`, `src/report/json.ts`,
  `src/report/color.ts`
- `src/format/picture.rs` → `src/report/picture.ts`
- `src/allow.rs` → `src/cli/allow.ts`
- `src/main.rs` (the arguments, the run and the exit code, without SARIF and
  `--from-ir`) → `src/cli/args.ts`, `src/cli/run.ts`, `src/cli/main.ts`
- `tests/ir_round_trip.rs` (its contract) → `src/lint/check.test.ts`
- `src/treesitter/mod.rs` (`workspace_root`, its Cargo and JavaScript
  manifests, and `load`) → `src/workspace/root.ts`, `src/workspace/load.ts`
- `src/treesitter/lang/mod.rs` (`WorkspaceLayout`, `DiscoveredFile`,
  `ResolvedImport`, `LanguageFrontend`, `relative_path` and the glob helpers) →
  `src/workspace/layout.ts`, `src/util/path.ts`, `src/workspace/glob.ts`
- `src/treesitter/mod.rs` (`ir`, reading and lowering each file) →
  `src/workspace/load.ts`
- `src/treesitter/mod.rs` (`ir`, with discovery, lowering and binding) →
  `src/cli/source.ts`
- `src/treesitter/bind/` (Rust and TypeScript only, without `bind_jvm`) →
  `src/bind/`: `mod.rs` → `bind.ts` and `binder.ts`, `scope.rs` →
  `scope.ts`, `env.rs` → `env.ts`, `types.rs` → `types.ts`, `emit.rs` →
  `emit.ts`, `tests.rs` → `bind.test.ts`
- `src/analysis/tests.rs` (`workspace`, on the port's own frontend) →
  `test/support/source-ir.ts`
- `src/treesitter/lowered.rs` → `src/lower/lowered.ts`
- `src/treesitter/lang/rust/cfg.rs` → `src/lang/rust/cfg.ts`
- `src/treesitter/lang/rust/discovery.rs` → `src/lang/rust/discovery.ts`
- `src/treesitter/lang/rust/mod.rs` (`RustFrontend` and its tests) →
  `src/lang/rust/frontend.ts`, `src/lang/rust/frontend.test.ts`
- `src/treesitter/lang/rust/imports.rs` → `src/lang/rust/imports.ts`
- `src/treesitter/lang/rust/lower/` (`mod.rs`, `expr.rs`, `locals.rs`,
  `types.rs`, `tests.rs`) → `src/lang/rust/lower/` (`lower.ts`, `syntax.ts`,
  `expr.ts`, `locals.ts`, `types.ts`, `lower.test.ts`), with the node helpers
  both lowerings share in `src/parse/node.ts`
- `src/treesitter/lang/typescript/mod.rs` (`TypeScriptFrontend`, the source
  extensions, the resolver's options, and its test) →
  `src/lang/typescript/frontend.ts`, `src/lang/typescript/source.ts`,
  `src/lang/typescript/resolve/resolve.ts`, `src/lang/typescript/frontend.test.ts`
- `src/treesitter/lang/typescript/discovery.rs` → `src/lang/typescript/discovery.ts`,
  `src/lang/typescript/discovery.test.ts`, and its `pnpm-workspace.yaml`
  reader → `src/workspace/pnpm.ts`
- `src/treesitter/lang/typescript/imports.rs` → `src/lang/typescript/imports.ts`,
  `src/lang/typescript/imports.test.ts`
- `src/treesitter/lang/typescript/lower/` (`mod.rs`, `expr.rs`, `imports.rs`,
  `scope.rs`, `types.rs`, `tests.rs`) → `src/lang/typescript/lower/`
  (`lower.ts`, `syntax.ts`, `statement.ts`, `expr.ts`, `imports.ts`,
  `scope.ts`, `types.ts`, `lower.test.ts`)
- `tests/end_to_end.rs` (`an_expression_nested_thousands_deep_is_read_to_its_end`,
  in TypeScript) → `test/support/deep-typescript.ts`

```
MIT License

Copyright (c) 2026 Deterministic Machines, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Vendored packages

`scripts/check-structure/vendor/` holds web-tree-sitter (MIT), tree-sitter-rust
(MIT), tree-sitter-typescript (MIT), smol-toml (BSD-3-Clause) and ignore (MIT),
each with its license.

`src/workspace/walk.ts` and `src/workspace/gitignore.ts` follow the walk and
the ignore-file precedence of the Rust crate
[`ignore`](https://github.com/BurntSushi/ripgrep/tree/master/crates/ignore)
0.4.35 (MIT or Unlicense), `WalkBuilder` with its standard filters, and
`gitignore.ts` ports its `trim_trailing_unescaped_spaces`.
`vendor/SOURCES.md` lists every file, its source and its sha256.

## Ported resolution crates

`scripts/check-structure/src/lang/typescript/resolve/` ports the part of these
Rust crates that the TypeScript frontend's resolver options use, at the versions deslop-please's
`Cargo.lock` pins:

- [`oxc_resolver`](https://github.com/oxc-project/oxc-resolver) 11.24.3 (MIT,
  by Boshen and the oxc-project contributors): `src/lib.rs`,
  `src/tsconfig.rs`, `src/tsconfig_resolver.rs`, `src/specifier.rs`,
  `src/path.rs`, `src/package_json/mod.rs` and the parts of `src/cache/` that
  decide results → `resolve.ts`, `configs.ts`, `tsconfig.ts`, `paths.ts`,
  `package-json.ts`, `error.ts`.
- [`fast-glob`](https://github.com/oxc-project/fast-glob) 1.1.2 (MIT, by
  shulaoda and the fast-glob contributors, forked from Devon Govett's
  `glob-match`, MIT, Copyright (c) 2023 Devon Govett): `src/lib.rs` → `glob.ts`.
- [`json-strip-comments`](https://github.com/oxc-project/json-strip-comments)
  3.1.3 (Apache-2.0): `src/lib.rs` (`strip_buf`) → `jsonc.ts`, translated to
  TypeScript; the license is at <https://www.apache.org/licenses/LICENSE-2.0>
  and its full text is below.

The MIT text above applies to `oxc_resolver` and `fast-glob`, each under its
own authors' copyright.

<details>
<summary>Apache License 2.0 (json-strip-comments)</summary>

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

</details>
