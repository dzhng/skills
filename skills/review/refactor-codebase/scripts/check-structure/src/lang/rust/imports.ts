// What a Rust `use` names: a module of the workspace's tree, and the item in
// it, if the path ends at one.

import type { NodeId } from '../../model/tree.ts';
import type { Import } from '../../lower/lowered.ts';
import type { DiscoveredFile, ResolvedImport, WorkspaceLayout } from '../../workspace/layout.ts';

/** What `import`, written in `fromModule` of `fromFile`, names. */
export function bindImport(
  layout: WorkspaceLayout,
  fromFile: DiscoveredFile,
  fromModule: NodeId,
  import_: Import,
): ResolvedImport | undefined {
  const segments = import_.path;
  if (segments.length === 0) return undefined;
  const module = (found: NodeId, itemName: string | undefined): ResolvedImport => ({
    module: found,
    itemName,
    isDefault: false,
    isGlob: false,
  });
  switch (import_.kind.kind) {
    case 'glob': {
      const found = resolvePath(layout, fromFile, fromModule, segments);
      return found === undefined ? undefined : { module: found, itemName: undefined, isDefault: false, isGlob: true };
    }
    // `use a::b as c` may name a module; `use a::b::C` names an item.
    case 'named':
    case 'namespace': {
      const whole = resolvePath(layout, fromFile, fromModule, segments);
      if (whole !== undefined) return module(whole, undefined);
      const found = resolvePath(layout, fromFile, fromModule, segments.slice(0, -1));
      const item = segments.at(-1);
      return found === undefined || item === undefined ? undefined : module(found, item);
    }
    // No Rust `use` writes these.
    case 'default':
    case 'sideEffect':
      return undefined;
  }
}

/** `crate::a::b`, `super::a`, `self::a`, a sibling package, or a child module,
 * as a node of the workspace's tree. */
export function resolvePath(
  layout: WorkspaceLayout,
  fromFile: DiscoveredFile,
  fromModule: NodeId,
  segments: readonly string[],
): NodeId | undefined {
  const tree = layout.tree;
  const parent = (node: NodeId): NodeId | undefined => {
    const above = tree.parent(node);
    return above !== undefined && tree.node(above).kind !== 'workspace' ? above : undefined;
  };
  const [first, ...rest] = segments;
  if (first === undefined) return undefined;
  let current: NodeId | undefined;
  switch (first) {
    case 'crate':
      current = fromFile.packageId;
      break;
    case 'self':
      current = fromModule;
      break;
    case 'super':
      current = parent(fromModule);
      break;
    default:
      current =
        layout.packageNames.get(first) ??
        tree.findChildByName(fromModule, first) ??
        tree.findChildByName(fromFile.moduleId, first) ??
        tree.findChildByName(fromFile.packageId, first);
  }
  if (current === undefined) return undefined;
  for (const segment of rest) {
    switch (segment) {
      case 'self':
        break;
      case 'crate':
        current = fromFile.packageId;
        break;
      case 'super':
        current = parent(current);
        if (current === undefined) return undefined;
        break;
      default:
        current = tree.findChildByName(current, segment);
        if (current === undefined) return undefined;
    }
  }
  return current;
}
