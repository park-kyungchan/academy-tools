import { createInterface } from 'node:readline';
import { runCli } from '../src/cli.ts';
import { shouldDelegateToWorker } from '../src/delegate.ts';
import { formatCliOutput } from '../src/format.ts';
import { LOCK_CONFLICT_EXIT_CODE, OWNER_UID, runIsolatedWorker } from '../src/runner.ts';
import { toRefusal } from '../src/types.ts';
import { happened, recordOverrides, type WorldName, type WorldOptions } from './record-world.ts';

/**
 * Real edu-ops commands against the invented worlds: one JSON line in, one out. A run that is killed takes this process with it, as it
 * would take edu-ops; who asked sees the end of the line and starts another one.
 */
export interface Ask { world: WorldName; dir: string; options: WorldOptions; argv: string[] }
export interface Told { exit: number; stdout: string; happened: number }

/** Another call holds the account: the front that root runs gets the exit code of flock and never starts the worker, as in src/cli.ts at its end. */
function heldBack(argv: string[]): { exitCode: number; stdout: string } {
  if (!shouldDelegateToWorker(argv, 0)) throw new Error(`${argv.slice(0, 2).join(' ')} takes no account lock`);
  try {
    runIsolatedWorker({ entryPath: '/opt/edu-ops/src/cli.ts', args: argv, euid: OWNER_UID }, () => ({ status: LOCK_CONFLICT_EXIT_CODE, stdout: '', stderr: '' }));
  } catch (error) {
    return { exitCode: toRefusal(error).exitCode, stdout: formatCliOutput(toRefusal(error), 'json') };
  }
  throw new Error('the lock let it through');
}

if (import.meta.main) {
  for await (const line of createInterface({ input: process.stdin })) {
    const { world, dir, options, argv } = JSON.parse(line) as Ask;
    const out = options.busy ? heldBack(argv) : await runCli(argv, recordOverrides(world, dir, options));
    process.stdout.write(`${JSON.stringify({ exit: out.exitCode, stdout: out.stdout, happened: happened(world, dir) } satisfies Told)}\n`);
  }
}
