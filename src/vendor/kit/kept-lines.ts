// vendored from obsidian-kit@0.171.0, src/pure/kept-lines.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Zeilen eines Texts im geaenderten Text wiederfinden, ohne gleich lautende zu verwechseln (Patience-Zuordnung).
//
// `diffLines` (code-kit) leistet das nicht: es rechnet eine Tabelle alte mal neue Zeilen, bei 10.000 Zeilen also 100 Millionen Felder, und es ordnet von mehreren gleich lautenden Zeilen eine
// beliebige zu. Fuer eine Anzeige reicht das. Hier haengt an der Zuordnung, wo geschrieben wird. Das Modul kennt weder Obsidian noch einen Vault und zieht mit dem naechsten Tag nach code-kit.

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

/** Je Zeile ihre erste Stelle und wie oft es sie gibt. */
function placesOf(lines: readonly string[]): Map<string, { at: number; count: number }> {
  const places = new Map<string, { at: number; count: number }>();
  lines.forEach((line, at) => { const place = places.get(line); if (place) place.count++; else places.set(line, { at, count: 1 }); });
  return places;
}

/**
 * Zu jeder Zeile von `was` ihre Zeile in `now`, `-1` ohne sichere Entsprechung.
 *
 * Fest ist eine Zeile, die es in beiden Texten genau einmal gibt. Eine mehrfache zaehlt nur zwischen zwei festen desselben unveraenderten Stuecks: „- [ ] Rechnung“ gehoert zu dem Namen darueber
 * oder darunter, und welcher es ist, weiss hier niemand. Anfang und Schluss beider Texte halten ein Stueck mit einer festen Zeile ebenso. Steht der ganze alte Text am Stueck im neuen und gibt es
 * nur diese eine Lage, zaehlt jede Zeile.
 */
export function keptLines(was: readonly string[], now: readonly string[]): number[] {
  const to = new Array<number>(was.length).fill(-1);
  const max = Math.min(was.length, now.length);
  let head = 0;
  while (head < max && was[head] === now[head]) { to[head] = head; head++; }
  if (head === was.length && head === now.length) return to;
  let tail = 0;
  while (tail < max - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) { to[was.length - 1 - tail] = now.length - 1 - tail; tail++; }
  const [wasEnd, nowEnd] = [was.length - tail, now.length - tail];

  const [inWas, inNow] = [placesOf(was), placesOf(now)];
  /** Die Stelle in `now`, wenn die Zeile fest ist, sonst `-1`. */
  const fixed = (i: number): number => { const place = inNow.get(was[i] ?? ""); return place?.count === 1 && inWas.get(was[i] ?? "")?.count === 1 ? place.at : -1; };
  const pairs: [number, number][] = [];
  for (let i = head; i < wasEnd; i++) {
    const j = fixed(i);
    if (j >= head && j < nowEnd) pairs.push([i, j]);
  }
  const anchors = risingPairs(pairs);
  anchors.forEach(([i, j], n) => {
    const [nextI, nextJ] = anchors[n + 1] ?? [wasEnd, nowEnd];
    for (let k = 0; i + k < nextI && j + k < nextJ && was[i + k] === now[j + k]; k++) to[i + k] = j + k;
  });

  // Kommt eine Zeile in beiden Texten gleich oft vor, liegen alle ihre Stellen in dem einen Stueck: eine zweite Lage gibt es dann nicht.
  if (to.every((j, i) => j !== -1 && j === (to[0] ?? -1) + i) && was.some((line) => inWas.get(line)?.count === inNow.get(line)?.count)) return to;

  // Je Stueck, das in beiden Texten zusammenhaengt: was ausserhalb seiner festen Zeilen liegt, ist nicht sicher.
  for (let from = 0, next = 0; from < was.length; from = next) {
    const start = to[from] ?? -1;
    next = from + 1;
    if (start === -1) continue;
    while (next < was.length && to[next] === start + next - from) next++;
    let [lo, hi] = [from, next - 1];
    while (lo <= hi && fixed(lo) === -1) lo++;
    while (hi > lo && fixed(hi) === -1) hi--;
    if (lo <= hi && from === 0 && start === 0) lo = from;
    if (lo <= hi && next === was.length && start + next - from === now.length) hi = next - 1;
    to.fill(-1, from, lo);
    to.fill(-1, hi + 1, next);
  }
  return to;
}
