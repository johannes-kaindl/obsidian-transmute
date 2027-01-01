// vendored from obsidian-kit@0.178.0, src/pure/quiet-decision.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// quiet-decision.ts — einzelne Änderungen in der Notiz annehmen oder ablehnen: Was dabei aus eigenem und fremdem Text neu zusammenkommt, bleibt Text (`quiet-code`). Kein obsidian-Import.
// Hintergrund: Cockpit obsidian-kit.
//
// Ein Vorschlag steht als CriticMarkup in der Notiz und wird Stück für Stück entschieden, jede Auswahl ergibt einen anderen Text. Deshalb geht das Ergebnis jeder Entscheidung durch `quietMarkdown`,
// nicht nur der Vorschlag im Ganzen.
//
// Verglichen wird die Lesart „alles Offene abgelehnt“, vor und nach der Entscheidung. Was darin schon vorher wörtlich stand, gehört der Person und bleibt. Ablehnen ändert diese Lesart nicht, „Alle
// ablehnen“ ergibt also Zeichen für Zeichen die alte Notiz. Beim Annehmen kommt das Zeichen sofort hinein, auch wenn die Stelle erst mit einer späteren Ablehnung zusammenrückt.
import type { CriticReview, ReviewEdit } from "./critic-review";
import { frontmatterEnd } from "./critic-review";
import { parseCritic, type CriticMark } from "./critic-markup";
import { quietMarkdown } from "./quiet-code";

const HOLD = "\u2060";

/** Ein Text mit der Stelle jedes seiner Stücke in der Vorlage. */
interface View { text: string; parts: { at: number; from: number }[] }

/** Was von einer Marke bleibt, wenn alles Offene abgelehnt wird, als Bereich der Vorlage: der alte Text, bei einer Hervorhebung ihr Inhalt, sonst nichts. */
function keptOf(m: CriticMark): [number, number] | null {
  if (m.kind === "deletion" || m.kind === "highlight") return [m.contentStart, m.contentEnd];
  return m.kind === "substitution" ? [m.contentStart, m.contentStart + m.text.length] : null;
}

/** Die Marken der Notiz, Stellen im ganzen Text; im Kopf steht keine. */
function marksOf(note: string): CriticMark[] {
  const body = frontmatterEnd(note);
  return parseCritic(note.slice(body), { skipFrontmatter: false }).marks
    .map((m) => ({ ...m, start: m.start + body, end: m.end + body, contentStart: m.contentStart + body, contentEnd: m.contentEnd + body }))
    .sort((a, b) => a.start - b.start);
}

/** Die Notiz, als wäre alles Offene abgelehnt, ohne Kommentare. */
function rejected(note: string, marks: readonly CriticMark[]): View {
  const view: View = { text: "", parts: [] };
  const take = (from: number, to: number): void => {
    if (to <= from) return;
    view.parts.push({ at: view.text.length, from });
    view.text += note.slice(from, to);
  };
  let pos = 0;
  for (const m of marks) {
    if (m.start < pos) continue;
    take(pos, m.start);
    const kept = keptOf(m);
    if (kept) take(kept[0], kept[1]);
    pos = m.end;
  }
  take(pos, note.length);
  return view;
}

/** Die Stellen, vor denen `quietMarkdown` das Zeichen einfügt. */
function stopsOf(text: string, keep: string): number[] {
  const quiet = quietMarkdown(text, { keep });
  const stops: number[] = [];
  if (quiet === text) return stops;
  for (let i = 0; i < text.length; i++) if (quiet[i + stops.length] !== text[i]) stops.push(i);
  if (quiet.length > text.length + stops.length) stops.push(text.length);
  return stops;
}

/** Die Stellen vom ersten `<%` bis zum nächsten `%>`, ohne Ende bis zum Schluss, eine nach der anderen. */
function tagsIn(text: string): { from: number; to: number; closed: boolean }[] {
  const out: { from: number; to: number; closed: boolean }[] = [];
  for (let from = text.indexOf("<%"); from >= 0; ) {
    const end = text.indexOf("%>", from + 2), to = end < 0 ? text.length : end + 2;
    out.push({ from, to, closed: end >= 0 });
    from = text.indexOf("<%", to);
  }
  return out;
}

/** Ohne die Stellen in einem `<% … %>`, das als Ganzes schon vorher dastand. `quietMarkdown` erkennt es nicht wieder, wenn es sehr lang ist oder wenn darin noch einmal `<%` steht. */
function outsideOwn(stops: readonly number[], text: string, before: readonly string[]): number[] {
  if (stops.length === 0) return [];
  const own = new Set(before.flatMap((t) => tagsIn(t).map((c) => t.slice(c.from, c.to))));
  const kept = tagsIn(text).filter((c) => own.has(text.slice(c.from, c.to)));
  let k = 0;
  return stops.filter((at) => {
    while ((kept[k]?.to ?? Infinity) <= at) k++;
    return at <= (kept[k]?.from ?? Infinity);
  });
}

/** So viele Stellen werden einzeln nachgesehen; was darüber liegt, wird still. */
const LOOKUPS = 200;

/** Ohne die Abfragen, deren ganzer Inhalt an einem Stück schon in `before` stand, auch wenn erst eine Änderung daneben ihn zwischen Backticks rückt. */
function withoutOwnQueries(stops: readonly number[], text: string, before: readonly string[]): number[] {
  let left = LOOKUPS;
  return stops.filter((at) => {
    if (!/^(?:\$\0*)?=/.test(text.slice(at, at + 16)) || left-- <= 0) return true;
    const line = text.lastIndexOf("\n", at - 1) + 1;
    const indented = /^(?: {4}|\t)\s*$/.test(text.slice(line, at));
    const end = indented ? text.slice(at).search(/\n(?! {4}|\t|[ \t]*(?:\n|$))/) : text.indexOf("`", at) - at + 1;
    const query = text.slice(indented ? line : Math.max(line, text.lastIndexOf("`", at)), end <= 0 ? text.length : at + end);
    return !before.some((t) => t.includes(query));
  });
}

/** Der Text `after`, der durch eine Entscheidung aus `before` entstand: Wo `quietMarkdown` in etwas Neuem ein U+2060 einfügt, steht es danach. Alles andere bleibt Zeichen für Zeichen;
 *  wird alles abgelehnt oder nur neben einem eigenen `<% … %>` etwas angenommen, ist das Ergebnis `after`. */
export function quietDecided(before: string, after: string): string {
  const old = rejected(before, marksOf(before)).text;
  const now = rejected(after, marksOf(after));
  if (now.text === old) return after;
  // Was wörtlich in der Notiz stand, auch in einer offenen Einfügung, bleibt.
  const own = [old, before];
  const stops = withoutOwnQueries(outsideOwn(stopsOf(now.text, old), now.text, own), now.text, own);
  let out = "", done = 0, k = 0;
  for (const at of stops) {
    // Das Zeichen kommt gleich hinter das, was davor steht: Dort bleibt es auch, wenn dahinter noch eine Marke liegt.
    while (k + 1 < now.parts.length && (now.parts[k + 1]?.at ?? Infinity) < at) k++;
    const part = now.parts[k];
    const place = part === undefined || at === 0 ? 0 : part.from + at - part.at;
    out += after.slice(done, place) + HOLD;
    done = place;
  }
  return out + after.slice(done);
}

/** `review`, dessen Entscheidungen durch {@link quietDecided} gehen, einzeln und alle zusammen. */
export function quietDecisions(review: CriticReview): CriticReview {
  const quiet = (before: string, edit: ReviewEdit): ReviewEdit => (edit.ok ? { ok: true, text: quietDecided(before, edit.text) } : edit);
  return {
    ...review,
    decide: (text, id, expectedRaw, decision) => quiet(text, review.decide(text, id, expectedRaw, decision)),
    decideAll: (text, decision) => quiet(text, review.decideAll(text, decision)),
  };
}

/** Ob in der Notiz mit Marken eine offene Änderung zwischen `<%` und `%>` liegt, gelesen, als wäre alles Offene abgelehnt. Dorthin gehören keine Marken: Eine solche Änderung wird wie die in einem
 *  Codeblock vor dem Schreiben geprüft, nicht in der Notiz. */
export function changesInsideTag(marked: string): boolean {
  const marks = marksOf(marked);
  const { text, parts } = rejected(marked, marks);
  const tags = tagsIn(text);
  if (tags.length === 0) return false;
  let c = 0, k = 0;
  for (const m of marks) {
    if (m.kind === "highlight" || m.kind === "comment") continue;
    // Die Stelle der Marke in der abgelehnten Lesart: hinter allem, was vor ihr steht.
    while (k < parts.length && (parts[k]?.from ?? Infinity) < m.start) k++;
    const from = parts[k]?.at ?? text.length;
    const to = from + (m.kind === "insertion" ? 0 : m.text.length);
    while (tags[c]?.closed === true && (tags[c]?.to ?? 0) <= from) c++;
    const tag = tags[c];
    if (tag === undefined) return false;
    if (tag.from < (m.kind === "insertion" ? from : to)) return true;
  }
  return false;
}
