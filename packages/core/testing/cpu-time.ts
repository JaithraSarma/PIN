/**
 * Milliseconds of processor time that `run` takes. Limits on it hold on a busy machine too, where
 * a clock on the wall also counts the time that other programs get.
 */
export function cpuTime(run: () => void): number {
  const before = process.threadCpuUsage()
  run()
  const { user, system } = process.threadCpuUsage(before)
  return (user + system) / 1000
}
