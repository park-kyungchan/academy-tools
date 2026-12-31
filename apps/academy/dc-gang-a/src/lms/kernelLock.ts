import {dlopen, FFIType} from 'bun:ffi';

/**
 * A kernel advisory lock (flock(2), LOCK_EX | LOCK_NB) on an open file. It belongs to the open file description, so a second open of the same file
 * is another holder, in the same process too. The kernel gives it back when the description closes or its process dies: no pid is judged, no stale
 * lock can remain, and two runs can never both believe that they hold it.
 */
const LOCK_EX = 2, LOCK_NB = 4, LOCK_UN = 8;
let libcFlock: ((fd: number, operation: number) => number) | null = null;
function flock(fd: number, operation: number): number {
  if (!libcFlock) {
    const lib = dlopen('libc.so.6', {flock: {args: [FFIType.i32, FFIType.i32], returns: FFIType.i32}});
    libcFlock = lib.symbols.flock as unknown as (fd: number, operation: number) => number;
  }
  return libcFlock(fd, operation);
}
/** Takes the lock at once, or answers false when another description holds it. */
export const tryKernelLock = (fd: number): boolean => flock(fd, LOCK_EX | LOCK_NB) === 0;
export const releaseKernelLock = (fd: number): void => { flock(fd, LOCK_UN); };
