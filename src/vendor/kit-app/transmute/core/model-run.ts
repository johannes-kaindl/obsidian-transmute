// vendored from obsidian-kit@0.164.4, src/apps/transmute/core/model-run.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Sicherung fuer Muster, fuer die niemand buergt (Modell, Diagnose-Vorschlag, CLI-Argument): Flags, Zeilendeckel, Wachstumsprobe und ein Probelauf im Worker (Kit `regex-worker`), der nach der Frist
// beendet wird. Nur was dort fertig wird, laeuft danach auf dem Fensterfaden. Rein: kein `obsidian`-Import.
import { effectiveFlags, isMultilinePattern } from "../../../kit/regex-compile";
import { probeGrowth, type ProbeResult } from "../../../kit/regex-probe";
import { matchInWorker, type RegexWorkerOptions } from "../../../kit/regex-worker";
import { MAX_HITS } from "./settings";
import type { RuleDraft, Version } from "./types";

/** Laengste Zeile, auf der ein Modellmuster laeuft; eine laengere beendet den Lauf wie ein gerissenes Zeitbudget. */
export const MODEL_LINE_CHARS = 4000;

/** Flags, die das Modell nennen darf (`g` ist ohnehin gesetzt). */
export const MODEL_FLAGS = /^[gimsu]*$/;

/** Ein Probelauf ueber mehrere Notizen fasst so viele Zeichen in einen Worker zusammen. */
const BATCH_CHARS = 200_000;

export type PatternRule = Pick<RuleDraft, "regex" | "flags">;
export type WorkerHost = Pick<RegexWorkerOptions, "makeWorker" | "timers">;
/** Wird `rule` auf `text` innerhalb von `timeoutMs` fertig? `"too-many"`: fertig, aber an der Trefferzahl abgebrochen, der Rest des Textes ist nicht geprueft. */
export type RunCheck = (rule: PatternRule, text: string, timeoutMs: number) => Promise<boolean | "too-many">;

/** Stammt das Muster von jemandem, fuer den niemand buergt (Modell, Vorschlag, Bibliothek, Verlauf)? Ohne Angabe entscheidet die Quelle. */
export const isGuarded = (version: Pick<Version, "source" | "guarded">): boolean => version.guarded ?? version.source !== "manual";

/** Zeilendeckel fuer solche Muster. Ein Muster ueber Zeilen traefe mit ihm die ganze Notiz: es bekommt ihn nur ohne Worker, sonst hat der Probelauf den Text geprueft. */
export const lineCap = (guarded: boolean, rule: PatternRule, noWorker: boolean): { maxLineChars?: number } =>
  guarded && (noWorker || !isMultilinePattern(rule)) ? { maxLineChars: MODEL_LINE_CHARS } : {};

/** `probeGrowth` mit dem Zeilendeckel der Modellmuster; ein Muster mit Syntaxfehler geht durch (das meldet `compileRule`). Die Uhr ist die echte, nicht die injizierte der Zeitbudgets: mit
 *  einer stehenden Uhr liefe die Probe eines polynomiellen Musters bis zur laengsten Zeile. */
export const growthProbe = (rule: PatternRule, now: () => number = () => Date.now()): ProbeResult => probeGrowth(rule, { now, maxLineChars: MODEL_LINE_CHARS });

/**
 * Bei Fristablauf oder Fehler `false`: kein Rueckfall auf den Fensterfaden. Laesst sich gar kein Worker starten, bleibt nur die Wachstumsprobe und der Zeilendeckel: `true`, und `onNoWorker` sagt es.
 */
export async function runsInTime(rule: PatternRule, text: string, timeoutMs: number, host: WorkerHost = {}, onNoWorker?: () => void): Promise<boolean | "too-many"> {
  // Der ganze Text, auch Zeilen ueber dem Deckel: dieselbe Pruefung gilt fuer Laeufe mit und ohne Deckel (CLI).
  const res = await matchInWorker(text, [{ source: rule.regex, flags: effectiveFlags(rule.flags) }], { timeoutMs, maxHits: MAX_HITS, perLine: !isMultilinePattern(rule), ...host });
  if (res.complete) return true;
  if (res.reason === "no-worker") { onNoWorker?.(); return true; }
  return res.reason === "too-many" ? "too-many" : false;
}

/**
 * Die Notizen, auf denen das Muster nicht fertig wird. Zeilenweise Muster laufen gebuendelt; reisst ein Buendel die Frist, wird jede Notiz darin einzeln geprueft.
 * Ein Muster ueber Zeilen laeuft je Notiz. `seen` bekommt die gelesenen Texte: gerechnet wird danach nur auf dem, was geprobt wurde.
 */
export async function slowNotes(rule: PatternRule, paths: readonly string[], read: (path: string) => Promise<string | null>, check: RunCheck, timeoutMs: number, signal?: AbortSignal, seen?: Map<string, string>): Promise<Set<string>> {
  const slow = new Set<string>();
  const joined = !isMultilinePattern(rule);
  let batch: { path: string; text: string }[] = [];
  let size = 0;
  const flush = async (): Promise<void> => {
    const parts = batch;
    batch = [];
    size = 0;
    if (parts.length === 0) return;
    const whole = await check(rule, parts.map((p) => p.text).join("\n"), timeoutMs);
    // Zu viele Treffer brechen den Lauf ab: die Notizen dahinter liefen nie.
    if (whole === true || (whole === "too-many" && parts.length === 1)) return;
    for (const part of parts) {
      if (signal?.aborted === true) return;
      if (parts.length === 1 || !(await check(rule, part.text, timeoutMs))) slow.add(part.path);
    }
  };
  for (const path of paths) {
    if (signal?.aborted === true) return slow;
    const text = await read(path);
    if (text === null) continue;
    seen?.set(path, text);
    batch.push({ path, text });
    size += text.length;
    if (!joined || size >= BATCH_CHARS) await flush();
  }
  await flush();
  return slow;
}
