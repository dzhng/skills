import { parentPort, workerData } from 'node:worker_threads';

const { entry, argv } = workerData as { entry: string; argv: string[] };
const module = (await import(entry)) as { main: (argv: string[]) => Promise<number> };
parentPort!.postMessage({ code: await module.main(argv) });
