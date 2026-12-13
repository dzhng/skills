import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  asciiLower,
  charCount,
  decodeLossy,
  firstChar,
  isAlphanumeric,
  isUppercase,
  lastChar,
  padChars,
  rustLines,
  rustTrim,
  splitWhitespace,
  utf8Len,
} from './text.ts';

// Expected values were printed by rustc 1.99.
test('lines split as str::lines does', () => {
  assert.deepEqual(rustLines(''), []);
  assert.deepEqual(rustLines('a\n'), ['a']);
  assert.deepEqual(rustLines('a\r\n\nb'), ['a', '', 'b']);
  assert.deepEqual(rustLines('a\rb'), ['a\rb']);
  assert.deepEqual(rustLines('a\r'), ['a\r']);
  assert.deepEqual(rustLines('\n'), ['']);
  assert.deepEqual(rustLines('a\n\r'), ['a', '\r']);
});

test('trim keeps a BOM and strips Unicode white space', () => {
  assert.equal(rustTrim('\u{FEFF} a \u{3000}'), '\u{FEFF} a');
  assert.equal(rustTrim('\u0085a\u0085'), 'a');
});

test('invalid UTF-8 decodes to replacement characters', () => {
  assert.equal(decodeLossy(new Uint8Array([0xff, 0x61, 0xe2, 0x82])), '\u{FFFD}a\u{FFFD}');
  assert.equal(decodeLossy(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), '\u{FEFF}a');
});

test('ASCII case and byte and char lengths', () => {
  assert.equal(asciiLower('ÄbC'), 'Äbc');
  assert.equal(utf8Len('é😀'), 6);
  assert.equal(charCount('é😀'), 2);
  assert.equal(padChars('é', 6), 'é     ');
});

test('characters are classed by Unicode, as char methods class them', () => {
  assert.ok(isUppercase('Ä') && !isUppercase('a') && !isUppercase('_'));
  assert.ok(isAlphanumeric('é') && isAlphanumeric('٣') && !isAlphanumeric('_'));
  assert.equal(lastChar('a😀'), '😀');
  assert.equal(firstChar('😀a'), '😀');
  assert.deepEqual(splitWhitespace(' start_paused =　true '), ['start_paused', '=', 'true']);
});
