/** A number that is, as good as always, another one when any of the values is. */
export function hash(values: Iterable<number>): number {
  let h = 2166136261;
  for (const v of values) h = Math.imul(h ^ (v | 0), 16777619);
  return h >>> 0;
}
