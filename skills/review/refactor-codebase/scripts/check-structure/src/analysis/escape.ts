// Which fields code outside their type may reach without the analysis seeing
// it, so that `field-leak` does not count them as kept:
//
// 1. a field the language lets outsiders name (Rust `pub`),
// 2. a field whose name an access names that no producer placed, written where
//    the field can be seen from, and
// 3. a field a wrapper hands out, whose wrapper's name such an access names.
//
// An access no producer placed is a `field` node with no symbol of the
// workspace: why a producer never drops a node it cannot resolve.

import type { Language } from '../model/language.ts';
import type { Code, Unresolved } from './code.ts';
import type { ItemId, Program } from './program.ts';

export function mark(program: Program, code: Code): void {
  const unresolved = code.unresolved(program);
  const byName = new Map<string, Unresolved[]>();
  for (const site of unresolved) {
    let sites = byName.get(site.member);
    if (sites === undefined) byName.set(site.member, (sites = []));
    sites.push(site);
  }
  const wrappersOf = fieldWrappers(program);
  for (let field = 0; field < program.items.length; field++) {
    const item = program.items[field]!;
    if (item.kind !== 'field' || item.holdsNothing) continue;
    const ownerType = item.parent;
    if (ownerType === undefined || program.items[ownerType]!.kind !== 'type') continue;
    const language = program.tree.node(item.owner).language;
    const def = code.index.def(field);
    const escapes =
      (language === 'rust' && def.exported) ||
      (byName
        .get(bare(item.name))
        ?.some((site) => !site.isCall && site.holderType !== ownerType && seenFrom(program, field, site, language)) ??
        false) ||
      (wrappersOf
        .get(field)
        ?.some((name) => byName.get(name)?.some((site) => site.holderType !== ownerType) ?? false) ??
        false);
    item.mayEscape = escapes;
  }
}

/** Whether code at `site` can see `field`: inside its module in Rust, anywhere
 * in TypeScript. */
function seenFrom(program: Program, field: ItemId, site: Unresolved, language: Language | undefined): boolean {
  const owner = program.items[field]!.owner;
  switch (language) {
    case 'rust':
      return program.tree.isWithin(site.from, owner);
    case 'typescript':
    case undefined:
      return true;
  }
}

/** `items` for `RunQueue::items`. */
function bare(name: string): string {
  const parts = name.split('::');
  return parts[parts.length - 1]!;
}

/** The bare names of the wrappers that hand each field out, forwarders that
 * relay to an accessor or another forwarder too. */
function fieldWrappers(program: Program): Map<ItemId, string[]> {
  const found = new Map<ItemId, string[]>();
  const add = (field: ItemId, name: string) => {
    let names = found.get(field);
    if (names === undefined) found.set(field, (names = []));
    names.push(name);
  };
  for (const wrapper of program.wrappers.keys()) {
    const name = bare(program.items[wrapper]!.name);
    if (name === '') continue;
    let at = wrapper;
    for (let i = 0; i < 256; i++) {
      const wrapped = program.wrappers.get(at);
      if (wrapped === undefined) break;
      if (wrapped.kind === 'forwarder') {
        for (const field of wrapped.fields) add(field, name);
        at = wrapped.target;
      } else {
        for (const field of [...wrapped.lent, ...wrapped.copied]) add(field, name);
        break;
      }
    }
  }
  return found;
}
