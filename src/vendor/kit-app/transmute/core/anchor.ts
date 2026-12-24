// vendored from obsidian-kit@0.166.0, src/apps/transmute/core/anchor.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { Hit } from "./types";

/** Wo ein Treffer liegt, ohne absolute Position: Zeile, Spalte und der Text der Zeilen, die er beruehrt. Bei einem Muster ueber Zeilen traegt `before` den ganzen Text. */
function placeOf(hit: Hit): { line: number; column: number; context: string } {
  const text = hit.before;
  const local = hit.start - hit.lineStart;
  const from = local === 0 ? 0 : text.lastIndexOf("\n", local - 1) + 1;
  const end = text.indexOf("\n", hit.end - hit.lineStart);
  return {
    line: hit.line + text.slice(0, from).split("\n").length - 1,
    column: local - from,
    context: text.slice(from, end === -1 ? text.length : end),
  };
}

/**
 * Zeigen zwei Trefferlisten dieselben Ersetzungen an denselben Stellen?
 *
 * Die Haekchen haengen am Index, deshalb zaehlt die Lage: Spalte, Zeilentext und der Zeilenabstand zum ersten Treffer. Absolute Positionen und
 * Zeilennummern bleiben aussen vor: eine Zeile, die darueber dazukommt, verschiebt alle gleich.
 */
export function sameMatches(previewed: Hit[], current: Hit[]): boolean {
  if (previewed.length !== current.length) return false;
  const before = previewed.map(placeOf);
  const now = current.map(placeOf);
  return previewed.every((hit, index) => {
    const other = current[index];
    const a = before[index];
    const b = now[index];
    return other !== undefined && a !== undefined && b !== undefined
      && hit.matched === other.matched && hit.replacement === other.replacement
      && a.column === b.column && a.context === b.context
      && a.line - (before[0]?.line ?? 0) === b.line - (now[0]?.line ?? 0);
  });
}
