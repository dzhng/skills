// Rust's orderings, which upstream's output depends on. `String`, `BTreeMap`
// and `BTreeSet` order strings by their UTF-8 bytes, which is code point order;
// JavaScript's `<` and `sort()` compare UTF-16 units, which disagree for code
// points above U+FFFF. Every ordered collection and every sort of strings goes
// through here.

export type Compare<T> = (a: T, b: T) => number;

/** Moves surrogates (U+D800–U+DFFF) above the rest of the BMP, so comparing
 * UTF-16 units gives code point order. */
function unit(c: number): number {
  if (c >= 0xd800 && c <= 0xdfff) return c + 0x2000;
  if (c >= 0xe000) return c - 0x800;
  return c;
}

/** Orders strings as Rust's `str` does: by UTF-8 bytes. */
export function compareBytes(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== y) return unit(x) - unit(y);
  }
  return a.length - b.length;
}

export function compareNumbers(a: number, b: number): number {
  return a - b;
}

export function compareBooleans(a: boolean, b: boolean): number {
  return Number(a) - Number(b);
}

/** Orders `Option<T>` as Rust does: `None` first. */
export function compareOption<T>(compare: Compare<T>): Compare<T | undefined> {
  return (a, b) => {
    if (a === undefined) return b === undefined ? 0 : -1;
    if (b === undefined) return 1;
    return compare(a, b);
  };
}

/** Orders tuples field by field, as a derived `Ord` does. */
export function compareTuple<T extends readonly unknown[]>(
  ...compares: { [K in keyof T]: Compare<T[K]> }
): Compare<T> {
  return (a, b) => {
    for (let i = 0; i < compares.length; i++) {
      const order = (compares[i] as Compare<unknown>)(a[i], b[i]);
      if (order !== 0) return order;
    }
    return 0;
  };
}

/** Orders sequences as Rust's `Vec` and slices do: element by element, then by
 * length. */
export function compareSequence<T>(compare: Compare<T>): Compare<readonly T[]> {
  return (a, b) => {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const order = compare(a[i]!, b[i]!);
      if (order !== 0) return order;
    }
    return a.length - b.length;
  };
}

/** A `BTreeMap`: keys are equal when `compare` says so, and iteration is in key
 * order. */
export class SortedMap<K, V> {
  private readonly keyList: K[] = [];
  private readonly valueList: V[] = [];
  private readonly compare: Compare<K>;

  constructor(compare: Compare<K>) {
    this.compare = compare;
  }

  get size(): number {
    return this.keyList.length;
  }

  /** The index of `key`, or `-(insertion point) - 1`. */
  private find(key: K): number {
    let low = 0;
    let high = this.keyList.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const order = this.compare(this.keyList[middle]!, key);
      if (order === 0) return middle;
      if (order < 0) low = middle + 1;
      else high = middle;
    }
    return -low - 1;
  }

  has(key: K): boolean {
    return this.find(key) >= 0;
  }

  get(key: K): V | undefined {
    const index = this.find(key);
    return index >= 0 ? this.valueList[index] : undefined;
  }

  set(key: K, value: V): this {
    const index = this.find(key);
    if (index >= 0) {
      this.valueList[index] = value;
    } else {
      this.keyList.splice(-index - 1, 0, key);
      this.valueList.splice(-index - 1, 0, value);
    }
    return this;
  }

  /** The value at `key`, inserting `make()` first if there is none: Rust's
   * `entry(key).or_insert_with(make)`. */
  getOrInsert(key: K, make: () => V): V {
    const index = this.find(key);
    if (index >= 0) return this.valueList[index]!;
    const value = make();
    this.keyList.splice(-index - 1, 0, key);
    this.valueList.splice(-index - 1, 0, value);
    return value;
  }

  delete(key: K): boolean {
    const index = this.find(key);
    if (index < 0) return false;
    this.keyList.splice(index, 1);
    this.valueList.splice(index, 1);
    return true;
  }

  keys(): K[] {
    return [...this.keyList];
  }

  values(): V[] {
    return [...this.valueList];
  }

  entries(): [K, V][] {
    return this.keyList.map((key, index) => [key, this.valueList[index]!]);
  }

  [Symbol.iterator](): IterableIterator<[K, V]> {
    return this.entries()[Symbol.iterator]();
  }
}

/** A `BTreeSet`: members are equal when `compare` says so, and iteration is in
 * order. */
export class SortedSet<K> {
  private readonly map: SortedMap<K, true>;

  constructor(compare: Compare<K>) {
    this.map = new SortedMap(compare);
  }

  get size(): number {
    return this.map.size;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  /** Adds `key`, and says whether it was new, as Rust's `insert` does. */
  add(key: K): boolean {
    if (this.map.has(key)) return false;
    this.map.set(key, true);
    return true;
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  values(): K[] {
    return this.map.keys();
  }

  [Symbol.iterator](): IterableIterator<K> {
    return this.map.keys()[Symbol.iterator]();
  }
}
