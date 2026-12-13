// The diagnostics as JSON, for agents and scripts.

import type { Diagnostic } from '../lint/diagnostic.ts';

export function renderJson(diagnostics: readonly Diagnostic[], fixedAllowed: number, allowPath?: string): string {
  const out: Record<string, unknown> = {
    ok: diagnostics.length === 0,
    count: diagnostics.length,
    fixed_allowed: fixedAllowed,
    diagnostics: diagnostics.map(diagnosticJson),
  };
  if (allowPath !== undefined) out.allow_path = allowPath;
  return `${JSON.stringify(out, null, 2)}\n`;
}

function diagnosticJson(diagnostic: Diagnostic): Record<string, unknown> {
  return {
    lint: diagnostic.lint,
    key: diagnostic.key,
    message: diagnostic.message,
    notes: diagnostic.notes,
    file: diagnostic.location?.file ?? null,
    line: diagnostic.location?.line ?? null,
  };
}
