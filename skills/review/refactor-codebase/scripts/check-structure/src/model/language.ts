// The languages check-structure reads.

import { asciiLower } from '../util/text.ts';

/** The source language a file is written in: the frontend that reads it and the
 * rules the analysis reads its IR by. */
export type Language = 'rust' | 'typescript';

/** The language `name` writes: its name, or the alias a flag or a file
 * extension uses. */
export function parseLanguage(name: string): Language | undefined {
  switch (asciiLower(name)) {
    case 'rust':
    case 'rs':
      return 'rust';
    case 'typescript':
    case 'ts':
    case 'javascript':
    case 'js':
      return 'typescript';
    default:
      return undefined;
  }
}

/** What a module's path puts between its levels: `my_crate::kinds`,
 * `app/src/queue`. */
export function separator(language: Language): string {
  switch (language) {
    case 'rust':
      return '::';
    case 'typescript':
      return '/';
  }
}
