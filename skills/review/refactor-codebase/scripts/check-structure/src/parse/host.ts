import { Worker } from 'node:worker_threads';

/** The stack every run gets. Syntax trees nest as deep as the source does, and
 * every walk over them recurses, so the default thread stack is not enough. */
const STACK_MB = 64;

/** Runs `main(argv)` from the module at `entry` on a thread with a large stack,
 * and resolves to the exit code it returns. */
export function runInWorker(entry: URL, argv: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./thread.ts', import.meta.url), {
      workerData: { entry: entry.href, argv },
      resourceLimits: { stackSizeMb: STACK_MB },
      stdout: false,
      stderr: false,
    });
    let code = 2;
    worker.on('message', (message: { code: number }) => {
      code = message.code;
    });
    worker.on('error', reject);
    worker.on('exit', () => resolve(code));
  });
}
