import { runCli } from '../src/cli.ts';
import { worldOverrides, type KillPoint } from './send-attempts-world.ts';

/** One edu-ops run in a process of its own, so that it can be killed as a run is killed: `bun send-attempts-driver.ts <dir> <kill point> <now, ms> <argv...>`. */
const [dir, kill, now, ...argv] = process.argv.slice(2);
const out = await runCli(argv, worldOverrides(dir!, kill === 'none' ? {} : { kill: kill as KillPoint }, Number(now)));
process.stdout.write(out.stdout);
process.stderr.write(out.stderr);
process.exitCode = out.exitCode;
