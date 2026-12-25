// vendored from obsidian-kit@0.169.0, src/apps/transmute/core/model-run.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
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

/** Und so viele Notizen: gelesen wird meist aus dem Zwischenspeicher, ohne Pause fuer das Fenster. */
const BATCH_NOTES = 200;

/** Mehr Treffer hat ein Buendel nie: hoechstens einen je Zeichen und je Umbruch. Gemessen: 150.000 Treffer kosten beim Uebergeben 40 ms auf dem Fensterfaden. */
const BATCH_HITS = 2 * BATCH_CHARS + 1;

export type PatternRule = Pick<RuleDraft, "regex" | "flags">;
export type WorkerHost = Pick<RegexWorkerOptions, "makeWorker" | "timers">;
/** Wird `rule` auf `text` innerhalb von `timeoutMs` fertig? `"too-many"`: fertig, aber an der Trefferzahl abgebrochen, der Rest des Textes ist nicht geprueft. */
export type RunCheck = (rule: PatternRule, text: string, timeoutMs: number, maxHits?: number) => Promise<boolean | "too-many">;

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

type OwnProblemKey = "error.unchecked" | "error.tooSlowText";

/** Der Satz zu einem Problem: die Gruende des Kits und die zwei eigenen, „liess sich nicht pruefen“ und „auf diesem Text nicht fertig“ (der Satz des Kits spricht von der Probe auf kuenstlichen Zeilen). */
export function problemText(problem: RuleProblem, lang: "en" | "de", t?: (key: RuleProblemKey | OwnProblemKey, ...args: string[]) => string): string {
  const own = (key: OwnProblemKey, ...args: string[]): string => t?.(key, ...args) ?? args.reduce((text, arg, i) => text.replace(`{${i}}`, arg), TRANSMUTE_STRINGS[lang][key]);
  if (problem.kind === "unchecked") return own("error.unchecked");
  if (problem.kind === "too-slow" && problem.growth !== true) return own("error.tooSlowText", String(Math.round(problem.ms)), String(problem.longestLine));
  return ruleProblemText(problem, lang, t);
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
export async function runsInTime(rule: PatternRule, text: string, timeoutMs: number, host: WorkerHost = {}, onNoWorker?: () => void, maxHits = MAX_HITS): Promise<boolean | "too-many"> {
  // Der ganze Text, auch Zeilen ueber dem Deckel: dieselbe Pruefung gilt fuer Laeufe mit und ohne Deckel (CLI).
  const res = await matchInWorker(text, [{ source: rule.regex, flags: effectiveFlags(rule.flags) }], { timeoutMs, maxHits, perLine: !isMultilinePattern(rule), ...host });
  if (res.complete) return true;
  if (res.reason === "no-worker") { onNoWorker?.(); return false; }
  return res.reason === "too-many" ? "too-many" : false;
}

/** Was `provenReader` gelesen hat. */
export interface ProvenReader {
  /** Der Text, wenn das Muster auf ihm im Worker fertig wurde; sonst `null`, auch fuer eine nicht lesbare Notiz. */
  readonly read: (path: string) => Promise<string | null>;
  /** Jeder gelesene Text, auch einer, auf dem das Muster nicht fertig wurde: gerechnet wird nur auf dem, was geprobt wurde. */
  readonly seen: ReadonlyMap<string, string>;
  /** Die Notizen, auf denen das Muster nicht fertig wurde. */
  readonly slow: ReadonlySet<string>;
}

/**
 * Liest die Notizen eines Laufs und probt das Muster im Worker, erst kurz bevor der Lauf sie braucht: so zeigt der Lauf Fortschritt, und Abbrechen greift.
 * Zeilenweise Muster laufen gebuendelt; reisst ein Buendel die Frist, wird jede Notiz darin einzeln geprobt. Ein Muster ueber Zeilen laeuft je Notiz. `read` will die Reihenfolge von `paths`.
 */
export function provenReader(rule: PatternRule, paths: readonly string[], source: (path: string) => Promise<string | null>, check: RunCheck, timeoutMs: number, signal?: AbortSignal): ProvenReader {
  const seen = new Map<string, string>();
  const slow = new Set<string>();
  const proven = new Set<string>();
  /** Gelesen und, wenn im Buendel, geprobt; auch das, was nicht lesbar war. */
  const passed = new Set<string>();
  const joined = !isMultilinePattern(rule);
  let next = 0;

  /** Das naechste Buendel lesen und proben. Eine Notiz, die nicht mehr hineinpasst, beginnt das folgende. */
  const probeBundle = async (): Promise<void> => {
    const parts: string[] = [];
    const texts: string[] = [];
    for (let size = 0; next < paths.length && signal?.aborted !== true; next++) {
      const path = paths[next] ?? "";
      const text = seen.get(path) ?? await source(path);
      if (text === null) { passed.add(path); continue; }
      seen.set(path, text);
      if (parts.length > 0 && (!joined || parts.length === BATCH_NOTES || size + text.length > BATCH_CHARS)) break;
      passed.add(path);
      parts.push(path);
      texts.push(text);
      size += text.length;
    }
    if (parts.length < 2 || signal?.aborted === true) return;
    // Mit dem Deckel der Anzeige (`MAX_HITS`) braeche ein haeufiges Muster jedes Buendel ab, und jede Notiz bekaeme einen eigenen Worker.
    if ((await check(rule, texts.join("\n"), timeoutMs, BATCH_HITS)) === true) for (const path of parts) proven.add(path);
  };

  return {
    seen,
    slow,
    read: async (path) => {
      while (next < paths.length && !passed.has(path) && signal?.aborted !== true) await probeBundle();
      const text = seen.get(path);
      if (text === undefined || signal?.aborted === true) return null;
      if (proven.has(path)) return text;
      // Zu viele Treffer: das Muster ist fertig, und auf dem Fensterfaden endet es am selben Deckel.
      if ((await check(rule, text, timeoutMs)) !== false) return text;
      slow.add(path);
      return null;
    },
  };
}
