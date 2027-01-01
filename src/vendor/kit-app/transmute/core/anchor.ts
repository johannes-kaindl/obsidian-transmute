// vendored from obsidian-kit@0.178.0, src/apps/transmute/core/anchor.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Welche Stelle eines geaenderten Texts ist noch dieselbe? Daran haengen die Haekchen: beim Schreiben und immer, wenn eine Liste neu gerechnet wird.
import { keptLines } from "../../../kit/kept-lines";
import { baseName } from "../../../kit/rel-path";
import type { Hit } from "./types";

/** Wo ein Ausschnitt in seiner Notiz liegt: Er beginnt in `full` bei `from`. */
export type Within = { full: string; from: number };

/** Eine gerechnete Trefferliste mit ihren Haekchen und dem Text, auf dem sie steht. `part`: Gezeigt war davon nur dieser Ausschnitt, von den uebrigen Stellen weiss die Liste nichts. */
export type Listed = { text: string; hits: readonly Hit[]; selected: readonly boolean[]; part?: readonly [start: number, end: number] };

/** Die Liste zu einem Ausschnitt `text`, mit den Stellen in der ganzen Notiz; ohne `within` ist `text` die ganze Notiz. */
export function listedWithin(text: string, within: Within | undefined, hits: readonly Hit[], selected: readonly boolean[]): Listed {
  if (within === undefined) return { text, hits, selected };
  return { text: within.full, hits: hitsWithin(within, hits), selected, part: [within.from, within.from + text.length] };
}

/** Die Treffer eines Ausschnitts mit ihren Stellen in der ganzen Notiz. */
export const hitsWithin = (within: Within | undefined, hits: readonly Hit[]): readonly Hit[] =>
  (within === undefined || within.from === 0 ? hits : hits.map((hit) => ({ ...hit, start: hit.start + within.from, end: hit.end + within.from })));

/** Liegt alles, was `other` zeigte, auch in dem, was `own` zeigte? */
export function covers(own: Listed, other: Listed): boolean {
  if (other.hits.length === 0) return true;
  const [start, end] = other.part ?? [0, other.text.length];
  const [from, to] = own.part ?? [0, own.text.length];
  const shift = shiftIn(other.text, own.text)(start, end);
  return shift !== null && from <= start + shift && end + shift <= to;
}

/** Die gemerkte Liste einer Notiz. */
export type KeptList = Listed & {
  /** Wann die Vorschau begann, aus der die Liste stammt (ms): Bis dahin stand hier, was darin abgewaehlt ist. */
  at: number;
  /** Was der eigene Lauf danach aus dem Text gemacht hat: auch daran ist die Notiz wiederzuerkennen. */
  written?: string;
  /** Der Text, in dem eine spaetere Vorschau das Muster ganz durchsucht hat, ohne eine neue Liste zu ergeben. */
  last?: string;
  /** Die Notiz ist weg, und eine an einem anderen Pfad hat die Liste uebernommen: sie gilt nur noch, wenn keine andere passt. */
  left?: boolean;
  /** Abgewaehlte Zeilen (`plain`), die aus der Notiz verschwunden und schon einmal gemeldet sind (`vanished` in `carryLists`). Kommt eine zurueck (Strg+Z, ein zurueckgeholter Lauf), ist sie abgewaehlt. */
  missed?: ReadonlySet<string>;
  /** Aus dem Bereich „Auswahl“: was davor galt, die juengste Liste zuerst (`carryLayers`). */
  older?: readonly Listed[];
};

/** Je Treffer einer Liste: Beginnt er ohne Haekchen (`StepOptions.spareMarks`)? */
export type Spared = (list: Listed) => readonly boolean[];

/** Eine gemerkte Liste mit dem Pfad, an dem ihre Notiz zuletzt lag; `gone`: dort liegt sie nicht mehr. Je Pfad ist hoechstens eine nicht `gone`. `unread`: Die Notiz ist waehrend der Vorschau umbenannt
 *  worden, ihr Text ist nicht bekannt. */
export type KeptAt = { path: string; listed: KeptList; gone: boolean; unread?: boolean };

/**
 * Um wie viel eine Stelle (`start` bis `end`) von `was` in `now` verschoben ist; `null`: sie liegt in der Aenderung. Unberuehrt ist nur, was samt seinen ganzen Zeilen am Stueck wiedergefunden ist
 * (`keptLines`). Gleich lautende Zeilen reichen nicht: nach dem Umsortieren von Abschnitten steht „- [ ] Rechnung“ an derselben Stelle unter einem anderen Namen.
 */
function shiftIn(was: string, now: string): (start: number, end: number) => number | null {
  if (was === now) return () => 0;
  const [old, fresh] = [was.split("\n"), now.split("\n")];
  const [from, to] = [startsOf(old), startsOf(fresh)];
  // Verglichen wird ohne „\r“ (die Stellen zaehlen mit): sonst traegt bei Windows-Umbruechen die letzte Zeile als einzige keines und gilt als einmalig, auch wenn sie so lautet wie andere.
  const kept = keptLines(old.map(withoutCr), fresh.map(withoutCr));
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

const withoutCr = (line: string): string => (line.endsWith("\r") ? line.slice(0, -1) : line);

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

/** Wo der Ausschnitt `text` einer Notiz in `now` beginnt; `null`: Er ist nicht sicher wiederzufinden. */
export function placeIn({ full, from }: Within, text: string, now: string): number | null {
  const shift = shiftIn(full, now)(from, from + text.length);
  return shift === null ? null : from + shift;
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
  return carryLayers([before], text, hits);
}

/**
 * Wie `carrySelection` aus mehreren Listen, die juengste zuerst: Jede Stelle behaelt das Haekchen aus der ersten Liste, die sie kennt. Findet eine Liste eine abgewaehlte Zeile nicht sicher wieder, ist
 * jede gleich lautende abgewaehlt: Das angehakte aus einer aelteren gilt nicht. `spared`: je Treffer einer Liste, ob er ohne Haekchen beginnt. Steht nur dort keines, hat die Person nichts abgewaehlt.
 */
export function carryLayers(layers: readonly Listed[], text: string, hits: readonly Hit[], spared: Spared = () => [], off: readonly boolean[] = spared({ text, hits, selected: [] })): { selected: boolean[]; whole: boolean } {
  const begun = layers.map(spared);
  const allOn = layers.every((layer, n) => layer.selected.every((on, i) => on || begun[n]?.[i] === true));
  if (allOn && !off.includes(true)) return { selected: hits.map(() => true), whole: !begun.some((own) => own.includes(true)) };
  // Angehakt war dort alles von selbst, was noch in keiner offenen Aenderung lag: Liegt es jetzt in einer, ist das keine Wahl.
  const known = layers.map((layer, n) => ticksIn(layer, text, hits, (was, now) => off[now] === true && begun[n]?.[was] !== true));
  const lines = known.some(({ lost }) => lost.size > 0) ? linesOf(text, hits) : [];
  const selected = hits.map((_, i) => {
    for (const { ticks, lost } of known) {
      const on = ticks[i] ?? null;
      if (on !== null) return on;
      if (lost.has(lines[i] ?? "")) return false;
    }
    return null;
  });
  return { selected: selected.map((on, i) => on ?? (allOn && off[i] !== true)), whole: known.every(({ whole }) => whole) && selected.every((on) => on !== null) };
}

/** Je Treffer sein Haekchen in `before`; `null`: Die Liste kennt die Stelle nicht. Ein Treffer, der eine abgewaehlte Stelle nur ueberlappt, ist abgewaehlt. `whole`: Jede alte Stelle ist genau wiedergefunden;
 *  `lost`: die Zeilen der abgewaehlten, die es nicht sind. `unasked`: Das Haekchen an der alten Stelle sagt nichts ueber die neue. */
function ticksIn(before: Listed, text: string, hits: readonly Hit[], unasked: (was: number, now: number) => boolean): { ticks: (boolean | null)[]; whole: boolean; lost: ReadonlySet<string> } {
  const shiftOf = shiftIn(before.text, text);
  const known = new Map<number, { matched: string; on: boolean; index: number }>();
  const off: { start: number; end: number }[] = [];
  const lost: Hit[] = [];
  before.hits.forEach((hit, index) => {
    const shift = shiftOf(hit.start, hit.end);
    const on = before.selected[index] === true;
    if (shift === null) { if (!on) lost.push(hit); return; }
    known.set(hit.start + shift, { matched: hit.matched, on, index });
    if (!on) off.push({ start: hit.start + shift, end: hit.end + shift });
  });
  // Beide Listen laufen aufsteigend, also reicht ein Zeiger.
  off.sort((a, b) => a.start - b.start);
  let [found, next] = [0, 0];
  const ticks = hits.map(({ start, end, matched }, i) => {
    const old = known.get(start);
    if (old?.matched === matched) { found++; return old.on && unasked(old.index, i) ? null : old.on; }
    while ((off[next]?.end ?? Infinity) <= start) next++;
    return (off[next]?.start ?? Infinity) < end ? false : null;
  });
  return { ticks, whole: found === before.hits.length, lost: new Set(linesOf(before.text, lost)) };
}

/** Von einer Liste, was die Person gewaehlt hat: Was ohne Haekchen begann und keines hat, gehoert nicht dazu. Leer: Es ist alles, wie es begann. */
export function chosenOf(list: Listed, spared: Spared): Listed {
  const begun = spared(list);
  const { hits, selected } = list;
  if (selected.every((on, i) => on !== (begun[i] === true))) return { ...list, hits: [], selected: [] };
  const mine = (_: unknown, i: number): boolean => selected[i] === true || begun[i] !== true;
  return { ...list, hits: hits.filter(mine), selected: selected.filter(mine) };
}

/** Mehrere Listen einer Notiz, die juengste zuerst, als eine auf deren Text: Jede Stelle steht darin, wie die juengste sie zeigte, die sie kennt. `null` ohne Liste. */
export function mergedLayers(layers: readonly Listed[]): Listed | null {
  const [own, ...older] = layers;
  if (own === undefined) return null;
  if (own.part === undefined) return own;
  const places = own.hits.map((hit, i) => ({ hit, on: own.selected[i] === true }));
  const parts = [own.part];
  const starts = new Set<number>();
  for (const { text, hits, selected, part } of older) {
    const shiftOf = shiftIn(text, own.text);
    hits.forEach((hit, i) => {
      const shift = shiftOf(hit.start, hit.end);
      if (shift === null || starts.has(hit.start + shift)) return;
      const moved = { ...hit, start: hit.start + shift, end: hit.end + shift };
      if (parts.some(([from, to]) => moved.start < to && from < moved.end)) return;
      starts.add(moved.start);
      places.push({ hit: moved, on: selected[i] === true });
    });
    const by = part === undefined ? null : shiftOf(part[0], part[1]);
    if (part !== undefined && by !== null) parts.push([part[0] + by, part[1] + by]);
  }
  places.sort((a, b) => a.hit.start - b.hit.start);
  return { text: own.text, hits: places.map(({ hit }) => hit), selected: places.map(({ on }) => on) };
}

/** Die gemerkte Liste einer Notiz als Listen fuer `carryLayers`: Eine verschwundene Zeile bleibt abgewaehlt, wenn sie wieder dasteht. */
export function layersOfKept(list: KeptList): Listed[] {
  const lines = [...(list.missed ?? [])];
  const starts = startsOf(lines);
  const gone: Listed = { text: lines.join("\n"), selected: lines.map(() => false),
    hits: lines.map((line, i) => ({ start: starts[i] ?? 0, end: (starts[i] ?? 0) + line.length, matched: line, replacement: line, line: i, lineStart: starts[i] ?? 0, before: line, after: line })) };
  return [list, ...(list.older ?? []), ...(lines.length > 0 ? [gone] : [])];
}

/** Die Liste `shown` loest die gemerkte derselben Notiz ab. Was in `before` abgewaehlt war und nicht mehr dasteht, wird weiter gesucht: Es kommt zu `missing`. */
export function relisted(before: KeptList | undefined, shown: KeptList, missing: Map<string, number>): KeptList {
  if (before === undefined || before.left === true) return shown;
  const lines = vanishedLines(before, [shown.text]).filter((line) => before.missed?.has(line) !== true);
  for (const line of lines) missing.set(line, Math.min(missing.get(line) ?? Infinity, before.at));
  const missed = stillMissed(before, lines, shown.text);
  return missed.size > 0 ? { ...shown, missed } : shown;
}

/** Steht in der gemerkten Liste (`chosenOf`) etwas, das die Person gewaehlt hat? */
export const hasChoice = ({ hits, older = [], missed }: KeptList): boolean => (missed?.size ?? 0) > 0 || [hits, ...older.map((list) => list.hits)].some((own) => own.length > 0);

/** Eine Notiz der neuen Vorschau. */
export type FreshNote = { path: string; text: string; hits: readonly Hit[] };

const carries = ({ text, written }: KeptList, now: string): boolean => text === now || written === now;

/**
 * Welche gemerkten Listen gehoeren zu einer Notiz? Ihre eigene, und allein die, wenn die Notiz noch deren Text traegt oder den, den der eigene Lauf geschrieben hat. Hat sie jetzt genau den Text
 * einer anderen, die ihn nicht mehr traegt, kann sie dorther gekommen sein (Sync tauscht zwei Notizen) oder nur gleich lauten (Tagesnotizen aus einer Vorlage): beide Listen gelten zusammen.
 * Ohne eigene Liste gilt die einer verschwundenen Notiz mit demselben Text, sonst die einer verschwundenen mit demselben Dateinamen (und dazu, was nur gleich lautete), zuletzt eine schon
 * uebernommene. `texts`: was ueber die Notizen von jetzt bekannt ist.
 */
function listsFor(kept: readonly KeptAt[], texts: ReadonlyMap<string, string>): (path: string, text: string) => readonly KeptAt[] {
  const own = new Map(kept.flatMap((entry) => (entry.gone || entry.unread === true ? [] : [[entry.path, entry] as const])));
  const [open, left] = [{ byText: new Map<string, KeptAt[]>(), byName: new Map<string, KeptAt[]>() }, { byText: new Map<string, KeptAt[]>(), byName: new Map<string, KeptAt[]>() }];
  const add = (to: Map<string, KeptAt[]>, key: string, entry: KeptAt): void => { const at = to.get(key); if (at) at.push(entry); else to.set(key, [entry]); };
  for (const entry of kept) {
    const { path, listed, gone, unread } = entry;
    const text = texts.get(path);
    if (unread === true || (!gone && (text === undefined || carries(listed, text)))) continue;
    const to = listed.left === true ? left : open;
    add(to.byText, listed.text, entry);
    if (listed.written !== undefined && listed.written !== listed.text) add(to.byText, listed.written, entry);
    if (gone) add(to.byName, baseName(path), entry);
  }
  return (path, text) => {
    const mine = own.get(path);
    const same = open.byText.get(text) ?? [];
    if (mine !== undefined && mine.listed.left !== true) return carries(mine.listed, text) ? [mine] : [mine, ...same.filter((entry) => entry !== mine)];
    if (same.some((entry) => entry.gone)) return same;
    const near = [...same, ...(open.byName.get(baseName(path)) ?? [])];
    if (near.length > 0) return near;
    return mine !== undefined ? [mine] : left.byText.get(text) ?? left.byName.get(baseName(path)) ?? [];
  };
}

/** Was eine neue Vorschau aus den gemerkten Listen bekommt. */
export type Carried = {
  /** Je Notiz ihre Haekchen, in der Reihenfolge der Notizen. */
  selected: boolean[][];
  /** Listen verschwundener Notizen, die eine andere uebernommen hat. Der Aufrufer setzt `left`, damit eine spaetere Wahl an der neuen Stelle nicht hinter die alte zurueckfaellt. */
  taken: Set<KeptList>;
  /** Die abgewaehlten Zeilen, die seit der letzten Vorschau aus ihrer Notiz verschwunden sind, je Liste nur beim ersten Mal. */
  vanished: Map<KeptList, string[]>;
  /** Die Zeilen, die weiter gesucht werden: `missing` und die neu verschwundenen. */
  missing: Map<string, number>;
  /** Welche davon in dieser Vorschau aufgetaucht sind. */
  found: Set<string>;
  /** Wie viele Treffer in einer offenen Aenderung liegen und deshalb ohne Haekchen dastehen. */
  inChange: number;
};

/**
 * Die Haekchen aller Notizen einer neuen Vorschau, aus den gemerkten Listen desselben Musters.
 *
 * Passt zu einer Notiz weder ihre eigene Liste noch die einer verschwundenen, ist sie neu und angehakt. Ausgenommen ist, was woanders abgewaehlt war und dort verschwunden ist, mit der ganzen Notiz
 * oder als Zeile: es kann hierher gezogen sein (umbenannt und zugleich geaendert, zusammengefuehrt, ausgeschnitten und eingefuegt). Das gilt auch in einer Notiz mit eigener Liste, dort aber nur fuer
 * Zeilen, die zuletzt nicht so dastanden, und nur in Notizen, die sich seither geaendert haben (`touched`): Eine unveraenderte kann nichts bekommen haben, auch wenn sie gleich lautet (Vorlagen).
 *
 * `missing`: je verschwundener Zeile (`plain`), seit wann sie weg sein kann. Sie wird gesucht, bis sie einmal aufgetaucht ist. `spared`: Diese Treffer beginnen ohne Haekchen und behalten eines nur,
 * wenn eine Liste es kennt.
 */
export function carryLists(kept: readonly KeptAt[], texts: ReadonlyMap<string, string>, notes: readonly FreshNote[], missing: ReadonlyMap<string, number> = new Map(), touched: (path: string, since: number) => boolean = () => true, spared: Spared = () => []): Carried {
  const listsOf = listsFor(kept, texts);
  const lists = notes.map((note) => listsOf(note.path, note.text));
  const heirs = new Map<KeptList, string[]>();
  lists.forEach((of, n) => { for (const { listed, gone } of of) if (gone) heirs.set(listed, [...(heirs.get(listed) ?? []), notes[n]?.text ?? ""]); });

  const vanished = new Map<KeptList, string[]>();
  const [open, unsure] = [new Map(missing), new Map<string, number>()];
  const miss = (to: Map<string, number>, lines: readonly string[], at: number): void => { for (const line of lines) to.set(line, Math.min(to.get(line) ?? Infinity, at)); };
  for (const { path, listed, gone, unread } of kept) {
    if (listed.left === true || listed.selected.every((on) => on)) continue;
    const text = unread === true ? undefined : texts.get(path);
    const now = gone ? heirs.get(listed) ?? [] : text === undefined ? null : [text];
    // Nicht gelesen (Abbruch, gerade umbenannt): Ob ihre Zeilen noch dort stehen, ist offen, und nur fuer diese Liste gelten sie als verschwunden.
    if (now === null) { miss(unsure, vanishedLines(listed, []), listed.at); continue; }
    if (now.some((other) => carries(listed, other))) continue;
    const lines = vanishedLines(listed, now).filter((line) => listed.missed?.has(line) !== true);
    if (lines.length > 0) vanished.set(listed, lines);
    miss(open, lines, listed.at);
  }

  const found = new Set<string>();
  let inChange = 0;
  const selected = notes.map(({ path, text, hits }, n) => {
    const of = lists[n] ?? [];
    const off = spared({ text, hits, selected: [] });
    const carried = of.map(({ listed }) => carryLayers([listed, ...(listed.older ?? [])], text, hits, spared, off).selected);
    if (of.length === 0) carried.push(hits.map((_, i) => off[i] !== true));
    const lines = linesOf(text, hits);
    const came = lines.map((line) => { const since = Math.min(open.get(line) ?? Infinity, unsure.get(line) ?? Infinity); return since !== Infinity && touched(path, since); });
    const moved = lines.map((line, i) => came[i] === true || of.some(({ listed }) => listed.missed?.has(line) === true));
    if (moved.includes(true)) {
      const before = of.map(({ listed }) => shiftIn(text, lastText(listed, text)));
      const stood = hits.map((hit, i) => moved[i] === true && before.some((shiftOf) => shiftOf(hit.start, hit.end) !== null));
      lines.forEach((line, i) => { if (came[i] === true && stood[i] !== true) found.add(line); });
      carried.push(hits.map((_, i) => moved[i] !== true || stood[i] === true));
    }
    const ticks = hits.map((_, i) => carried.every((on) => on[i] === true));
    inChange += ticks.filter((on, i) => !on && off[i] === true).length;
    return ticks;
  });
  return { selected, taken: new Set(heirs.keys()), vanished, missing: open, found, inChange };
}

/** Wie die Notiz einer Liste zuletzt lautete. Der Lauf kann zurueckgenommen sein: Traegt sie wieder den alten Text, gilt der. */
const lastText = ({ text, written, last }: KeptList, now: string): string => last ?? (now === text ? text : written ?? text);

/** Was die naechste Liste derselben Notiz von `before` weiter weiss: die verschwundenen Zeilen, die auch in `text` fehlen; `vanished`: die gerade gemeldeten. */
export function stillMissed(before: KeptList | undefined, vanished: readonly string[] | undefined, text: string): ReadonlySet<string> {
  const lines = [...(before?.missed ?? []), ...(vanished ?? [])];
  if (lines.length === 0) return new Set();
  const there = `\n${text.split("\n").map(plain).join("\n")}\n`;
  return new Set(lines.filter((line) => !there.includes(`\n${line}\n`)));
}

/** Die abgewaehlten Zeilen von `listed`, die in jedem der Texte `now` fehlen oder seltener dastehen als vorher; ohne Text (die Notiz ist weg) alle. */
function vanishedLines(listed: KeptList, now: readonly string[]): string[] {
  const { text, hits, selected } = afterRun(listed);
  const unticked = hits.filter((_, i) => selected[i] !== true);
  const was = countLines(text);
  const left = now.map((other) => ({ shiftOf: shiftIn(text, other), there: countLines(other) }));
  // Hat der eigene Lauf dieselbe Zeile an anderer Stelle geaendert, kann sie auch in der Fassung davor umziehen (Strg+Z).
  const before = linesOf(listed.text, listed.hits.filter((_, i) => listed.selected[i] !== true));
  return linesOf(text, unticked).flatMap((line, i) => {
    const hit = unticked[i];
    const gone = hit !== undefined && left.every(({ shiftOf, there }) => shiftOf(hit.start, hit.end) === null && line.split("\n").some((part) => (there.get(part) ?? 0) < (was.get(part) ?? 0)));
    return gone ? [...new Set([line, before[i] ?? line])] : [];
  });
}

function countLines(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of text.split("\n")) counts.set(plain(line), (counts.get(plain(line)) ?? 0) + 1);
  return counts;
}

/** Die Liste, wie der eigene Lauf sie hinterlassen hat: Die angehakten Stellen sind ersetzt, die uebrigen verschoben. Steht dort etwas anderes, gilt der Text der Vorschau. */
function afterRun({ text, hits, selected, written }: KeptList): Listed {
  if (written === undefined) return { text, hits, selected };
  const rest: Hit[] = [];
  let by = 0;
  hits.forEach((hit, i) => {
    if (selected[i] === true) by += hit.replacement.length - (hit.end - hit.start);
    else rest.push({ ...hit, start: hit.start + by, end: hit.end + by });
  });
  return rest.every(({ start, end, matched }) => written.slice(start, end) === matched) ? { text: written, hits: rest, selected: rest.map(() => false) } : { text, hits, selected };
}

/** Eine Zeile, wie sie beim Umziehen gleich bleibt: ohne Einrueckung, Zitatzeichen und Leerraum am Ende (auch „\r“). */
const plain = (line: string): string => line.replace(/^[\s>]+/, "").trimEnd();

/** Je Treffer die ganzen Zeilen, in denen er steht (`plain`). */
function linesOf(text: string, hits: readonly Hit[]): string[] {
  if (hits.length === 0) return [];
  const lines = text.split("\n");
  const starts = startsOf(lines);
  return hits.map(({ start, end }) => {
    const first = lineAt(starts, start);
    const last = lineAt(starts, end > start && text[end - 1] === "\n" ? end - 1 : end);
    return first === last ? plain(lines[first] ?? "") : lines.slice(first, last + 1).map(plain).join("\n");
  });
}
