#!/usr/bin/env node
const [major, minor] = process.versions.node.split('.').map(Number);
if (!process.features.typescript || major < 22 || (major === 22 && minor < 18)) {
  process.stderr.write(
    `check-structure: needs Node 22.18 or newer, which runs TypeScript as is; this is Node ${process.versions.node}\n`,
  );
  process.exit(2);
}
const { runInWorker } = await import('./src/parse/host.ts');
try {
  process.exitCode = await runInWorker(new URL('./src/cli/main.ts', import.meta.url), process.argv.slice(2));
} catch (error) {
  process.stderr.write(`check-structure: ${error instanceof Error ? (error.stack ?? error.message) : error}\n`);
  process.exitCode = 2;
}
