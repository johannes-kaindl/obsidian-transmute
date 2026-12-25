// vendored from obsidian-kit@0.166.0, src/apps/transmute/core/kept-lines.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Zeilen eines Texts im geaenderten Text wiederfinden, ohne gleich lautende zu verwechseln (Patience-Zuordnung).

/** Die gemeinsamen Anker in ihrer laengsten Folge, die in beiden Texten aufsteigt: `[i, j]`, nach `i` geordnet. */
function risingPairs(pairs: readonly [number, number][]): [number, number][] {
  const ends: number[] = [];
  const before: number[] = [];
  pairs.forEach(([, j], at) => {
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((pairs[ends[mid] ?? 0]?.[1] ?? 0) < j) lo = mid + 1; else hi = mid;
    }
    before[at] = lo === 0 ? -1 : (ends[lo - 1] ?? -1);
    ends[lo] = at;
  });
  const out: [number, number][] = [];
  for (let at = ends.at(-1) ?? -1; at !== -1; at = before[at] ?? -1) { const pair = pairs[at]; if (pair !== undefined) out.push(pair); }
  return out.reverse();
}

/**
 * Zu jeder Zeile von `was` ihre Zeile in `now`, `-1` ohne sichere Entsprechung.
 *
 * Sicher ist der gemeinsame Anfang, der gemeinsame Schluss und dazwischen jede Zeile, die es in beiden Texten genau einmal gibt, samt den gleichen Zeilen direkt darunter. Eine Zeile, die mehrfach
 * vorkommt, zaehlt nie fuer sich: „- [ ] Rechnung“ gehoert zu der Ueberschrift, unter der sie steht.
 */
export function keptLines(was: readonly string[], now: readonly string[]): number[] {
  const to = new Array<number>(was.length).fill(-1);
  const max = Math.min(was.length, now.length);
  let head = 0;
  while (head < max && was[head] === now[head]) { to[head] = head; head++; }
  let tail = 0;
  while (tail < max - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) { to[was.length - 1 - tail] = now.length - 1 - tail; tail++; }
  const [wasEnd, nowEnd] = [was.length - tail, now.length - tail];
  if (head >= wasEnd || head >= nowEnd) return to;

  const once = (lines: readonly string[]): Map<string, number> => {
    const at = new Map<string, number>();
    lines.forEach((line, i) => { at.set(line, at.has(line) ? -1 : i); });
    return at;
  };
  const [inWas, inNow] = [once(was), once(now)];
  const pairs: [number, number][] = [];
  for (let i = head; i < wasEnd; i++) {
    const line = was[i] ?? "";
    const j = inNow.get(line) ?? -1;
    if (inWas.get(line) === i && j >= head && j < nowEnd) pairs.push([i, j]);
  }
  const anchors = risingPairs(pairs);
  anchors.forEach(([i, j], n) => {
    const [nextI, nextJ] = anchors[n + 1] ?? [wasEnd, nowEnd];
    for (let k = 0; i + k < nextI && j + k < nextJ && was[i + k] === now[j + k]; k++) to[i + k] = j + k;
  });
  return to;
}
