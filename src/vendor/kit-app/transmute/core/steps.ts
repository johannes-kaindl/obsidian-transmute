// vendored from obsidian-kit@0.178.0, src/apps/transmute/core/steps.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die Schritte des Nachschaerf-Workflows als reine Funktionen auf den Runden (`Rounds<Version>`): Regel erzeugen und nachschaerfen (eine Rueckfrage bei ungueltiger Antwort), Handregel, Risiko-Quittung,
// Haken, Diagnose und deren Reparaturvorschlag. Der Halter des Auftrags-Fensters traegt die Runden selbst; `TransmuteSession` (`./session`, Befehle am CLI) ist die duenne Huelle darueber.
//
// Notiztext, der zum Modell geht, ist die **Modellfassung** (`modelText`, offene Aenderungsmarken in abgelehnter Form, code-kit `pure/machine-read`); Treffer, Pruefen und Schreiben rechnen am rohen `text`.
// Fehlt `modelText`, gilt `text`.
import { carryLayers, covers, hitsWithin, listedWithin, mergedLayers, sameMatches, type Listed, type Spared, type Within } from "./anchor";
import { growthCheck, lineCap, MODEL_FLAGS, relaxedFindings, type GrowthCheck, type MatchRun, type PatternRule, type RunCheck } from "./model-run";
import { askUntilValid } from "../../../kit/answer-retry";
import { activeRound, pushRound, refineBase, EMPTY_ROUNDS, type Rounds } from "../../../kit/rounds";
import { buildDiagnosePrompt, buildInitialPrompt, buildRefinePrompt, RETRY_INSTRUCTION, sampleForPrompt } from "./llm/prompt";
import { parseDiagnoseResponse, parseRuleResponse } from "./llm/response";
import type { CompleteResult } from "./llm/client";
import { parseCritic } from "../../../kit/critic-markup";
import { frontmatterEnd } from "../../../kit/critic-review";
import { compileRule } from "../../../kit/regex-compile";
import { evaluate, type EvalOptions, type EvalResult } from "../../../kit/regex-evaluate";
import { writtenIn, wrote } from "./rule-origin";
import type { ChatMessage, Diagnosis, Hit, Round, RuleDraft, RuleProblem, Version } from "./types";

/** `unproven`: das Muster lief auf diesem Text noch nicht im Worker, deshalb wurde nicht gerechnet. */
export type Revalidation = { kind: "ok"; hits: Hit[] } | { kind: "changed" } | { kind: "unproven" };

/** Der Text, an dem ein Schritt rechnet (`text`), und die Fassung, die das Modell lesen darf (`modelText`, Standard `text`). */
export type StepInput = { text: string; modelText?: string; target?: string };

export type StepFailure = { ok: false; messageKey: string; args: string[]; raw: string | null };
export type RuleOutcome = { ok: true; rounds: Rounds<Version> } | StepFailure;

/** Zwei Aufrufarten gehen durch denselben Port und sind ohne dieses Feld nicht
 *  unterscheidbar (llm-lab-Task „llm-lab als Konsument anschliessen" — dieselbe
 *  Fehlerklasse, an der `systemPromptHash` in llm-lab gescheitert ist). */
export type CompleteFeature = "rule:apply" | "rule:diagnose";

export type StepDeps = {
  /** turnId wird HIER durchgereicht statt am Ergebnis abgelesen zu werden — nur so kennt
   *  die Implementierung (llm-lab-Meldung) ihn zum Zeitpunkt des Aufrufs. */
  complete(messages: ChatMessage[], feature: CompleteFeature, turnId: string): Promise<CompleteResult>;
  now(): number;
  /** Ein Turn je Nutzer-Handlung (neuer Stand) — die Diagnose eines Standes teilt sich
   *  dessen turnId, statt eine eigene zu ziehen. */
  newTurnId(): string;
  /** Probelauf im Worker fuer Muster vom Modell (`runsInTime`); ohne ihn entfaellt er. */
  inTime?: RunCheck;
  /** Wachstumsprobe; ohne Angabe im Worker (`growthCheck`). */
  growth?: GrowthCheck;
  /** Lauf der gelockerten Fassungen in der Diagnose; ohne Angabe `matchInWorker`. */
  match?: MatchRun;
};

export type StepOptions = {
  /** Eigener Systemprompt der Regel-Erzeugung; fehlt oder leer: der mitgelieferte. */
  systemPrompt?: string;
  /** Eigener Systemprompt der Diagnose; fehlt oder leer: der mitgelieferte. */
  diagnosePrompt?: string;
  sampleChars: number;
  budgetMs: number;
  maxHits: number;
  /** Der Text der Runden ist ein Ausschnitt einer Notiz (Bereich „Auswahl“), und zwar dieser; ohne Angabe ist er die ganze Notiz. Daran haengen nur die Haekchen. */
  within?: Within;
  /** Ein Treffer in einer offenen Aenderungsmarke der Notiz ist nicht von selbst angehakt („In der Notiz pruefen“): Die Marke traegt den alten Text noch, ein zweites Anwenden ersetzte ihn darin, und
   *  Ablehnen holte ihn nicht zurueck. */
  spareMarks?: boolean;
  /** Ist dieses Muster auf genau diesem Text im Worker fertig geworden? Dann rechnet `runPattern` ohne Zeilendeckel; fehlt die Angabe, rechnet es direkt, mit Deckel. */
  proven?: (rule: PatternRule, text: string) => boolean;
};

type Attempt =
  | { ok: true; draft: RuleDraft; reasoning: string | null; truncated: boolean }
  /** `retry`: ob die Rueckfrage an das Modell Sinn hat. Eine ungueltige Antwort ja; ein Endpunktfehler, eine leere
   *  abgeschnittene Antwort oder ein Kurzbefehl-Fehler nein — ein zweiter Aufruf aendert Serverzustand und Grenze nicht. */
  | { ok: false; messageKey: string; args: string[]; raw: string | null; problem: string; retry: boolean };

/** Wird aus `ask` geworfen, wenn die Rueckfrage nichts bringt; `askUntilValid` wiederholt nur ungueltige Antworten. */
class NotRetried extends Error {}

/** Der Stand an `index`. Ein Index neben der Liste ist ein Programmfehler und wirft, statt still nichts zu tun. */
export function versionAt(versions: readonly Version[], index: number): Version {
  const version = versions[index];
  if (version === undefined) throw new Error(`no version at index ${index}`);
  return version;
}

function problemToError(problem: RuleProblem): { messageKey: string; args: string[] } {
  if (problem.kind === "unchecked") return { messageKey: "error.unchecked", args: [] };
  switch (problem.kind) {
    case "syntax":
      return { messageKey: "error.syntax", args: [problem.message] };
    case "flags":
      return { messageKey: "error.flags", args: [problem.message] };
    case "risky":
      return { messageKey: `risk.${problem.rule}`, args: [] };
    case "too-many":
      return { messageKey: "error.tooMany", args: [String(problem.limit)] };
    case "too-slow":
      return {
        messageKey: "error.tooSlow",
        args: [String(problem.sampleChars), String(problem.ms), String(problem.longestLine)],
      };
  }
}

const evalOptions = (deps: Pick<StepDeps, "now">, options: StepOptions, rule: PatternRule): EvalOptions =>
  ({ budgetMs: options.budgetMs, maxHits: options.maxHits, now: () => deps.now(), ...(options.proven === undefined ? lineCap(rule) : {}) });

/** Die aktive Runde durch `next` ersetzen. */
const replaceAt = (rounds: Rounds<Version>, index: number, next: Version): Rounds<Version> => ({ rounds: rounds.rounds.map((v, i) => (i === index ? next : v)), active: rounds.active });

const emptyVersion = (source: Version["source"], rule: RuleDraft, turnId: string): Version => ({
  instruction: "", rule, hits: [], selected: [], timedOutAtLine: null, source, riskAccepted: null, problem: null, reasoning: null, truncated: false, diagnosis: null, turnId,
});

/**
 * Die Vorschau ohne Modell oeffnen: ein leerer Stand, in den getippt werden kann. Ausgefuehrt wird
 * nichts, ein leeres Muster ist gueltig und traefe den Leerstring an jeder Position.
 */
export function manualRounds(deps: Pick<StepDeps, "newTurnId">): Rounds<Version> {
  return pushRound<Version>(EMPTY_ROUNDS, emptyVersion("manual", { regex: "", flags: "", replacement: "", explanation: "" }, deps.newTurnId()));
}

/**
 * Die einzige Stelle, durch die ein Muster einer Runde auf den Fensterfaden geht: nur auf einem Text, auf dem es im Worker fertig wurde
 * (`options.proven`), ein getipptes wie jedes andere; sonst `null`: keine Treffer. Wachstumsprobe und Probelauf faehrt der Halter im Worker, nie diese Stelle.
 */
function runPattern(rule: RuleDraft, allowRisky: boolean, text: string, deps: Pick<StepDeps, "now">, options: StepOptions): EvalResult | null {
  const unproven = rule.regex !== "" && options.proven !== undefined && compileRule(rule, { allowRisky }).ok && !options.proven(rule, text);
  if (unproven) return null;
  return evaluate(rule, text, allowRisky, evalOptions(deps, options, rule));
}

/** Die Runde ohne ihre Liste: die Haekchen gehoeren zu einem anderen Muster. */
const withoutHits = ({ carried: _, picked: __, ...version }: Version): Version => ({ ...version, hits: [], selected: [] });

/** Die Runde als „zu langsam“: nicht gerechnet, nicht anwendbar, bis das Muster geaendert wird. */
export const tooSlowVersion = (version: Version, probe: { ms: number; sampleChars: number; longestLine: number }, growth = false): Version => ({
  ...version, riskAccepted: null, hits: [], selected: [], timedOutAtLine: null,
  problem: { kind: "too-slow", ms: probe.ms, sampleChars: probe.sampleChars, longestLine: probe.longestLine, ...(growth ? { growth } : {}) },
});

/** Die Runde als „nicht pruefbar“ (kein Worker): abgelehnt wie „zu langsam“. */
export const uncheckedVersion = (version: Version): Version => ({ ...version, riskAccepted: null, hits: [], selected: [], timedOutAtLine: null, problem: { kind: "unchecked" } });

/** Ein gespeichertes Muster als neue Handrunde hinter die vorhandenen (Verlauf bleibt). Gerechnet wird erst nach den Proben im Worker: die Runde steht wartend da. */
export function presetRounds(rounds: Rounds<Version>, patch: Partial<RuleDraft>, text: string, deps: Pick<StepDeps, "now" | "newTurnId">, options: StepOptions, byModel = false): Rounds<Version> {
  const rule: RuleDraft = { regex: "", flags: "", replacement: "", explanation: "", ...patch };
  // Die Bibliothek kann Muster tragen, die nie eine Probe gesehen haben (in den Einstellungen getippt, per Sync gekommen). Riskante gehen ihren Weg ueber die Quittung.
  const version: Version = { ...emptyVersion("manual", rule, deps.newTurnId()), written: wrote([], rule.replacement, !byModel) };
  // Was nicht kompiliert oder riskant ist, laeuft nicht: es bekommt gleich sein Problem.
  const waits = rule.regex !== "" && compileRule(rule).ok;
  return pushRound(rounds, waits ? { ...version, pending: true } : evaluateVersion(version, text, deps, options));
}

/**
 * Einen Stand gegen den Text neu rechnen.
 *
 * Die Risiko-Quittung ueberlebt nur, solange das Muster dasselbe bleibt: eine Freigabe
 * fuer (a+)+b sagt nichts ueber (a+)+bc.
 *
 * Was abgewaehlt war, bleibt es (`carryLayers`): die bisherigen Treffer gehoeren zu demselben Muster und stehen auf `listedOn` (Standard: `text`), als Ausschnitt in `was`. Wer das Muster wechselt, raeumt sie vorher weg.
 */
export function evaluateVersion(version: Version, text: string, deps: Pick<StepDeps, "now">, options: StepOptions, listedOn = text, was: Within | undefined = options.within): Version {
  const riskAccepted = version.riskAccepted === version.rule.regex ? version.riskAccepted : null;

  const { carried: _carried, picked: _picked, ...rest } = version;
  const spared = sparedIn(options);
  const before = layersBefore(version, listedOn, was, spared);
  const keep = before.length === 0 ? {} : { carried: before };
  const ready: Version = version.pending === true ? { ...rest, pending: false } : rest;
  if (version.rule.regex.length === 0) {
    return { ...ready, riskAccepted, hits: [], selected: [], timedOutAtLine: null, problem: null };
  }

  const res = runPattern(version.rule, riskAccepted !== null, text, deps, options);
  // `picked` galt der Liste von eben; die steht jetzt vorn in `carried`.
  if (res === null) return { ...rest, ...keep, pending: true, riskAccepted, hits: [], selected: [], timedOutAtLine: null, problem: null };
  if (res.kind !== "ok") {
    return { ...ready, ...keep, riskAccepted, hits: [], selected: [], timedOutAtLine: null, problem: res };
  }
  const [note, hits] = [options.within?.full ?? text, hitsWithin(options.within, res.hits)];
  const { selected, whole } = carryLayers(before, note, hits, spared);
  return { ...ready, ...(whole ? {} : keep), riskAccepted, hits: res.hits, selected, timedOutAtLine: res.timedOutAtLine, problem: null };
}

/** Die Listen, aus denen die naechste Berechnung einer Runde ihre Haekchen nimmt; ihre Treffer stehen auf `text`, als Ausschnitt in `within`. */
export function layersBefore({ carried = [], picked, hits, selected }: Version, text: string, within: Within | undefined, spared: Spared): readonly Listed[] {
  return carried.length > 0 && picked === undefined ? carried : layersOf(listedWithin(text, within, hits, selected), picked === "part" ? carried : [], spared);
}

/**
 * Die Listen, aus denen eine Neuberechnung ihre Haekchen nimmt, wenn zuletzt `own` gezeigt war. Wer selbst waehlt, hat die gezeigte Liste gesehen: Eine uebernommene gilt danach nicht mehr. Nur wenn
 * `own` ein Ausschnitt der Notiz war, stand der Rest nicht da: `around` sind dann die uebernommenen, sie gelten fuer ihn weiter. Leer: Nichts ist abgewaehlt, und nichts, was ohne Haekchen begann
 * (`spared`), ist selbst angehakt.
 */
function layersOf(own: Listed, around: readonly Listed[], spared: Spared): Listed[] {
  const layers = [own, ...around.filter((layer) => !covers(own, layer))];
  return layers.some((layer) => layer.selected.some((on) => !on) || spared(layer).includes(true)) ? layers : [];
}

/** Was eine Runde zuletzt von der ganzen Notiz zeigte; ausserhalb eines Ausschnitts gilt, was davor uebernommen war (`older`). `null`: Sie hat noch nichts gezeigt. */
export function shownList(version: Version, text: string, within: Within | undefined): (Listed & { older?: readonly Listed[] }) | null {
  const { carried = [] } = version;
  const layers = version.pending === true || version.problem !== null ? carried : [listedWithin(text, within, version.hits, version.selected), ...carried];
  const shown = mergedLayers(layers);
  return shown === null || layers[0]?.part === undefined ? shown : { ...shown, older: layers.slice(1) };
}

/** Je Treffer einer Liste: Beginnt er ohne Haekchen, weil er in einer offenen Aenderung liegt (`StepOptions.spareMarks`)? */
export const sparedIn = (options: Pick<StepOptions, "spareMarks">): Spared => ({ text, hits }) => (options.spareMarks === true ? inOpenChange(text, hits) : []);

/** Je Treffer: Liegt er in einer offenen Aenderung (CriticMarkup) der Notiz? */
function inOpenChange(note: string, hits: readonly Hit[]): boolean[] {
  if (hits.length === 0 || !note.includes("{")) return [];
  const head = frontmatterEnd(note);
  const marks = parseCritic(note.slice(head), { skipFrontmatter: false }).marks.filter(({ kind }) => kind !== "comment" && kind !== "highlight");
  // Beide Listen laufen aufsteigend, also reicht ein Zeiger.
  let next = 0;
  return hits.map((hit) => {
    while (head + (marks[next]?.end ?? Infinity) <= hit.start) next++;
    return head + (marks[next]?.start ?? Infinity) < hit.end;
  });
}

/**
 * Die Regel der aktiven Runde von Hand aendern.
 *
 * Ein Handstand wird an Ort und Stelle geaendert; eine Modellregel bekommt EINEN neuen
 * Stand angehaengt. So bleibt der Modellstand zurueckwaehlbar, ohne dass die Liste beim
 * Tippen zuwaechst. Ohne Runde kommt dasselbe Objekt zurueck.
 */
export function editRounds(rounds: Rounds<Version>, patch: Partial<RuleDraft>, text: string, deps: Pick<StepDeps, "now" | "newTurnId">, options: StepOptions): Rounds<Version> {
  const shown = activeRound(rounds);
  if (shown === null) return rounds;
  const sameRegex = (patch.regex ?? shown.rule.regex) === shown.rule.regex;
  const written = wrote(writtenIn(shown), patch.replacement ?? shown.rule.replacement, true);
  // Ein anderes Muster ist eine neue Liste; eine andere Ersetzung laesst die Haekchen stehen.
  const active = sameRegex && (patch.flags ?? shown.rule.flags) === shown.rule.flags ? shown : withoutHits(shown);
  // Ein abgelehntes oder noch ungeprueftes Muster laeuft erst wieder, wenn es geaendert ist (die Probe nimmt geaenderte Flags selbst mit).
  if ((active.problem?.kind === "too-slow" || active.pending === true) && sameRegex) return replaceAt(rounds, rounds.active, { ...active, written, rule: { ...active.rule, ...patch } });
  // Erklaerung und Diagnose beschreiben das Muster davor und fallen weg; der Stand im Verlauf behaelt seine.
  const typed = active.typed === true || !sameRegex;
  const next = evaluateVersion({ ...active, written, typed, source: "manual", pending: false, rule: { ...active.rule, ...patch, explanation: "" }, diagnosis: null }, text, deps, options);
  if (active.source === "manual") return replaceAt(rounds, rounds.active, next);
  // Ein neu angehaengter Stand ist eine eigene Nutzer-Handlung und bekommt eine eigene turnId; die Anweisung bleibt leer, die Beschriftung kommt aus `source`.
  return pushRound(rounds, { ...next, instruction: "", reasoning: null, truncated: false, diagnosis: null, turnId: deps.newTurnId() });
}

/** Darf diese Runde die Wachstumsprobe abwaehlen? Nur ein getipptes Muster, das allein an ihr gescheitert ist. */
export const growthOverridable = (version: Version): boolean =>
  version.typed === true && version.problem?.kind === "too-slow" && version.problem.growth === true && compileRule(version.rule).ok;

/**
 * „Trotzdem ausfuehren“ fuer genau das Muster der aktiven Runde: die Risiko-Warnung quittieren oder (`growthOverridable`) die Wachstumsprobe abwaehlen.
 * Hier wird nicht gemessen: ein laufender Match auf dem Fensterfaden ist nicht abbrechbar. Die Proben faehrt der Halter im Worker (`options.proven`).
 */
export function acceptRiskRounds(rounds: Rounds<Version>, text: string, deps: Pick<StepDeps, "now">, options: StepOptions): Rounds<Version> {
  const active = activeRound(rounds);
  if (active === null) return rounds;
  const accepted: Version = growthOverridable(active)
    ? { ...active, growthAccepted: active.rule.regex, problem: null }
    : { ...active, riskAccepted: active.rule.regex };
  return replaceAt(rounds, rounds.active, evaluateVersion(accepted, text, deps, options));
}

/** Haekchen gehoeren zur aktiven Runde, nicht zur Sitzung. Was mit einer uebernommenen Liste geschieht, entscheidet die naechste Berechnung (`layersOf`). */
const withSelection = (rounds: Rounds<Version>, part: boolean, next: (selected: boolean[]) => boolean[]): Rounds<Version> => {
  const active = activeRound(rounds);
  if (active === null) return rounds;
  return replaceAt(rounds, rounds.active, { ...active, ...(active.carried === undefined ? {} : { picked: part ? "part" as const : "all" as const }), selected: next(active.selected) });
};

/** `part`: Gezeigt ist nur ein Ausschnitt der Notiz. */
export function toggleRound(rounds: Rounds<Version>, index: number, part = false): Rounds<Version> {
  return withSelection(rounds, part, (selected) => selected.map((on, i) => (i === index ? !on : on)));
}

/** `part`: wie bei `toggleRound`. */
export function selectAllRound(rounds: Rounds<Version>, value: boolean, part = false): Rounds<Version> {
  return withSelection(rounds, part, (selected) => selected.map(() => value));
}

/**
 * Treffer gegen den aktuellen Text neu berechnen, statt auf alte Positionen zu vertrauen.
 *
 * Positionen altern schnell: schon ein Linter, der beim Speichern `updated:` ins
 * Frontmatter schreibt, verschiebt alles dahinter. Geprueft wird nur, ob **dieselben
 * Ersetzungen** herauskommen wie in der Vorschau auf `listedOn`; sonst lieber gar nichts schreiben.
 */
export function revalidateVersion(version: Version, listedOn: string, text: string, deps: Pick<StepDeps, "now">, options: StepOptions): Revalidation {
  // Dieselbe Freigabe wie in der Vorschau: ein quittiertes Muster laesst sich auch anwenden.
  const res = runPattern(version.rule, version.riskAccepted === version.rule.regex, text, deps, options);
  if (res === null) return { kind: "unproven" };
  if (res.kind !== "ok") return { kind: "changed" };
  if (!sameMatches(listedOn, version.hits, text, res.hits)) return { kind: "changed" };
  return { kind: "ok", hits: res.hits };
}

/** Eine neue Regel aus der Anweisung; die neue Runde ist die einzige. */
export function generateRule(instruction: string, input: StepInput, deps: StepDeps, options: StepOptions): Promise<RuleOutcome> {
  const sample = sampleForPrompt(input.modelText ?? input.text, options.sampleChars);
  return runRule(EMPTY_ROUNDS, instruction, buildInitialPrompt(instruction, sample, input.target ?? "", undefined, options.systemPrompt), input, deps, options);
}

/**
 * Nachschaerfen baut auf der **aktiven** Runde auf, nicht zwingend auf der letzten; die spaeteren
 * bleiben stehen. Die Treffer im Prompt kommen aus der Modellfassung, sonst stuende Vorschlagstext darin.
 */
export async function refineRule(rounds: Rounds<Version>, refinement: string, input: StepInput, deps: StepDeps, options: StepOptions): Promise<RuleOutcome> {
  const modelText = input.modelText ?? input.text;
  const sample = sampleForPrompt(modelText, options.sampleChars);
  const at = refineBase(rounds);
  const base: Round[] = (at === null ? [] : rounds.rounds.slice(0, at + 1)).map((v) => ({ instruction: v.instruction, draft: v.rule, source: v.source }));
  const hits = await promptHits(activeRound(rounds), input.text, modelText, deps, options);
  return runRule(rounds, refinement, buildRefinePrompt(base, refinement, hits, sample, input.target ?? "", undefined, options.systemPrompt), input, deps, options);
}

/** Die Treffer der aktiven Runde in der Modellfassung; ein abgelehntes oder wartendes Muster hat keine, gerechnet wird dort erst nach der Probe. */
async function promptHits(active: Version | null, text: string, modelText: string, deps: StepDeps, options: StepOptions): Promise<Hit[]> {
  if (active === null || active.problem !== null || active.pending === true) return [];
  if (modelText === text) return active.hits;
  if (deps.inTime !== undefined && (await deps.inTime(active.rule, modelText, options.budgetMs)) === false) return [];
  return evaluateVersion(active, modelText, deps, options).hits;
}

/** Ein Retry-Budget pro Runde, geteilt ueber alle Fehlerklassen; eine turnId fuer beide Versuche. */
async function runRule(rounds: Rounds<Version>, instruction: string, messages: ChatMessage[], { text, target = "" }: StepInput, deps: StepDeps, options: StepOptions): Promise<RuleOutcome> {
  const turnId = deps.newTurnId();
  const attempt = await askWithRetry(messages, turnId, deps);
  if (!attempt.ok) return { ok: false, messageKey: attempt.messageKey, args: attempt.args, raw: attempt.raw };

  if (deps.inTime !== undefined && !(await deps.inTime(attempt.draft, text, options.budgetMs))) return { ok: false, messageKey: "error.tooSlowRun", args: [], raw: null };

  const res = runPattern(attempt.draft, false, text, deps, options);
  if (res === null) return { ok: false, messageKey: "error.tooSlowRun", args: [], raw: null };
  // Im Modell-Pfad ist ein Problem ein Fehler: es gibt hier nichts zu tippen, an dem man es reparieren koennte.
  if (res.kind !== "ok") return { ok: false, ...problemToError(res), raw: null };

  return {
    ok: true,
    rounds: pushRound(rounds, {
      ...emptyVersion("model", attempt.draft, turnId),
      // Was im Feld „Ersetzen durch“ stand, hat die Person getippt.
      written: wrote(target === "" ? writtenIn(activeRound(rounds)) : wrote(writtenIn(activeRound(rounds)), target, true), attempt.draft.replacement, false),
      instruction,
      hits: res.hits,
      selected: carryLayers([], options.within?.full ?? text, hitsWithin(options.within, res.hits), sparedIn(options)).selected,
      timedOutAtLine: res.timedOutAtLine,
      reasoning: attempt.reasoning,
      truncated: attempt.truncated,
    }),
  };
}

/** Ein Aufruf, bei ungueltiger Antwort eine Rueckfrage mit Grund (Kit `askUntilValid`, ein Retry-Budget je Runde). Das Ergebnis ist der
 *  letzte `Attempt`: gueltig, oder der Fehler mit Meldungsschluessel und Rohantwort fuer die Anzeige. */
async function askWithRetry(messages: ChatMessage[], turnId: string, deps: StepDeps): Promise<Attempt> {
  const seen: { last: Attempt | null } = { last: null };
  try {
    await askUntilValid<Attempt>(
      async (turns) => {
        const attempt = await ask(turns, turnId, deps);
        seen.last = attempt;
        if (!attempt.ok && !attempt.retry) throw new NotRetried();
        return { content: attempt.ok ? "" : (attempt.raw ?? "") };
      },
      () => {
        const attempt = seen.last;
        if (attempt === null) throw new Error("validate before ask");
        return attempt.ok ? { ok: true, value: attempt } : { ok: false, problem: attempt.problem };
      },
      { messages, instruction: RETRY_INSTRUCTION, maxRetries: 1 },
    );
  } catch (error) {
    if (!(error instanceof NotRetried)) throw error;
  }
  if (seen.last === null) throw new Error("ask did not run");
  return seen.last;
}

async function ask(messages: ChatMessage[], turnId: string, deps: StepDeps): Promise<Attempt> {
  const res = await deps.complete(messages, "rule:apply", turnId);
  if (!res.ok) {
    if (res.truncatedEmpty === true) {
      return { ok: false, messageKey: "error.truncatedEmpty", args: [], raw: null, problem: "truncated, no usable text", retry: false };
    }
    if (res.shortcutReason !== undefined) {
      return { ok: false, messageKey: `error.shortcut.${res.shortcutReason}`, args: [res.error], raw: null, problem: res.error, retry: false };
    }
    return { ok: false, messageKey: "error.endpoint", args: [res.error], raw: null, problem: res.error, retry: false };
  }

  const parsed = parseRuleResponse(res.content);
  if (!parsed.ok) {
    const key = parsed.reason === "no-json" ? "error.noJson" : "error.badSchema";
    return { ok: false, messageKey: key, args: [], raw: res.content, problem: parsed.detail, retry: true };
  }

  const compiled = compileRule(parsed.draft);
  if (!compiled.ok) {
    if (compiled.kind === "risky") {
      return {
        ok: false,
        messageKey: `risk.${compiled.rule}`,
        args: [],
        raw: res.content,
        problem: `the pattern is unsafe (${compiled.rule})`,
        retry: true,
      };
    }
    if (compiled.kind === "flags") {
      return {
        ok: false,
        messageKey: "error.flags",
        args: [compiled.message],
        raw: res.content,
        problem: `unknown flag ${compiled.message}`,
        retry: true,
      };
    }
    return {
      ok: false,
      messageKey: "error.syntax",
      args: [compiled.message],
      raw: res.content,
      problem: compiled.message,
      retry: true,
    };
  }

  if (!MODEL_FLAGS.test(parsed.draft.flags)) {
    return { ok: false, messageKey: "error.flags", args: [parsed.draft.flags], raw: res.content, problem: `only the flags i, m, s and u are allowed, not ${parsed.draft.flags}`, retry: true };
  }
  const growth = await (deps.growth ?? growthCheck)(parsed.draft);
  if (growth === "no-worker") return { ok: false, messageKey: "error.unchecked", args: [], raw: res.content, problem: "the pattern could not be checked", retry: false };
  if (!growth.ok) {
    return {
      ok: false,
      messageKey: "error.tooSlow",
      args: [String(growth.sampleChars), String(Math.round(growth.ms)), String(growth.longestLine)],
      raw: res.content,
      problem: "the pattern is too slow on long lines that do not match",
      retry: true,
    };
  }

  return { ok: true, draft: parsed.draft, reasoning: res.reasoning, truncated: res.truncated };
}

/** Laesst sich zu dieser Runde fragen, warum nichts trifft? Ein leeres Muster hat noch nichts gesucht; bei einem Problem steht der Grund schon da. */
export function canDiagnose(version: Version): boolean {
  return version.rule.regex.length > 0 && version.pending !== true && version.problem === null && version.hits.length === 0;
}

/**
 * Warum trifft das nicht?
 *
 * Erst messen, dann fragen: Die Lockerungs-Sonden laufen im Worker gegen den ganzen Text (`relaxedFindings`), das Modell sieht nur eine Probe. Ohne die Messung koennte es
 * behaupten, im Text stehe nichts dergleichen, waehrend in Zeile 400 etwas steht.
 */
export async function diagnoseVersion(version: Version, input: StepInput, deps: StepDeps, options: StepOptions): Promise<Diagnosis> {
  const { findings, complete } = await relaxedFindings(version.rule, input.text, options.budgetMs, deps.match);
  const sample = sampleForPrompt(input.modelText ?? input.text, options.sampleChars);
  const res = await deps.complete(buildDiagnosePrompt(version.rule, findings.length === 0 && !complete ? null : findings, sample, version.instruction, undefined, options.diagnosePrompt), "rule:diagnose", version.turnId);

  if (!res.ok) {
    if (res.thoughtOnly === true) return { kind: "failed", messageKey: "error.thoughtOnly", args: [] };
    if (res.shortcutReason !== undefined) return { kind: "failed", messageKey: `error.shortcut.${res.shortcutReason}`, args: [res.error] };
    return { kind: "failed", messageKey: "error.endpoint", args: [res.error] };
  }

  // Prosa ist hier kein Fehlschlag, sondern die Antwort, deshalb auch kein Retry.
  const parsed = parseDiagnoseResponse(res.content);
  if (parsed.text.length === 0) return { kind: "failed", messageKey: "error.emptyDiagnosis", args: [] };
  // Ein Vorschlag, der dem Muster gleicht, ist keiner: ein Knopf, der nichts aendert, saehe wie ein Ausweg aus.
  const same = parsed.fix !== null && parsed.fix.regex === version.rule.regex && parsed.fix.flags === version.rule.flags;
  // Ein Vorschlag, der nicht fertig wird, bekommt keinen Knopf. Ein ungueltiger bleibt: `applyFixRounds` zeigt ihn als Problem.
  const fix = parsed.fix === null || same || !(await fixRuns(parsed.fix, input.text, deps, options)) ? null : parsed.fix;
  return { kind: "done", findings, text: parsed.text, fix };
}

async function fixRuns(fix: RuleDraft, text: string, deps: StepDeps, options: StepOptions): Promise<boolean> {
  if (!compileRule(fix).ok) return true;
  const growth = await (deps.growth ?? growthCheck)(fix);
  return growth !== "no-worker" && growth.ok && (deps.inTime === undefined || (await deps.inTime(fix, text, options.budgetMs)) !== false);
}

/** Die Diagnose an die Runde `index` haengen. */
export function setDiagnosis(rounds: Rounds<Version>, index: number, diagnosis: Diagnosis): Rounds<Version> {
  const target = rounds.rounds[index];
  return target === undefined ? rounds : replaceAt(rounds, index, { ...target, diagnosis });
}

/**
 * Ein eingetroffenes Ergebnis nur ablegen, wenn die Runde `index` noch dasselbe Muster traegt: der
 * Index allein genuegt nicht (nach einer Handbearbeitung zeigt er auf ein anderes Muster), das Muster
 * allein auch nicht (zwei Runden koennen dasselbe tragen). Sonst kommt dasselbe Objekt zurueck.
 */
export function settleDiagnosis(rounds: Rounds<Version>, index: number, regex: string, diagnosis: Diagnosis): Rounds<Version> {
  const target = rounds.rounds[index];
  if (target === undefined || target.rule.regex !== regex) return rounds;
  return setDiagnosis(rounds, index, diagnosis);
}

/**
 * Den vorgeschlagenen Reparaturvorschlag uebernehmen: als eigene Runde, durch `evaluateVersion`, also
 * ohne Sonderpfad (ein ungueltiges Muster landet als `problem`). Ohne Vorschlag kommt dasselbe Objekt zurueck.
 */
export function applyFixRounds(rounds: Rounds<Version>, text: string, deps: Pick<StepDeps, "now" | "newTurnId">, options: StepOptions): Rounds<Version> {
  const diagnosis = activeRound(rounds)?.diagnosis;
  if (diagnosis === null || diagnosis === undefined || diagnosis.kind !== "done" || diagnosis.fix === null) return rounds;
  // Keine Anweisung (der Verlauf beschriftet ueber source), eigene turnId: das Uebernehmen ist eine eigene Nutzer-Handlung.
  return pushRound(rounds, evaluateVersion({ ...emptyVersion("fix", diagnosis.fix, deps.newTurnId()), written: wrote(writtenIn(activeRound(rounds)), diagnosis.fix.replacement, false) }, text, deps, options));
}
