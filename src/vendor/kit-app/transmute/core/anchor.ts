// vendored from obsidian-kit@0.166.0, src/apps/transmute/core/anchor.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Welche Stelle eines geaenderten Texts ist noch dieselbe? Daran haengen die Haekchen: beim Schreiben und immer, wenn eine Liste neu gerechnet wird.
import { keptLines } from "./kept-lines";
import type { Hit } from "./types";

/** Eine gerechnete Trefferliste mit ihren Haekchen und dem Text, auf dem sie steht. */
export type Listed = { text: string; hits: readonly Hit[]; selected: readonly boolean[] };

/**
 * Um wie viel eine Stelle (`start` bis `end`) von `was` in `now` verschoben ist; `null`: sie liegt in der Aenderung. Unberuehrt ist nur, was samt seinen ganzen Zeilen am Stueck wiedergefunden ist
 * (`keptLines`). Gleich lautende Zeilen reichen nicht: nach dem Umsortieren von Abschnitten steht „- [ ] Rechnung“ an derselben Stelle unter einem anderen Namen.
 */
function shiftIn(was: string, now: string): (start: number, end: number) => number | null {
  if (was === now) return () => 0;
  const [old, fresh] = [was.split("\n"), now.split("\n")];
  const [from, to] = [startsOf(old), startsOf(fresh)];
  const kept = keptLines(old, fresh);
  return (start, end) => {
    const first = lineAt(from, start);
    // Ein Treffer, der mit dem Umbruch endet, beruehrt die naechste Zeile nicht.
    const last = lineAt(from, end > start && was[end - 1] === "\n" ? end - 1 : end);
    const at = kept[first] ?? -1;
    if (at === -1) return null;
    for (let line = first + 1; line <= last; line++) if (kept[line] !== at + line - first) return null;
    return (to[at] ?? 0) - (from[first] ?? 0);
  };
}

/** Wo jede Zeile beginnt. */
function startsOf(lines: readonly string[]): number[] {
  let at = 0;
  return lines.map((line) => { const start = at; at += line.length + 1; return start; });
}

/** Die Zeile, in der `offset` liegt. */
function lineAt(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** Sind die Treffer in `now` dieselben Ersetzungen an denselben Stellen wie die der Vorschau in `was`? Die Haekchen haengen am Index, deshalb muss jede Stelle unberuehrt sein. */
export function sameMatches(was: string, previewed: readonly Hit[], now: string, current: readonly Hit[]): boolean {
  if (previewed.length !== current.length) return false;
  const shiftOf = shiftIn(was, now);
  return previewed.every((hit, index) => {
    const other = current[index];
    const shift = shiftOf(hit.start, hit.end);
    return other !== undefined && shift !== null && other.start === hit.start + shift && other.matched === hit.matched && other.replacement === hit.replacement;
  });
}

/**
 * Die Haekchen fuer eine neu gerechnete Liste desselben Musters. War nichts abgewaehlt, ist alles angehakt. Sonst behaelt jede unberuehrte Stelle ihr Haekchen, und was sich nicht sicher
 * zuordnen laesst, bleibt abgewaehlt: nichts wird ungesehen ersetzt. `whole`: jede alte Stelle hat genau ihre neue.
 */
export function carrySelection(before: Listed, text: string, hits: readonly Hit[]): { selected: boolean[]; whole: boolean } {
  if (before.selected.every((on) => on)) return { selected: hits.map(() => true), whole: true };
  const shiftOf = shiftIn(before.text, text);
  const known = new Map<number, { matched: string; on: boolean }>();
  before.hits.forEach((hit, index) => {
    const shift = shiftOf(hit.start, hit.end);
    if (shift !== null) known.set(hit.start + shift, { matched: hit.matched, on: before.selected[index] === true });
  });
  const found = hits.map((hit) => { const old = known.get(hit.start); return old?.matched === hit.matched ? old : null; });
  return { selected: found.map((old) => old?.on === true), whole: hits.length === before.hits.length && found.every((old) => old !== null) };
}
