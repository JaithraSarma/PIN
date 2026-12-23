/** Scales a unit vector to whole numbers from -127 to 127, a quarter of the size of floats. */
export function toInt8(unit: ArrayLike<number>): Int8Array {
  return Int8Array.from(unit, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 127))
}
