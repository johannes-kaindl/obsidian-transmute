// vendored from obsidian-kit@0.161.0, src/apps/transmute/core/steps.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die Schritte des Nachschaerf-Workflows als reine Funktionen auf den Runden (`Rounds<Version>`): Regel erzeugen und nachschaerfen (eine Rueckfrage bei ungueltiger Antwort), Handregel, Risiko-Quittung,
// Haken, Diagnose und deren Reparaturvorschlag. Der Halter des Auftrags-Fensters traegt die Runden selbst; `TransmuteSession` (`./session`, Befehle am CLI) ist die duenne Huelle darueber.
//
// Notiztext, der zum Modell geht, ist die **Modellfassung** (`modelText`, offene Aenderungsmarken in abgelehnter Form, code-kit `pure/machine-read`); Treffer, Pruefen und Schreiben rechnen am rohen `text`.
// Fehlt `modelText`, gilt `text`.
import { sameMatches } from "./anchor";
import { askUntilValid } from "../../../kit/answer-retry";
import { activeRound, pushRound, refineBase, EMPTY_ROUNDS, type Rounds } from "../../../kit/rounds";
import { buildDiagnosePrompt, buildInitialPrompt, buildRefinePrompt, RETRY_INSTRUCTION, sampleForPrompt } from "./llm/prompt";
import { parseDiagnoseResponse, parseRuleResponse } from "./llm/response";
import type { CompleteResult } from "./llm/client";
import { compileRule } from "../../../kit/regex-compile";
import { evaluate, type EvalOptions } from "../../../kit/regex-evaluate";
import { probeRisky } from "../../../kit/regex-probe";
import { probeRelaxations } from "../../../kit/regex-relax";
import type { ChatMessage, Diagnosis, Hit, Round, RuleDraft, RuleProblem, Version } from "./types";

export type Revalidation = { kind: "ok"; hits: Hit[] } | { kind: "changed" };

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
};

export type StepOptions = { sampleChars: number; budgetMs: number; maxHits: number };

type Attempt =
  | { ok: true; draft: RuleDraft; reasoning: string | null; truncated: boolean }
  /** `retry`: ob die Rueckfrage an das Modell Sinn hat. Eine ungueltige Antwort ja; ein Endpunktfehler, eine leere
   *  abgeschnittene Antwort oder ein Kurzbefehl-Fehler nein — ein zweiter Aufruf aendert Serverzustand und Grenze nicht. */
  | { ok: false; messageKey: string; args: string[]; raw: string | null; problem: string; retry: boolean };

/** Wird aus `ask` geworfen, wenn die Rueckfrage nichts bringt; `askUntilValid` wiederholt nur ungueltige Antworten. */
class NotRetried extends Error {}

/** Zeit, die der Kanarienvogel auf 20 Zeichen hoechstens brauchen darf. Ein harmloses
 *  Muster liegt dort weit darunter; ein entgleisendes ueberschreitet es sofort. */
const PROBE_BUDGET_MS = 4;

/** Der Stand an `index`. Ein Index neben der Liste ist ein Programmfehler und wirft, statt still nichts zu tun. */
export function versionAt(versions: readonly Version[], index: number): Version {
  const version = versions[index];
  if (version === undefined) throw new Error(`no version at index ${index}`);
  return version;
}

function problemToError(problem: RuleProblem): { messageKey: string; args: string[] } {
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

const evalOptions = (deps: Pick<StepDeps, "now">, options: StepOptions): EvalOptions => ({ budgetMs: options.budgetMs, maxHits: options.maxHits, now: () => deps.now() });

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

/** Ein gespeichertes Muster als neue Handrunde hinter die vorhandenen (Verlauf bleibt) und gegen den Text gerechnet, wie jede Handbearbeitung. */
export function presetRounds(rounds: Rounds<Version>, patch: Partial<RuleDraft>, text: string, deps: Pick<StepDeps, "now" | "newTurnId">, options: StepOptions): Rounds<Version> {
  return editRounds(pushRound(rounds, emptyVersion("manual", { regex: "", flags: "", replacement: "", explanation: "" }, deps.newTurnId())), patch, text, deps, options);
}

/**
 * Einen Stand gegen den Text neu rechnen.
 *
 * Die Risiko-Quittung ueberlebt nur, solange das Muster dasselbe bleibt: eine Freigabe
 * fuer (a+)+b sagt nichts ueber (a+)+bc.
 */
export function evaluateVersion(version: Version, text: string, deps: Pick<StepDeps, "now">, options: StepOptions): Version {
  const riskAccepted = version.riskAccepted === version.rule.regex ? version.riskAccepted : null;

  if (version.rule.regex.length === 0) {
    return { ...version, riskAccepted, hits: [], selected: [], timedOutAtLine: null, problem: null };
  }

  const res = evaluate(version.rule, text, riskAccepted !== null, evalOptions(deps, options));
  if (res.kind !== "ok") {
    return { ...version, riskAccepted, hits: [], selected: [], timedOutAtLine: null, problem: res };
  }
  return { ...version, riskAccepted, hits: res.hits, selected: res.hits.map(() => true), timedOutAtLine: res.timedOutAtLine, problem: null };
}

/**
 * Die Regel der aktiven Runde von Hand aendern.
 *
 * Ein Handstand wird an Ort und Stelle geaendert; eine Modellregel bekommt EINEN neuen
 * Stand angehaengt. So bleibt der Modellstand zurueckwaehlbar, ohne dass die Liste beim
 * Tippen zuwaechst. Ohne Runde kommt dasselbe Objekt zurueck.
 */
export function editRounds(rounds: Rounds<Version>, patch: Partial<RuleDraft>, text: string, deps: Pick<StepDeps, "now" | "newTurnId">, options: StepOptions): Rounds<Version> {
  const active = activeRound(rounds);
  if (active === null) return rounds;
  // Erklaerung und Diagnose beschreiben das Muster davor und fallen weg; der Stand im Verlauf behaelt seine.
  const next = evaluateVersion({ ...active, rule: { ...active.rule, ...patch, explanation: "" }, diagnosis: null }, text, deps, options);
  if (active.source === "manual") return replaceAt(rounds, rounds.active, next);
  // Ein neu angehaengter Stand ist eine eigene Nutzer-Handlung und bekommt eine eigene turnId; die Anweisung bleibt leer, die Beschriftung kommt aus `source`.
  return pushRound(rounds, { ...next, instruction: "", source: "manual", reasoning: null, truncated: false, diagnosis: null, turnId: deps.newTurnId() });
}

/**
 * Die Risiko-Warnung fuer genau das Muster der aktiven Runde quittieren.
 *
 * Vor der echten Ausfuehrung laeuft ein Kanarienvogel: dasselbe Muster auf einem kurzen
 * Ausschnitt, mit Zeitmessung. Obsidian erlaubt keine Web-Worker, ein laufender Match
 * ist also nicht abbrechbar.
 */
export function acceptRiskRounds(rounds: Rounds<Version>, text: string, deps: Pick<StepDeps, "now">, options: StepOptions): Rounds<Version> {
  const active = activeRound(rounds);
  if (active === null) return rounds;
  const probe = probeRisky(active.rule, text, { now: () => deps.now(), budgetMs: PROBE_BUDGET_MS });
  if (!probe.ok) {
    // Die Quittung wird NICHT gesetzt: sonst liefe das Muster beim naechsten Tastendruck ungebremst.
    const problem: RuleProblem = { kind: "too-slow", ms: probe.ms, sampleChars: probe.sampleChars, longestLine: probe.longestLine };
    return replaceAt(rounds, rounds.active, { ...active, riskAccepted: null, hits: [], selected: [], problem });
  }
  return replaceAt(rounds, rounds.active, evaluateVersion({ ...active, riskAccepted: active.rule.regex }, text, deps, options));
}

/** Haekchen gehoeren zur aktiven Runde, nicht zur Sitzung. */
const withSelection = (rounds: Rounds<Version>, next: (selected: boolean[]) => boolean[]): Rounds<Version> => {
  const active = activeRound(rounds);
  return active === null ? rounds : replaceAt(rounds, rounds.active, { ...active, selected: next(active.selected) });
};

export function toggleRound(rounds: Rounds<Version>, index: number): Rounds<Version> {
  return withSelection(rounds, (selected) => selected.map((on, i) => (i === index ? !on : on)));
}

export function selectAllRound(rounds: Rounds<Version>, value: boolean): Rounds<Version> {
  return withSelection(rounds, (selected) => selected.map(() => value));
}

/**
 * Treffer gegen den aktuellen Text neu berechnen, statt auf alte Positionen zu vertrauen.
 *
 * Positionen altern schnell: schon ein Linter, der beim Speichern `updated:` ins
 * Frontmatter schreibt, verschiebt alles dahinter. Geprueft wird nur, ob **dieselben
 * Ersetzungen** herauskommen wie in der Vorschau; sonst lieber gar nichts schreiben.
 */
export function revalidateVersion(version: Version, text: string, deps: Pick<StepDeps, "now">, options: StepOptions): Revalidation {
  // Dieselbe Freigabe wie in der Vorschau: ein quittiertes Muster laesst sich auch anwenden.
  const res = evaluate(version.rule, text, version.riskAccepted === version.rule.regex, evalOptions(deps, options));
  if (res.kind !== "ok") return { kind: "changed" };
  if (!sameMatches(version.hits, res.hits)) return { kind: "changed" };
  return { kind: "ok", hits: res.hits };
}

/** Eine neue Regel aus der Anweisung; die neue Runde ist die einzige. */
export function generateRule(instruction: string, input: StepInput, deps: StepDeps, options: StepOptions): Promise<RuleOutcome> {
  const sample = sampleForPrompt(input.modelText ?? input.text, options.sampleChars);
  return runRule(EMPTY_ROUNDS, instruction, buildInitialPrompt(instruction, sample, input.target ?? ""), input.text, deps, options);
}

/**
 * Nachschaerfen baut auf der **aktiven** Runde auf, nicht zwingend auf der letzten; die spaeteren
 * bleiben stehen. Die Treffer im Prompt kommen aus der Modellfassung, sonst stuende Vorschlagstext darin.
 */
export function refineRule(rounds: Rounds<Version>, refinement: string, input: StepInput, deps: StepDeps, options: StepOptions): Promise<RuleOutcome> {
  const modelText = input.modelText ?? input.text;
  const sample = sampleForPrompt(modelText, options.sampleChars);
  const at = refineBase(rounds);
  const base: Round[] = (at === null ? [] : rounds.rounds.slice(0, at + 1)).map((v) => ({ instruction: v.instruction, draft: v.rule, source: v.source }));
  const active = activeRound(rounds);
  const hits = active === null ? [] : modelText === input.text ? active.hits : evaluateVersion(active, modelText, deps, options).hits;
  return runRule(rounds, refinement, buildRefinePrompt(base, refinement, hits, sample, input.target ?? ""), input.text, deps, options);
}

/** Ein Retry-Budget pro Runde, geteilt ueber alle Fehlerklassen; eine turnId fuer beide Versuche. */
async function runRule(rounds: Rounds<Version>, instruction: string, messages: ChatMessage[], text: string, deps: StepDeps, options: StepOptions): Promise<RuleOutcome> {
  const turnId = deps.newTurnId();
  const attempt = await askWithRetry(messages, turnId, deps);
  if (!attempt.ok) return { ok: false, messageKey: attempt.messageKey, args: attempt.args, raw: attempt.raw };

  const res = evaluate(attempt.draft, text, false, evalOptions(deps, options));
  // Im Modell-Pfad ist ein Problem ein Fehler: es gibt hier nichts zu tippen, an dem man es reparieren koennte.
  if (res.kind !== "ok") return { ok: false, ...problemToError(res), raw: null };

  return {
    ok: true,
    rounds: pushRound(rounds, {
      ...emptyVersion("model", attempt.draft, turnId),
      instruction,
      hits: res.hits,
      selected: res.hits.map(() => true),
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

  return { ok: true, draft: parsed.draft, reasoning: res.reasoning, truncated: res.truncated };
}

/** Laesst sich zu dieser Runde fragen, warum nichts trifft? Ein leeres Muster hat noch nichts gesucht; bei einem Problem steht der Grund schon da. */
export function canDiagnose(version: Version): boolean {
  return version.rule.regex.length > 0 && version.problem === null && version.hits.length === 0;
}

/**
 * Warum trifft das nicht?
 *
 * Erst messen, dann fragen: Die Lockerungs-Sonden laufen gegen den ganzen Text, das Modell sieht
 * nur eine Probe. Ohne die Messung koennte es behaupten, im Text stehe nichts dergleichen, waehrend
 * in Zeile 400 etwas steht.
 */
export async function diagnoseVersion(version: Version, input: StepInput, deps: StepDeps, options: StepOptions): Promise<Diagnosis> {
  const findings = probeRelaxations(version.rule, input.text, evalOptions(deps, options));
  const sample = sampleForPrompt(input.modelText ?? input.text, options.sampleChars);
  const res = await deps.complete(buildDiagnosePrompt(version.rule, findings, sample, version.instruction), "rule:diagnose", version.turnId);

  if (!res.ok) {
    if (res.thoughtOnly === true) return { kind: "failed", messageKey: "error.thoughtOnly", args: [] };
    if (res.shortcutReason !== undefined) return { kind: "failed", messageKey: `error.shortcut.${res.shortcutReason}`, args: [res.error] };
    return { kind: "failed", messageKey: "error.endpoint", args: [res.error] };
  }

  // Prosa ist hier kein Fehlschlag, sondern die Antwort, deshalb auch kein Retry.
  const parsed = parseDiagnoseResponse(res.content);
  if (parsed.text.length === 0) return { kind: "failed", messageKey: "error.emptyDiagnosis", args: [] };
  // Ein Vorschlag, der dem Muster gleicht, ist keiner: ein Knopf, der nichts aendert, saehe wie ein Ausweg aus.
  const fix = parsed.fix !== null && parsed.fix.regex === version.rule.regex && parsed.fix.flags === version.rule.flags ? null : parsed.fix;
  return { kind: "done", findings, text: parsed.text, fix };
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
  return pushRound(rounds, evaluateVersion(emptyVersion("fix", diagnosis.fix, deps.newTurnId()), text, deps, options));
}
