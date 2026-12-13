// A directory walk that leaves out what a git user leaves out, as the `ignore`
// crate's `WalkBuilder` with its standard filters does: hidden entries,
// `.ignore` files, and inside a git repository `.gitignore` files,
// `.git/info/exclude` and the global excludes file; each from the walk's
// directories and from the directories above it. Entries come in path order,
// each directory before what it holds, and symlinks are not followed.

import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { exists } from '../util/io.ts';
import { ancestors, comparePaths, fileName, joinPath, parentOf, stripPrefix } from '../util/path.ts';
import { rustLines } from '../util/text.ts';
import { Gitignore, type Match } from './gitignore.ts';

export type WalkEntry = {
  path: string;
  /** 0 for the walk's root. */
  depth: number;
  /** The entry's own type: a symlink is neither. */
  isDir: boolean;
  isFile: boolean;
};

export type WalkOptions = {
  /** Directories deeper than this are not entered. */
  maxDepth?: number;
  /** Leaves out an entry, and what is below it, when it says no. */
  filterEntry?: (entry: WalkEntry) => boolean;
  /** Where the global excludes file is found: `HOME`, `XDG_CONFIG_HOME`,
   * `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`. */
  env?: NodeJS.ProcessEnv;
  /** What the global excludes file's patterns are relative to. */
  cwd?: string;
};

/** The ignore files of one directory. */
type Level = {
  dir: string;
  ignore: Gitignore;
  gitIgnore: Gitignore;
  gitExclude: Gitignore;
  /** The directory is a repository's root. */
  hasGit: boolean;
  /** One of the directories above the walk's root. */
  absoluteParent: boolean;
};

function level(dir: string, absoluteParent: boolean): Level {
  const gitPath = joinPath(dir, '.git');
  let gitType: ReturnType<typeof statSync> | undefined;
  try {
    gitType = statSync(gitPath);
  } catch {
    gitType = undefined;
  }
  const hasGit = gitType !== undefined || exists(joinPath(dir, '.jj'));
  const gitDir = resolveGitCommonDir(dir, gitType?.isFile() ?? false);
  return {
    dir,
    ignore: Gitignore.fromFiles(dir, dir, ['.ignore']),
    gitIgnore: Gitignore.fromFiles(dir, dir, ['.gitignore']),
    gitExclude: gitDir === undefined ? Gitignore.empty() : Gitignore.fromFiles(dir, gitDir, ['info/exclude']),
    hasGit,
    absoluteParent,
  };
}

/** The directory a repository keeps its `info/exclude` in: `.git`, or for a
 * worktree whose `.git` is a file, the common directory it points to. */
function resolveGitCommonDir(dir: string, gitIsFile: boolean): string | undefined {
  const gitDir = joinPath(dir, '.git');
  if (!gitIsFile) return gitDir;
  const firstLine = (path: string) => {
    try {
      return rustLines(readFileSync(path, 'utf8'))[0];
    } catch {
      return undefined;
    }
  };
  const dotGit = firstLine(gitDir);
  if (dotGit === undefined || !dotGit.startsWith('gitdir: ')) return undefined;
  const realGitDir = dotGit.slice('gitdir: '.length);
  const commonDir = firstLine(joinPath(realGitDir, 'commondir'));
  if (commonDir === undefined) return undefined;
  return commonDir.startsWith('.') ? joinPath(realGitDir, commonDir) : commonDir;
}

/** Every entry below `root`, and `root` itself, that the standard filters
 * keep. */
export function walk(root: string, options: WalkOptions = {}): WalkEntry[] {
  const env = options.env ?? process.env;
  const global = globalGitignore(env, options.cwd ?? process.cwd());
  let absoluteBase: string | undefined;
  const parents: Level[] = [];
  try {
    absoluteBase = realpathSync(root);
    for (const parent of ancestors(absoluteBase).slice(1).reverse()) parents.push(level(parent, true));
  } catch {
    absoluteBase = undefined;
  }
  const out: WalkEntry[] = [];
  const rootStat = lstatSync(root);
  const rootEntry = { path: root, depth: 0, isDir: rootStat.isDirectory(), isFile: rootStat.isFile() };
  out.push(rootEntry);
  if (!rootEntry.isDir) return out;

  const matched = (chain: Level[], path: string, isDir: boolean): Match => {
    let ignoreMatch: Match = 'none';
    let gi: Match = 'none';
    let exclude: Match = 'none';
    const anyGit = chain.some((at) => at.hasGit);
    let sawGit = false;
    const own = chain.filter((at) => !at.absoluteParent).reverse();
    const above = chain.filter((at) => at.absoluteParent).reverse();
    const test = (levels: Level[], candidate: string) => {
      for (const at of levels) {
        if (ignoreMatch === 'none') ignoreMatch = at.ignore.matched(candidate, isDir);
        if (anyGit && !sawGit && gi === 'none') gi = at.gitIgnore.matched(candidate, isDir);
        if (anyGit && !sawGit && exclude === 'none') exclude = at.gitExclude.matched(candidate, isDir);
        sawGit ||= at.hasGit;
      }
    };
    test(own, path);
    if (absoluteBase !== undefined && above.length > 0) {
      const relative = stripPrefix(path, root) ?? path;
      test(above, joinPath(absoluteBase, relative.replace(/^\/+/, '')));
    }
    const globalMatch: Match = anyGit ? global.matched(path, isDir) : 'none';
    for (const found of [ignoreMatch, gi, exclude, globalMatch]) if (found !== 'none') return found;
    return 'none';
  };

  const visit = (dir: string, depth: number, chain: Level[]): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch (error) {
      throw new Error(`cannot walk \`${dir}\`: ${(error as Error).message}`);
    }
    const paths = names.map((name) => joinPath(dir, name)).sort(comparePaths);
    for (const path of paths) {
      let stat;
      try {
        stat = lstatSync(path);
      } catch {
        continue;
      }
      const entry: WalkEntry = { path, depth: depth + 1, isDir: stat.isDirectory(), isFile: stat.isFile() };
      const found = matched(chain, path, entry.isDir);
      const hidden = found === 'none' && (fileName(path)?.startsWith('.') ?? false);
      if (found === 'ignore' || hidden) continue;
      if (options.filterEntry !== undefined && !options.filterEntry(entry)) continue;
      out.push(entry);
      if (entry.isDir && (options.maxDepth === undefined || entry.depth < options.maxDepth)) {
        visit(path, entry.depth, [...chain, level(path, false)]);
      }
    }
  };
  if (options.maxDepth === undefined || options.maxDepth > 0) visit(root, 0, [...parents, level(root, false)]);
  return out;
}

/** The global excludes file git reads: `core.excludesFile` from the global
 * configuration, else `$XDG_CONFIG_HOME/git/ignore`. Its patterns are relative
 * to `cwd`. */
function globalGitignore(env: NodeJS.ProcessEnv, cwd: string): Gitignore {
  const home = env.HOME;
  const read = (path: string | undefined) => {
    if (path === undefined || path === '') return undefined;
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return undefined;
    }
  };
  const xdg = env.XDG_CONFIG_HOME !== undefined && env.XDG_CONFIG_HOME !== '' ? env.XDG_CONFIG_HOME : home === undefined ? undefined : joinPath(home, '.config');
  const configs = [
    read(env.GIT_CONFIG_GLOBAL),
    read(home === undefined ? undefined : joinPath(home, '.gitconfig')),
    read(xdg === undefined ? undefined : joinPath(xdg, 'git/config')),
    read(env.GIT_CONFIG_SYSTEM !== undefined && env.GIT_CONFIG_SYSTEM !== '' ? env.GIT_CONFIG_SYSTEM : '/etc/gitconfig'),
  ];
  let path: string | undefined;
  for (const config of configs) {
    path = config === undefined ? undefined : excludesFile(config, home);
    if (path !== undefined) break;
  }
  path ??= xdg === undefined ? undefined : joinPath(xdg, 'git/ignore');
  if (path === undefined || !(statSync(path, { throwIfNoEntry: false })?.isFile() ?? false)) return Gitignore.empty();
  return Gitignore.fromFiles(cwd, parentOf(path) ?? '', [fileName(path) ?? '']);
}

/** `core.excludesFile` in a git configuration's text, a leading `~` expanded. */
function excludesFile(config: string, home: string | undefined): string | undefined {
  const found = /^\s*excludesfile\s*=\s*"?\s*(\S+?)\s*"?\s*$/im.exec(config);
  const value = found?.[1];
  if (value === undefined) return undefined;
  if (!value.startsWith('~')) return value;
  const rest = value.slice(1);
  if (rest !== '' && !rest.startsWith('/')) return value;
  return home === undefined ? value : `${home}${rest}`;
}
