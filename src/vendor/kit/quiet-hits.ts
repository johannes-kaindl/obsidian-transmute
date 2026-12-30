// vendored from obsidian-kit@0.172.0, src/pure/quiet-hits.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Ersetzungen einer fremden Regel (von einem Modell) in einer eigenen Notiz: Was sie neu hineinschreibt, bleibt Text.
 *
 *  Für `quietNote` ist eine eigene Vorlagenstelle nur eigen, solange sie bis zu ihrem Schluss unverändert ist. Benennt die Regel darin etwas um, machte `quietNote` sie zu Text. Hier hat die Person jeden Treffer gesehen:
 *  Was an seinem Ort schon vorher aktiv war und nur innen anders lautet, bleibt. Was die Ersetzung selbst mitbringt, ergänzt oder erst dazu macht, wird Text. Rein.
 *
 *  Grenze: Auch der neue Text innerhalb einer eigenen Stelle gehört danach zu ihr. Den sieht, wer die Vorschau der Treffer liest. */
import { applyHitsToText } from "./hit-apply";
import type { RegexHit } from "./regex-execute";
import { quietValue, type ParseYaml } from "./quiet-marks";
import { noteFields, quietNote } from "./quiet-note";
import { pieceOf, piecesOf, quietChanged, type Around, type Piece } from "./quiet-places";

const ALONE: Around = { before: "", after: "" };

/** Wie viele Abfragen und Befehle im gelesenen Wert einer Eigenschaft stehen. */
const activeIn = (value: unknown): number => { const length = (v: unknown): number => (JSON.stringify(v) ?? "").length; return length(quietValue(value)) - length(value); };

/** Steht in einer Eigenschaft mehr davon als vorher? Eine neue zählt ganz, außer sie heißt nur anders und trägt einen Wert, den es schon gab. */
function moreActive(is: Readonly<Record<string, unknown>>, had: Readonly<Record<string, unknown>>): boolean {
  const known = new Set(Object.values(had).map((value) => JSON.stringify(value)));
  return Object.entries(is).some(([key, value]) => activeIn(value) > (Object.hasOwn(had, key) ? activeIn(had[key]) : 0) && !known.has(JSON.stringify(value)));
}

function quietPieces(was: string, now: string, pieces: readonly Piece[], parse: ParseYaml, around: Around): string {
  const out = quietChanged(now, was, pieces, around);
  // Im Kopf zählt der gelesene Wert, und YAML kennt für jedes Zeichen mehrere Schreibweisen. Ist dort etwas dazugekommen, entscheidet der Wortlaut je Eigenschaft.
  const fields = (text: string): Record<string, unknown> => noteFields(around.before + text + around.after, parse) ?? {};
  return out !== was && moreActive(fields(out), fields(was)) ? quietNote(out, was, parse, around) : out;
}

/** `text` mit den Ersetzungen `hits`, wie `applyHitsToText` (wirft bei überlappenden), was sie neu hineinschreiben, als Text. `around`: was vor und hinter `text` in der Notiz steht (eine Markierung).
 *  `parse`: in Obsidian `parseYaml`. */
export function quietHits(text: string, hits: readonly RegexHit[], parse: ParseYaml, around: Around = ALONE): string {
  const now = applyHitsToText(text, [...hits], hits.map(() => true));
  let grown = 0;
  const pieces = [...hits].sort((a, b) => a.start - b.start || a.end - b.end).map((h) => {
    const was = text.slice(h.start, h.end), piece = pieceOf(h.start + grown, was, h.replacement);
    grown += piece.grown;
    return piece;
  });
  return quietPieces(text, now, pieces, parse, around);
}

/** Eine Mischung aus `current` und dem Ergebnis von `quietHits`, von dem nur ein Teil angenommen ist: Was erst in ihr aktiv würde, bleibt Text. Passt auf `AcceptSpec.settle` (`obsidian/panel-accept`). */
export function quietMixed(text: string, current: string, parse: ParseYaml, around: Around = ALONE): string {
  return quietPieces(current, text, piecesOf(current, text), parse, around);
}
