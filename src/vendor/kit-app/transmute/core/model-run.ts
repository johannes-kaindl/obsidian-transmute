// vendored from obsidian-kit@0.166.0, src/apps/transmute/core/model-run.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Sicherung fuer jedes Muster (getippt, Modell, Vorschlag, Bibliothek, Verlauf, CLI-Argument): Flags, Wachstumsprobe und ein Probelauf im Worker (Kit `regex-worker`), der nach der Frist
// beendet wird. Nur was dort fertig wird, laeuft danach auf dem Fensterfaden. Rein: kein `obsidian`-Import.
import { compileRule, effectiveFlags, isMultilinePattern } from "../../../kit/regex-compile";
import type { ProbeResult } from "../../../kit/regex-probe";
import { relaxedVariants, type ProbeFinding } from "../../../kit/regex-relax";
import { probeGrowthInWorker, type ProbeWorkerOptions } from "../../../kit/regex-probe-worker";
import { matchInWorker, type RegexWorkerOptions, type RegexWorkerResult, type WorkerPattern } from "../../../kit/regex-worker";
import { MAX_HITS } from "./settings";
import { ruleProblemText, type RuleProblemKey } from "../../../kit/regex-problem-text";
import { TRANSMUTE_STRINGS } from "../strings";
import type { RuleDraft, RuleProblem } from "./types";

/** Laengste Zeile der Wachstumsprobe und der Deckel fuer das Rechnen ohne Beweis; eine laengere beendet dort den Lauf wie ein gerissenes Zeitbudget. */
export const MODEL_LINE_CHARS = 4000;

/** Flags, die das Modell nennen darf (`g` ist ohnehin gesetzt). */
export const MODEL_FLAGS = /^[gimsu]*$/;

/** Ein Probelauf ueber mehrere Notizen fasst so viele Zeichen in einen Worker zusammen. */
const BATCH_CHARS = 200_000;

export type PatternRule = Pick<RuleDraft, "regex" | "flags">;
export type WorkerHost = Pick<RegexWorkerOptions, "makeWorker" | "timers">;
/** Wird `rule` auf `text` innerhalb von `timeoutMs` fertig? `"too-many"`: fertig, aber an der Trefferzahl abgebrochen, der Rest des Textes ist nicht geprueft. */
export type RunCheck = (rule: PatternRule, text: string, timeoutMs: number) => Promise<boolean | "too-many">;

/** Zeilendeckel, nur noch dort, wo ohne Beweis gerechnet wird (`StepOptions.proven` fehlt): auf einem Text, auf dem das Muster im Worker fertig wurde, gibt es keinen. Ein Muster ueber Zeilen traefe mit ihm die ganze Notiz. */
export const lineCap = (rule: PatternRule): { maxLineChars?: number } =>
  !isMultilinePattern(rule) ? { maxLineChars: MODEL_LINE_CHARS } : {};

/** Frist der Wachstumsprobe im Worker, Start und Nachrichten eingerechnet. */
const GROWTH_TIMEOUT_MS = 5000;

export type GrowthCheck = (rule: PatternRule) => Promise<ProbeResult | "no-worker">;

/** Die Wachstumsprobe mit dem Zeilendeckel der Modellmuster, im Worker (Kit `regex-probe-worker`): auf dem Fensterfaden hielt sie das Fenster bis zu einer Sekunde an.
 *  `"no-worker"` heisst abgelehnt, ohne Rueckfall auf den Fensterfaden. Ein Muster mit Syntaxfehler geht durch (das meldet `compileRule`). */
export const growthCheck = (rule: PatternRule, host: Pick<ProbeWorkerOptions, "makeWorker" | "timers"> = {}): Promise<ProbeResult | "no-worker"> =>
  probeGrowthInWorker(rule, { timeoutMs: GROWTH_TIMEOUT_MS, maxLineChars: MODEL_LINE_CHARS, ...host });

/** Der Satz zu einem Problem: die Gruende des Kits und der eigene „liess sich nicht pruefen“. */
export function problemText(problem: RuleProblem, lang: "en" | "de", t?: (key: RuleProblemKey | "error.unchecked", ...args: string[]) => string): string {
  if (problem.kind !== "unchecked") return ruleProblemText(problem, lang, t);
  return t?.("error.unchecked") ?? TRANSMUTE_STRINGS[lang]["error.unchecked"];
}

export type MatchRun = (text: string, patterns: readonly WorkerPattern[], opts: RegexWorkerOptions) => Promise<RegexWorkerResult>;

/** Warum trifft das nicht? Jede gelockerte Fassung (code-kit `relaxedVariants`) laeuft im Worker, mit demselben Zeitbudget, nie auf dem Fensterfaden: sie kann entgleisen, wo das Muster selbst es nicht tut.
 *  Eine, die nicht fertig wird, faellt weg; `complete: false` sagt dann, dass „kein Befund“ nichts beweist. Eine, die der Guard ablehnt, meldet nichts. */
export async function relaxedFindings(rule: RuleDraft, text: string, timeoutMs: number, match: MatchRun = matchInWorker): Promise<{ findings: ProbeFinding[]; complete: boolean }> {
  const findings: ProbeFinding[] = [];
  let complete = true;
  for (const { kind, rule: variant } of relaxedVariants(rule)) {
    if (!compileRule(variant).ok) continue;
    const res = await match(text, [{ source: variant.regex, flags: effectiveFlags(variant.flags) }], { timeoutMs, maxHits: MAX_HITS, perLine: !isMultilinePattern(variant) });
    if (res.complete) {
      const at = res.matches[0]?.start;
      if (at !== undefined) findings.push({ kind, line: text.slice(0, at).split("\n").length - 1 });
    } else if (res.reason === "too-many") findings.push({ kind, line: null });
    else complete = false;
  }
  return { findings, complete };
}

/**
 * Bei Fristablauf oder Fehler `false`: kein Rueckfall auf den Fensterfaden. Laesst sich gar kein Worker starten, ebenfalls `false`, und `onNoWorker` sagt es.
 */
export async function runsInTime(rule: PatternRule, text: string, timeoutMs: number, host: WorkerHost = {}, onNoWorker?: () => void): Promise<boolean | "too-many"> {
  // Der ganze Text, auch Zeilen ueber dem Deckel: dieselbe Pruefung gilt fuer Laeufe mit und ohne Deckel (CLI).
  const res = await matchInWorker(text, [{ source: rule.regex, flags: effectiveFlags(rule.flags) }], { timeoutMs, maxHits: MAX_HITS, perLine: !isMultilinePattern(rule), ...host });
  if (res.complete) return true;
  if (res.reason === "no-worker") { onNoWorker?.(); return false; }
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
