/**
 * How many milliseconds of processor time `work` took. Tests that guard against patterns which get slow on long text use
 * this instead of the clock: on a busy machine the clock also counts the time other test files were running.
 */
export function cpuMs(work: () => void): number {
  const before = process.cpuUsage();
  work();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1000;
}
