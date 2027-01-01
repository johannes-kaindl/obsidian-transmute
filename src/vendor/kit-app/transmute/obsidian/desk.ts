// vendored from obsidian-kit@0.178.0, src/apps/transmute/obsidian/desk.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Stand hinter dem Fenster „Suchen und Ersetzen“ (Welle 42, Auftrags-Fenster Etappe 5): Sitzung, Lauf, Schreibwege und der Vault-Lauf leben im Halter des Kits (`createPromptPanelHost`) und
// überstehen das Schließen der Ansicht. Die Ansicht (`./view`) zeichnet nur.
//
// Eine Runde ist ein Regelstand (`Version`). Geschrieben wird in der Notiz über den Rahmen (`acceptPanel`: Datei oder Markierung, mit „Änderungen prüfen“ und Schnappschuss); der vault-weite Lauf hat
// seinen eigenen Lauf-Schnappschuss und passt nicht in eine `AcceptSpec`: er schreibt über `host.accept` (Sperre des Halters). Nach jedem Schreiben bleibt die Regel stehen, „Neu“ räumt sie weg.
//
// Notiztext, der zum Modell geht, ist die **Modellfassung** (code-kit `pure/machine-read`: offene Änderungsmarken in abgelehnter Form); Treffer, Prüfen und Schreiben rechnen am rohen Text.
import { Notice, parseYaml, type App, type Plugin, type TAbstractFile, type TFile } from "obsidian";
import { createPromptPanelHost, type PromptPanelHost } from "../../../kit-obsidian/prompt-panel-host";
import type { PromptPanelAnyWay, PromptPanelDeps } from "../../../kit-obsidian/prompt-panel";
import type { PromptPanelStrings } from "../../../kit-obsidian/prompt-panel-strings";
import { resolveAcceptStrings } from "../../../kit-obsidian/panel-accept-strings";
import { captureSelection } from "../../../kit-obsidian/capture-selection";
import { createInNoteReview } from "../../../kit-obsidian/in-note-review";
import { changeReviewStep, type ChangeReviewStep } from "../../../kit-obsidian/change-review";
import { confirmAction } from "../../../kit-obsidian/confirm";
import { openPluginSettings } from "../../../kit-obsidian/plugin-settings";
import { createSignal } from "../../../kit/typed-emitter";
import { copyToClipboard } from "../../../kit-obsidian/clipboard";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";
import { statusBarEnabled } from "../../../kit-obsidian/status-bar-item";
import { obsidianWritePorts } from "../../../kit-obsidian/write-ports";
import type { LlmConnection } from "../../../kit-obsidian/llm-connection";
import { readNoteText } from "../../../kit/note-edit";
import { quietHits, quietMixed } from "../../../kit/quiet-hits";
import { machineReadRange, machineReadText } from "../../../kit/machine-read";
import { createMacrotaskPause } from "../../../kit/macrotask-pause";
import type { HostRunCall, HostRunResult } from "../../../kit/panel-host";
import type { PanelSession, Target } from "../../../kit/panel-session";
import { sameTarget } from "../../../kit/panel-session";
import { activeRound, EMPTY_ROUNDS, type Rounds } from "../../../kit/rounds";
import { errorMessage } from "../../../kit/error-message";
import { getLang, t, tn } from "../../../kit/i18n";
import { onLevelFor, thinkingFor, withThinkingLevel } from "../../../kit/sampling-profiles";
import type { CompleteResult } from "../core/llm/client";
import { effectiveFlags } from "../../../kit/regex-compile";
import type { EvalOptions } from "../../../kit/regex-evaluate";
import { HISTORY_FOLDER, MAX_HITS, type PresetDef, type ScopeKind, type TransmuteSettings } from "../core/settings";
import {
  acceptRiskRounds, applyFixRounds, canDiagnose, diagnoseVersion, editRounds, evaluateVersion, generateRule, manualRounds, presetRounds, refineRule, revalidateVersion,
  selectAllRound, settleDiagnosis, layersBefore, shownList, sparedIn, toggleRound, tooSlowVersion, uncheckedVersion, versionAt, type CompleteFeature, type StepDeps, type StepOptions,
} from "../core/steps";
import { growthCheck, problemText, provenReader, runsInTime, type GrowthCheck, type MatchRun, type PatternRule, type RunCheck } from "../core/model-run";
import { createPromptHistory, type PromptHistory, type PromptHistoryEntry } from "../../../kit-obsidian/prompt-history";
import { fromModel } from "../core/rule-origin";
import type { ChatMessage, RuleDraft, Version } from "../core/types";
import { carryLists, chosenOf, hasChoice, layersOfKept, placeIn, relisted, stillMissed, type KeptAt, type KeptList, type Spared, type Within } from "../core/anchor";
import { locateSpan, offsetOfPos } from "../../../kit/editor-span";
import { applyHitsToText } from "../../../kit/hit-apply";
import type { RegexHit } from "../../../kit/regex-execute";
import { runOverFiles } from "../../../kit/file-run";
import { buildSample, chooseSampleSource } from "../core/vault/sample";
import { EMPTY_FILE_FILTER, type FileFilter } from "../../../kit/file-filter";
import { countSelected, setAllFiles, toggleFile, toggleHit } from "../../../kit/hit-selection";
import { RUN_IDLE, runAborted, runFinished, runPhaseChanged, runProgressed, runStarted, type RunState } from "../core/vault/state";
import { readScope } from "./editor-io";
import { PLUGIN_ID, restoreVaultRun, runOptions, splitByEncoding, startVaultRun, type VaultRun } from "./snapshot-io";
import { allTags, listCandidates, makeReader, writeSelected } from "./vault-io";
import { skippedMessage } from "./vault-render";
import type { VaultPanel } from "./view-render";
import { vaultDirname } from "../../../kit/vault-path";
import { baseName, noteName } from "../../../kit/rel-path";

/** Der gemerkte Textstand einer Sitzung: woran die Regel rechnet (`text`), was das Modell lesen darf (`modelText`) und wie es heißt. */
export type Pin = { text: string; modelText: string; name: string; baseOffset: number;
  /** Nur bei einem Ausschnitt: der Text der ganzen Notiz, in dem `text` bei `baseOffset` beginnt. */
  full?: string;
  /** Aus welcher Notiz er stammt und wann er gelesen ist (die Uhr von `stamp`); bei der Stichprobe des ganzen Vaults die Notiz davor, von ihr stammen die übernommenen Häkchen. */
  from?: { file: TFile; at: number } };

const withinOf = ({ full, text, baseOffset }: Pin): Within => ({ full: full ?? text, from: baseOffset });

const samePlace = (a: Pin | null, b: Pin): boolean => a !== null && a.text === b.text && a.full === b.full && a.baseOffset === b.baseOffset;

/** Derselbe Bereich mit neuem Text. */
const movedOn = (pin: Pin, text: string): Pin =>
  ({ ...pin, text, modelText: machineReadText(text), ...(pin.full === undefined ? {} : { full: pin.full.slice(0, pin.baseOffset) + text + pin.full.slice(pin.baseOffset + pin.text.length) }) });

type KeptFile = KeptList & { file: TFile | null };
/** Die gemerkten Listen eines Musters. `gone`: Listen, an deren Pfad jetzt eine andere Datei liegt. `missing`: abgewählte Zeilen, die aus ihrer Notiz verschwunden und noch nirgends wieder aufgetaucht
 *  sind, mit der Zeit, seit der sie woanders stehen können (`carryLists`). */
type KeptPreview = { files: Map<string, KeptFile>; gone: KeptAt[]; missing: Map<string, number> };

const nothingKept = (): KeptPreview => ({ files: new Map(), gone: [], missing: new Map() });

const allLists = ({ files, gone }: KeptPreview): KeptList[] => [...files.values(), ...gone.map(({ listed }) => listed)];

export interface RuleSession extends PanelSession<Version> {
  scope: ScopeKind;
  /** `null`, solange noch keine Runde an einen Text gebunden ist. */
  pin: Pin | null;
}

/** Was ein Lauf vom Modell zurückbekommt; `noEndpoint`: ohne erreichbaren Endpunkt, mit dem Grund (der Rahmen zeigt den Leerzustand). */
export type DeskCompletion = { result: CompleteResult; noEndpoint?: string };

export type DeskIo = Pick<HostRunCall<RuleSession>["io"], "onToken" | "onReasoning" | "onContentReset"> & { signal: AbortSignal };

export interface TransmuteDeskOptions {
  /** „In Bibliothek übernehmen“ aus dem Verlauf; ohne Angabe fehlt die Aktion. */
  addPreset?: (rule: Omit<PresetDef, "id" | "name">) => Promise<void>;
  /** Probelauf im Worker fuer Muster vom Modell; ohne Angabe `runsInTime`. */
  inTime?: RunCheck;
  /** Wachstumsprobe; ohne Angabe im Worker (`growthCheck`). */
  growth?: GrowthCheck;
  /** Lauf der gelockerten Fassungen; ohne Angabe `matchInWorker`. */
  match?: MatchRun;
  plugin: Plugin;
  llm: LlmConnection;
  settings(): TransmuteSettings;
  saveSettings(): Promise<void>;
  complete(messages: ChatMessage[], feature: CompleteFeature, turnId: string, io: DeskIo): Promise<DeskCompletion>;
  now(): number;
  newTurnId(): string;
  /** Öffnet das Panel (Klick auf den Eintrag der Statusleiste). */
  open(): void;
  /** Rückfrage vor „Zurücksetzen“; Standard: `confirmAction` des Kits. */
  confirm?(message: string): Promise<boolean>;
}

/** Was sich geändert hat: der Rumpf des Vault-Laufs oder die Kandidaten des Filters. Die Sitzung meldet der Halter selbst. */
export type DeskChange = "body" | "candidates";

const EMPTY_OUTCOME = (): VaultPanel["outcome"] => ({ applied: null, skippedChanged: [], unreadable: [], incomplete: [] });

const NEW_TARGET: Target = { kind: "new" };

/** Woran Getipptes und die Vault-Vorschau hängen: eine Runde mit anderem Muster, anderer Ersetzung oder anderen Flags ist eine andere Regel. */
export const ruleKey = (rule: RuleDraft): string => JSON.stringify([rule.regex, rule.replacement, rule.flags]);


/** Dasselbe Muster, egal in welcher Reihenfolge die Flags angeklickt sind; „g“ gilt immer. */
const patternKey = ({ regex, flags }: RuleDraft): string => JSON.stringify([regex, [...effectiveFlags(flags)].sort().join("")]);

/** `message`, und dahinter, wie viele Treffer abgewählt dastehen: die Person hat sie nicht in dieser Liste abgewählt. `inChange`: so viele davon, weil sie in einer offenen Änderung liegen. */
function withUnticked(message: string, selected: readonly boolean[], inChange = 0): string {
  const off = selected.filter((on) => !on).length - inChange;
  return [message, ...(off > 0 ? [tn("view.unticked", off)] : []), ...(inChange > 0 ? [tn("view.inChange", inChange)] : [])].join(" ");
}

/** Die Texte, die Rahmen und Halter von diesem Plugin bekommen; alles andere bleibt beim Kit. Ohne Notiz und beim ganzen Vault ist das Ziel „neu“: die Beschriftung muss für beides stimmen. */
export function transmutePanelStrings(): Partial<PromptPanelStrings> {
  return {
    targetNew: t("view.targetNew"),
    targetEdit: (label) => t("view.targetFile", label),
    targetKept: (label) => t("view.targetKept", label),
    modelLabel: t("view.modelLabel"),
    promptLabel: t("view.instruction"),
    placeholderCreate: t("view.instructionPlaceholder"),
    placeholderRefine: t("view.refinePlaceholder"),
    create: t("view.generate"),
    refine: t("view.refine"),
    reasoning: t("view.reasoning"),
    thinkingOff: t("view.thinkingOff"),
    thinkingPicker: t("view.thinkingPicker"),
  };
}

/** Die Regel eines Verlaufseintrags; `null`, wenn er keine trägt. */
function ruleOf(entry: PromptHistoryEntry): RuleDraft | null {
  const d = entry.data;
  if (typeof d !== "object" || d === null || Array.isArray(d) || typeof d.regex !== "string" || d.regex === "") return null;
  const str = (v: unknown): string => (typeof v === "string" ? v : "");
  return { regex: d.regex, flags: str(d.flags), replacement: str(d.replacement), explanation: str(d.explanation) };
}

/** Wie die Ersetzungen einer Regel in den Text kommen: Eine selbst getippte schreibt genau, was dasteht. Hat das Modell sie geschrieben, bleibt Text, was sie neu hineinschreibt, auch wenn die Person danach nur das Muster geändert hat. */
const ruleWriter = (rule: Version) => (text: string, hits: RegexHit[], selected: boolean[], around?: { before: string; after: string }): string =>
  !fromModel(rule) ? applyHitsToText(text, hits, selected) : quietHits(text, hits.filter((_, i) => selected[i] === true), parseYaml, around);

export class TransmuteDesk {
  readonly panelHost: PromptPanelHost<RuleSession>;
  /** Der Inhalt des Felds „Ersetzen durch“ (überlebt Neuzeichnen und Schließen). */
  targetField = "";
  /** Alles, was der vault-weite Lauf zum Zeichnen braucht. */
  vault: VaultPanel = {
    filter: EMPTY_FILE_FILTER, candidates: 0, total: 0, folders: [], tags: [], files: [], expanded: new Set<string>(), totalHits: 0, pending: true, run: RUN_IDLE, outcome: EMPTY_OUTCOME(),
  };
  /** Die Kandidaten zum aktuellen Filter: Grundlage für Lauf und Stichprobe. */
  private vaultPaths: string[] = [];
  private vaultSample: { text: string; label: string } | null = null;
  private candidateTicket = 0;
  private previewTicket = 0;
  /** Der Ausschnitt, über den zuletzt geschrieben wurde: Seine Liste zeigt noch die Treffer von vorher. */
  private spent: Pin | null = null;
  /** Regel und Filter, mit denen die Vorschau gerechnet wurde (`previewKeyOf`); `null` ohne Vorschau. */
  private previewKey: string | null = null;
  /** Je Datei der Vorschau der Text, auf dem ihre Treffer stehen (nur auf ihn wird geschrieben), ihr `TFile` und was der Lauf daraus gemacht hat. */
  private previewed = new Map<string, Pick<KeptFile, "text" | "file" | "at" | "written" | "missed">>();
  /** Wann Obsidian eine Datei zuletzt als neu oder geändert gemeldet hat. Die Zeit an der Datei selbst reicht nicht: Der Abgleich setzt die des anderen Geräts. */
  private readonly reported = new WeakMap<TAbstractFile, number>();
  private stamped = 0;
  /** Je Muster (`patternKey`) die zuletzt gezeigte Liste je Datei: was darin abgewählt war, behält eine neue Vorschau mit demselben Muster, auch wenn die Datei verschoben wurde oder dazwischen ein
   *  anderes Muster dran war. */
  private kept = new Map<string, KeptPreview>();
  /** Das Muster, zu dem `vault.files` gehört. */
  private listedPattern = "";
  /** Die Muster, zu denen die Person in der offenen Notiz Häkchen gesetzt oder genommen hat; was sie dort wählte, gilt auch im ganzen Vault (`rememberNote`). */
  private readonly picked = new Set<string>();
  /** Pause des Vault-Laufs (Kit `macrotask-pause`): ein Makrotask ohne Timer, den Chromium im Hintergrund nicht drosselt. */
  private readonly macrotask = createMacrotaskPause();
  private lastSnapshot: string | null = null;
  /** Zurückholen läuft: ein zweiter Klick tut nichts. */
  private restoring = false;
  /** Es liess sich kein Worker starten. */
  private noWorker = false;
  /** Muster und Texte, auf denen der Worker fertig wurde (die letzten). */
  private proofs: { regex: string; flags: string; text: string }[] = [];
  private settling: Promise<void> | null = null;
  /** Verwirft die laufende Probe: eine neue Eingabe wartet nicht auf die alte, deren Ergebnis zaehlt nicht mehr. */
  private supersede: (() => void) | null = null;
  /** Setzt die Sitzung ueber das `ctx` der Regel-Felder: das Ergebnis einer Probe, die das Tippen angestossen hat, zeichnet sie sonst neu, und das Feld verliert Fokus und Tasten. */
  private fieldSet: ((s: RuleSession) => void) | null = null;
  private destroyed = false;
  /** Die Rückfrage vor dem vault-weiten Lauf ist unterwegs. */
  private asking = false;
  /** Die Sitzung, die das nächste `fresh` des Halters liefert (gelungenes Übernehmen: die Regel bleibt stehen). */
  private next: RuleSession | null = null;
  /** Was der letzte Lauf an der Notiz ersetzt hat (`replacedAll`). */
  private replaced: { regex: string; flags: string; text: string } | null = null;
  /** Was nach einem gelungenen Übernehmen noch geschieht (Meldung, Textstand nachziehen). */
  private after: (() => Promise<void>) | null = null;
  /** Die Meldung von „In der Notiz“, wenn beim laufenden Anwenden Marken statt Ersetzungen geschrieben werden; `null` beim Schreiben (auch beim Rückfall auf den Dialog). */
  private marked: string | null = null;
  /** Im Dialog „Änderungen prüfen“ blieb nicht alles angenommen. */
  private partly = false;
  /** Die Diagnose ist ohne Antwort geblieben: die Statuszeile bekommt den Fehler, sobald der Lauf zu ist (der Rahmen meldet ihn sonst als Erfolg, die Runde muss ihn aber behalten). */
  private failure: string | null = null;
  /** Vergangene Aufträge: Muster können Namen oder Adressen tragen, deshalb Dateien im Vault wie beim Chat-Verlauf, Vorgabe 50. */
  readonly history: PromptHistory<Version>;
  private readonly changes = createSignal<DeskChange>({ onListenerError: (e) => { console.warn("transmute: listener failed", e); } });

  constructor(private readonly o: TransmuteDeskOptions) {
    const { plugin } = o;
    const report = (file: TAbstractFile): void => { this.reported.set(file, this.stamp()); };
    plugin.registerEvent(plugin.app.vault.on("modify", report));
    // Vorher meldet Obsidian jede vorhandene Datei als neu.
    plugin.app.workspace.onLayoutReady(() => { if (!this.destroyed) plugin.registerEvent(plugin.app.vault.on("create", report)); });
    const addPreset = o.addPreset;
    this.history = createPromptHistory<Version>({
      app: o.plugin.app,
      pluginId: o.plugin.manifest.id,
      lang: this.uiLang(),
      folder: () => o.settings().historyFolder,
      defaultFolder: HISTORY_FOLDER,
      keep: () => o.settings().historyKeep,
      roundText: (v) => (v.rule.regex === "" ? "" : `/${v.rule.regex}/${v.rule.flags}`),
      roundData: (v) => ({ regex: v.rule.regex, flags: v.rule.flags, replacement: v.rule.replacement, explanation: v.rule.explanation }),
      toRound: (entry) => this.historyRound(entry),
      ...(addPreset === undefined ? {} : { library: { add: async (entry: PromptHistoryEntry) => { const rule = ruleOf(entry); if (rule === null) throw new Error("no rule"); await addPreset({ regex: rule.regex, flags: rule.flags, replacement: rule.replacement, fromModel: true }); } } }),
    });
    const inner = createPromptPanelHost<RuleSession>(
      {
        plugin: o.plugin,
        name: t("view.title"),
        open: () => { o.open(); },
        statusBar: () => statusBarEnabled(o.settings().showStatusBar),
        // Eine Runde ist ein Regelstand und bleibt nach dem Anwenden stehen: kein ungeschriebenes Ergebnis.
        unapplied: () => 0,
        lang: this.uiLang(),
        strings: transmutePanelStrings(),
        fresh: (target) => this.fresh(target),
        run: this.history.wrapRun<RuleSession>((call) => this.run(call)),
        model: () => o.llm.source().model,
      },
      { target: NEW_TARGET, rounds: EMPTY_ROUNDS, scope: o.settings().defaultScope, pin: null },
    );
    this.panelHost = {
      ...inner,
      accept: async (write) => {
        this.forget();
        const out = await inner.accept(async (s) => {
          const strayed = await this.strayed(s);
          const result = strayed === null ? await write(s) : { ok: false as const, message: resolveAcceptStrings({ lang: this.uiLang() })[strayed] };
          if (!result.ok) this.forget();
          return result;
        });
        if (out?.ok) {
          const after = this.after;
          this.after = null;
          await after?.();
          this.changed("body");
        }
        return out;
      },
    };
  }

  private get app(): App {
    return this.o.plugin.app;
  }

  private uiLang(): "en" | "de" {
    return getLang() === "de" ? "de" : "en";
  }

  /**
   * Eine Regel aus dem Verlauf als neue Runde am gepinnten (sonst am jetzigen) Text. Die Datei kann von anderswo kommen: sie gilt wie eine Antwort des Modells. Gerechnet wird sie erst,
   * wenn der Worker fertig ist (`settlePending`); der Haken des Kits ist synchron.
   */
  historyRound(entry: PromptHistoryEntry): Version | null {
    const rule = ruleOf(entry);
    const s = rule === null ? null : this.bound();
    if (rule === null || s === null || s.pin === null) return null;
    const version: Version = { instruction: entry.instruction, rule, hits: [], selected: [], timedOutAtLine: null, source: "model", pending: true, riskAccepted: null, problem: null, reasoning: null, truncated: false, diagnosis: null, turnId: this.o.newTurnId() };
    void this.settle();
    return version;
  }

  // ── Probe im Worker ────────────────────────────────────────────────────────

  private proven(rule: PatternRule, text: string): boolean {
    return this.proofs.some((p) => p.text === text && p.regex === rule.regex && p.flags === rule.flags);
  }

  /** Probt und merkt sich den Erfolg: nur damit rechnet `steps` ein Muster. */
  private readonly probe: RunCheck = async (rule, text, timeoutMs) => {
    const out = await this.inTime(rule, text, timeoutMs);
    if (out !== false && !this.proven(rule, text)) this.proofs = [...this.proofs.slice(-15), { regex: rule.regex, flags: rule.flags, text }];
    return out;
  };

  /** Darf das Muster auf diesem Text auf den Fensterfaden? */
  private async fits(rule: PatternRule, text: string): Promise<boolean> {
    return (await this.probe(rule, text, this.o.settings().budgetMs)) !== false;
  }

  /** Die Proben im Worker: erst Wachstum, dann der gemerkte Text. `null`: das Muster darf laufen; sonst, was aus der Runde wird. */
  private async refusal(rule: PatternRule, text: string, stale: () => boolean, anyGrowth = false): Promise<((version: Version) => Version) | null> {
    const growth = anyGrowth ? { ok: true as const } : await this.growth(rule);
    if (stale()) return null;
    if (growth === "no-worker") return uncheckedVersion;
    if (!growth.ok) return (v) => tooSlowVersion(v, growth, true);
    if (await this.fits(rule, text)) return null;
    return this.noWorker ? uncheckedVersion : (v) => this.tooSlowOn(v, text);
  }

  private tooSlowOn(version: Version, text: string): Version {
    return tooSlowVersion(version, { ms: this.o.settings().budgetMs, sampleChars: text.length, longestLine: text.split("\n").reduce((max, line) => Math.max(max, line.length), 0) });
  }

  /** Jede wartende Runde auf dem gemerkten Text proben und dann rechnen. Ein Durchgang zur Zeit; wer dazukommt, wartet auf denselben. */
  private settle(): Promise<void> {
    // Ein Fehler darf die nächste Probe nicht aufhalten.
    this.settling ??= this.settleRounds().finally(() => { this.settling = null; });
    return this.settling;
  }

  private async settleRounds(): Promise<void> {
    // Erst nach dem `setSession` des Aufrufers (auch des Kits).
    await Promise.resolve();
    while (!this.destroyed) {
      if (this.panelHost.busy()) {
        await this.panelHost.settled();
        await this.macrotask.pause();
        continue;
      }
      const waiting = this.session().rounds.rounds.find((v) => v.pending === true);
      if (waiting === undefined) break;
      const s = this.bound();
      if (s === null || s.pin === null) break;
      // Ohne gemerkten Text (Verlauf im frischen Fenster): Ziel und Text jetzt festhalten, ein Notizwechsel waehrend der Probe aendert sie dann nicht.
      if (this.session().pin === null) {
        if (!this.put(s)) break;
        continue;
      }
      const text = s.pin.text;
      let stale = false;
      const superseded = new Promise<"stale">((done) => { this.supersede = () => { stale = true; done("stale"); }; });
      const refuse = this.proven(waiting.rule, text) ? null : await Promise.race([this.refusal(waiting.rule, text, () => stale, waiting.growthAccepted === waiting.rule.regex), superseded]);
      this.supersede = null;
      if (refuse === "stale") continue;
      // Waehrend der Probe koennen Text, Regel oder ein Lauf dazugekommen sein: dann von vorn.
      const now = this.session();
      const index = now.rounds.rounds.findIndex((v) => v.turnId === waiting.turnId && v.pending === true);
      const version = now.rounds.rounds[index];
      if (this.destroyed || this.panelHost.busy() || version === undefined || now.pin?.text !== text || version.rule.regex !== waiting.rule.regex || version.rule.flags !== waiting.rule.flags) continue;
      const ready: Version = { ...version, pending: false };
      const next = refuse === null ? evaluateVersion(ready, text, this.clock(), this.stepOptions()) : refuse(ready);
      const done: RuleSession = { ...now, rounds: { rounds: now.rounds.rounds.map((v, i) => (i === index ? next : v)), active: now.rounds.active } };
      this.fieldSet?.(done);
      // Ein `ctx` von frueher schreibt nichts mehr: dann wie bisher, mit Neuzeichnen.
      if (this.session() !== done && !this.panelHost.setSession(done)) break;
    }
  }

  session(): RuleSession {
    return this.panelHost.session();
  }

  activeVersion(): Version | null {
    return activeRound(this.session().rounds);
  }

  onChange(listener: (change: DeskChange) => void): () => void {
    return this.changes.on(listener);
  }

  private changed(change: DeskChange): void {
    this.changes.emit(change);
  }

  /** Meldet das Plugin beim Entladen: Lauf abbrechen, Statusleiste abhängen, Pause schließen. */
  destroy(): void {
    this.destroyed = true;
    this.panelHost.destroy();
    this.macrotask.close();
    this.changes.clear();
  }

  /** `pin`: worauf gerechnet wird. */
  private stepOptions(pin: Pin | null = this.session().pin): StepOptions {
    const s = this.o.settings();
    return { ...(pin === null ? {} : { within: withinOf(pin) }), spareMarks: s.changeReview === "in-note", sampleChars: s.sampleChars, budgetMs: s.budgetMs, maxHits: MAX_HITS, systemPrompt: s.systemPrompt, diagnosePrompt: s.diagnosePrompt,
      // Jede Ablehnung stoesst die Probe an; ohne wartende Runde endet der Durchgang sofort.
      proven: (rule, text) => {
        if (this.proven(rule, text)) return true;
        void this.settle();
        return false;
      } };
  }

  private clock(): Pick<StepDeps, "now" | "newTurnId"> {
    return { now: () => this.o.now(), newTurnId: () => this.o.newTurnId() };
  }

  private get inTime(): RunCheck {
    return this.o.inTime ?? ((rule, text, timeoutMs, maxHits) => runsInTime(rule, text, timeoutMs, {}, () => { this.noWorker = true; }, maxHits));
  }

  private get growth(): GrowthCheck {
    return this.o.growth ?? ((rule) => growthCheck(rule));
  }

  /** Fuer die Laeufe ueber Dateien: beide rechnen nur auf Texten, die im Worker fertig wurden, deshalb ohne Zeilendeckel. */
  private evalOptions(): EvalOptions {
    const o = this.stepOptions();
    return { budgetMs: o.budgetMs, maxHits: o.maxHits, now: () => Date.now() };
  }

  /** Was Rahmen und Schreibwege vom Plugin brauchen. */
  panelDeps(): PromptPanelDeps {
    const { llm } = this.o;
    const { legacy, runLabel, strings } = runOptions();
    return {
      app: this.app,
      history: this.history.step,
      lang: this.uiLang(),
      llm,
      thinking: {
        family: () => llm.source().family,
        backend: () => llm.source().backend,
        current: () => thinkingFor(this.o.settings().request, "structured", llm.thinkingContext()),
        onLevel: () => onLevelFor(this.o.settings().request, "structured"),
        setLevel: async (level) => {
          const current = this.o.settings();
          current.request = withThinkingLevel(current.request, "structured", level, llm.thinkingContext());
          await this.o.saveSettings();
        },
        // Pflichtfeld des Kit-Typs, ohne Wirkung: die Zeile zeigt die Stufen immer als Dropdown.
        levelPicker: () => false,
      },
      readTargetText: (target) => (target.kind === "file" || target.kind === "selection" ? readNoteText(obsidianWritePorts(this.app), target.path).catch(() => null) : Promise.resolve(null)),
      openSettings: () => { this.openSettings(); },
      pluginId: PLUGIN_ID,
      snapshots: { legacy, runLabel, strings },
      accept: {
        app: this.app,
        ports: obsidianWritePorts(this.app),
        lastEditor: () => mainMarkdownView(this.app)?.view ?? null,
        strings: resolveAcceptStrings({ lang: this.uiLang() }),
        readingMode: "refuse",
      },
      changeReview: this.noticingPartly(changeReviewStep({
        mode: () => this.o.settings().changeReview,
        inNote: async (request) => {
          const verdict = await createInNoteReview({ strings: () => ({ lang: this.uiLang() }) })(request);
          this.marked = verdict.action === "apply" ? (verdict.message ?? null) : null;
          return verdict;
        },
      })),
      strings: transmutePanelStrings(),
    };
  }

  private noticingPartly(step: ChangeReviewStep): ChangeReviewStep {
    return (app, lang) => {
      const inner = step(app, lang);
      return { ...inner, hook: async (request) => {
        const verdict = await inner.hook(request);
        this.partly = verdict.action === "apply" && verdict.text !== request.after;
        return verdict;
      } };
    };
  }

  private openSettings(): void {
    openPluginSettings(this.app, this.o.plugin.manifest.id);
  }

  // ── Ziel und Textstand ─────────────────────────────────────────────────────

  /** Das Ziel, das gerade angeboten wird: nie ein Fehler, ohne Notiz (und beim ganzen Vault) „neu“. */
  currentTarget(scope: ScopeKind): Target {
    if (scope === "vault") return NEW_TARGET;
    const note = mainMarkdownView(this.app);
    if (note === null) return NEW_TARGET;
    if (scope === "selection") {
      const capture = captureSelection(this.app, { strings: this.selectionStrings() });
      if (capture.ok) return capture.target;
    }
    return { kind: "file", path: note.file.path, label: note.file.basename };
  }

  /** Blattwechsel: das Ziel anbieten (mit offenen Runden hält der Halter das alte). */
  offerCurrent(): void {
    const target = this.currentTarget(this.session().scope);
    if (sameTarget(this.session().target, target) && !this.panelHost.kept()) return;
    this.panelHost.offer(target);
  }

  private selectionStrings(): { noNote: string; readingMode: string; noSelection: string; label: (name: string) => string } {
    return { noNote: t("error.noEditor"), readingMode: t("error.readingMode"), noSelection: t("error.noSelection"), label: (name) => t("view.targetSelection", name) };
  }

  /** Liest den Arbeitsbereich JETZT. Meldet den Grund, wenn es nicht geht. */
  readPin(scope: ScopeKind): { ok: true; target: Target; pin: Pin } | { ok: false; message: string } {
    if (scope === "vault") {
      const sample = this.vaultSample;
      if (sample === null) return { ok: false, message: t("view.noCandidates") };
      // Die Stichprobe ist schon in der Modellfassung gebaut (`buildVaultSample`).
      return { ok: true, target: NEW_TARGET, pin: { text: sample.text, modelText: sample.text, name: sample.label, baseOffset: 0 } };
    }
    if (scope === "selection") {
      const capture = captureSelection(this.app, { strings: this.selectionStrings() });
      if (!capture.ok) return { ok: false, message: capture.message };
      const full = capture.view.editor.getValue();
      const from = capture.view.editor.posToOffset(capture.target.from);
      const text = capture.target.text;
      return {
        ok: true, target: capture.target,
        pin: { text, modelText: machineReadRange(full, from, from + text.length), name: capture.view.file?.basename ?? capture.target.path, baseOffset: from, full, ...this.readFrom(capture.target.path) },
      };
    }
    const note = mainMarkdownView(this.app);
    if (note === null) return { ok: false, message: t("error.noEditor") };
    const read = readScope(note.view, "file");
    if (read.kind !== "ok") return { ok: false, message: t("error.readingMode") };
    return {
      ok: true,
      target: { kind: "file", path: note.file.path, label: note.file.basename },
      pin: { text: read.text, modelText: machineReadText(read.text), name: note.file.basename, baseOffset: 0, ...this.readFrom(note.file.path) },
    };
  }

  private readFrom(path: string): Pick<Pin, "from"> {
    const file = this.app.vault.getFileByPath(path);
    return file === null ? {} : { from: { file, at: this.stamp() } };
  }

  /** Die Runden an `pin`; ihre Treffer stehen bisher auf `was`. Ein Muster steht danach wartend da, bis der Worker es auf diesem Text geschafft hat. */
  private repinned(rounds: Rounds<Version>, pin: Pin, was: Pin | null): Rounds<Version> {
    const from = was ?? pin;
    return { rounds: rounds.rounds.map((v) => (v.problem?.kind === "too-slow" || v.pending === true ? v : evaluateVersion(v, pin.text, this.clock(), this.stepOptions(pin), from.text, withinOf(from)))), active: rounds.active };
  }

  private put(next: RuleSession): boolean {
    if (!this.panelHost.setSession(next)) return false;
    // Ein Ziel, das gerade gesetzt wurde, hebt ein früher zurückgehaltenes Angebot auf.
    this.panelHost.offer(next.target);
    return true;
  }

  /** Der Bereich ist gewechselt. Ohne Runde zeigt das Fenster das neue Ziel; mit Runden wandert die Regel mit und rechnet am neuen Text. */
  async setScope(scope: ScopeKind): Promise<void> {
    if (this.panelHost.busy()) return;
    const old = this.session();
    this.rememberNote(old);
    if (scope === "vault") {
      this.put({ ...old, scope, target: NEW_TARGET, pin: old.rounds.rounds.length === 0 ? null : old.pin });
      await this.refreshCandidates();
      const s = this.session();
      const read = this.readPin("vault");
      if (s.scope === "vault" && s.rounds.rounds.length > 0 && read.ok && !samePlace(s.pin, read.pin)) this.put({ ...s, pin: { ...read.pin, ...(s.pin?.from === undefined ? {} : { from: s.pin.from }) }, rounds: this.repinned(s.rounds, read.pin, s.pin) });
      return this.settle();
    }
    if (old.rounds.rounds.length === 0) {
      this.put({ ...old, scope, pin: null, target: this.currentTarget(scope) });
      return;
    }
    const read = this.readPin(scope);
    if (!read.ok) { new Notice(read.message); return; }
    const entered = old.scope === "vault" || old.pin?.from?.file !== read.pin.from?.file;
    const rounds = !entered && samePlace(old.pin, read.pin) ? old.rounds : this.repinned(entered ? this.withKept(old.rounds, read.pin, old.pin) : old.rounds, read.pin, old.pin);
    this.put({ ...old, scope, target: read.target, pin: read.pin, rounds });
    return this.settle();
  }

  /** Was die Person in der offenen Notiz selbst gewählt hat, kommt an die Stelle der gemerkten Liste dieser Notiz: So beginnt sie im ganzen Vault. */
  private rememberNote({ scope, pin, rounds }: RuleSession): void {
    const patterns = [...this.picked];
    this.picked.clear();
    if (scope === "vault" || pin?.from === undefined) return;
    const { file, at } = pin.from;
    for (const pattern of patterns) {
      const version = [activeRound(rounds), ...[...rounds.rounds].reverse()].find((v) => v !== null && patternKey(v.rule) === pattern);
      const shown = version ? shownList(version, pin.text, withinOf(pin)) : null;
      if (shown === null) continue;
      // Die gezeigte Vorschau hat noch die alten Häkchen: Sie darf so nicht geschrieben werden.
      if (this.previewKey !== null && this.listedPattern === pattern && this.shownIn(file) !== null) this.dropPreview();
      const kept = this.keptOf(pattern);
      this.followRenames(kept);
      // Liegt eine ältere Liste dahinter, bleibt auch „ohne Häkchen“ stehen: Sonst gälte an der Stelle wieder deren Häkchen.
      const mine = shown.older === undefined ? chosenOf(shown, this.spared()) : shown;
      kept.files.set(file.path, { ...relisted(kept.files.get(file.path), { ...mine, at }, kept.missing), file });
    }
  }

  /** Die Runden mit den Häkchen, die die Notiz von `pin` zu ihrem Muster zuletzt hatte. Kommt die Person aus einer anderen Notiz (`was`), gilt deren Liste dahinter weiter: Eine Zeile kann mitgekommen sein. */
  private withKept(rounds: Rounds<Version>, { from }: Pin, was: Pin | null): Rounds<Version> {
    if (from === undefined) return rounds;
    return { ...rounds, rounds: rounds.rounds.map((version) => {
      const pattern = patternKey(version.rule);
      const kept = this.kept.get(pattern);
      if (kept !== undefined) this.followRenames(kept);
      const list = (this.listedPattern === pattern ? this.shownIn(from.file) : null) ?? kept?.files.get(from.file.path);
      if (list === undefined) return version;
      const others = was === null || was.from?.file === from.file ? [] : layersBefore(version, was.text, withinOf(was), this.spared());
      const { picked: _picked, ...rest } = version;
      return { ...rest, carried: [...layersOfKept(list), ...others] };
    }) };
  }

  /** Die Liste dieser Notiz in der Vorschau, die gerade dasteht. */
  private shownIn(file: TFile): KeptFile | null {
    for (const { path, hits, selected, complete } of this.vault.files) {
      const shown = this.previewed.get(path);
      if (complete && shown?.file === file) return { ...shown, hits, selected };
    }
    return null;
  }

  private spared(): Spared { return sparedIn({ spareMarks: this.o.settings().changeReview === "in-note" }); }

  /** `fresh` des Halters: nach einem Übernehmen die gemerkte Sitzung (Regel bleibt), sonst leer auf dem angebotenen Ziel. */
  private fresh(target: Target): RuleSession {
    const carried = this.next;
    this.next = null;
    if (carried !== null) return carried;
    // Der Halter ruft `fresh` erst nach seinem Bau (die Startsitzung kommt als zweites Argument): `session()` ist hier die alte Sitzung.
    const scope = this.session().scope;
    this.clearVaultResults();
    return { target: target.kind === "new" ? this.currentTarget(scope) : target, rounds: EMPTY_ROUNDS, scope, pin: null };
  }

  private forget(): void {
    this.next = null;
    this.after = null;
    this.marked = null;
    this.partly = false;
  }

  // ── Handregeln ─────────────────────────────────────────────────────────────

  /** Die Sitzung für eine Regel ohne Modell: gebunden an den gemerkten Text, sonst an den jetzigen. */
  private bound(): RuleSession | null {
    const s = this.session();
    if (s.rounds.rounds.length > 0 && s.pin !== null) return s;
    const read = this.readPin(s.scope);
    if (!read.ok) { new Notice(read.message); return null; }
    return { ...s, target: read.target, pin: read.pin };
  }

  /** „oder die Regel selbst schreiben“: eine leere Handrunde anhängen. */
  startManual(): void {
    if (this.panelHost.busy()) return;
    const s = this.bound();
    if (s === null) return;
    const blank = versionAt(manualRounds(this.clock()).rounds, 0);
    this.put({ ...s, rounds: { rounds: [...s.rounds.rounds, blank], active: s.rounds.rounds.length } });
  }

  /** Ein gespeichertes Muster: eine neue Handrunde mit seinen Feldern, der Verlauf davor bleibt. */
  async loadPreset(preset: PresetDef): Promise<boolean> {
    if (this.panelHost.busy()) return false;
    const s = this.bound();
    if (s === null || s.pin === null) return false;
    const patch: Partial<RuleDraft> = { regex: preset.regex, flags: preset.flags, replacement: preset.replacement };
    const ok = this.put({ ...s, rounds: presetRounds(s.rounds, patch, s.pin.text, this.clock(), this.stepOptions(s.pin), preset.fromModel === true) });
    await this.settle();
    return ok;
  }

  /** Die Handbearbeitung der Regel-Felder als nächste Sitzung (die Felder setzen sie über ihr eigenes `ctx`, damit sie stehen bleiben). */
  edited(s: RuleSession, patch: Partial<RuleDraft>, fieldSet: ((s: RuleSession) => void) | null = null): RuleSession {
    this.fieldSet = fieldSet;
    if (s.pin === null) return s;
    const rounds = editRounds(s.rounds, patch, s.pin.text, this.clock(), this.stepOptions(s.pin));
    if (rounds === s.rounds) return s;
    const before = activeRound(s.rounds)?.rule;
    const after = activeRound(rounds)?.rule;
    if (before?.regex !== after?.regex || before?.flags !== after?.flags) { this.rememberNote(s); this.supersede?.(); }
    if (rounds.rounds.some((v) => v.pending === true)) void this.settle();
    return { ...s, rounds };
  }

  private step(next: (rounds: Rounds<Version>, text: string) => Rounds<Version>): void {
    const s = this.session();
    if (s.pin === null) return;
    const rounds = next(s.rounds, s.pin.text);
    if (rounds !== s.rounds) this.panelHost.setSession({ ...s, rounds });
  }

  /** „Trotzdem ausführen“: das Muster wartet danach auf die Probe im Worker. */
  async acceptRisk(): Promise<void> {
    this.step((r, text) => acceptRiskRounds(r, text, this.clock(), this.stepOptions()));
    await this.settle();
  }

  async applyFix(): Promise<void> {
    this.step((r, text) => applyFixRounds(r, text, this.clock(), this.stepOptions()));
    await this.settle();
  }

  private pickedHere(): void {
    const version = this.activeVersion();
    if (version !== null && this.session().scope !== "vault") this.picked.add(patternKey(version.rule));
  }

  toggle(index: number): void { this.pickedHere(); this.step((r) => toggleRound(r, index, this.session().scope === "selection")); }

  setAll(value: boolean): void { this.pickedHere(); this.step((r) => selectAllRound(r, value, this.session().scope === "selection")); }

  // ── Lauf ───────────────────────────────────────────────────────────────────

  /** Die Ports eines Laufs: das Modell strömt in den Antwortbereich des Rahmens, ein zweiter Versuch beginnt ihn neu. */
  private runDeps(call: HostRunCall<RuleSession>, seen: { streamed: boolean; noEndpoint: string | null }): StepDeps {
    let calls = 0;
    return {
      ...this.clock(),
      inTime: this.probe,
      growth: this.growth,
      match: this.o.match,
      complete: async (messages, feature, turnId) => {
        if (calls++ > 0) call.io.clearAnswer();
        seen.streamed = false;
        const out = await this.o.complete(messages, feature, turnId, {
          signal: call.signal,
          onToken: (text) => { seen.streamed = true; call.io.onToken(text); },
          onReasoning: (text) => { call.io.onReasoning(text); },
          onContentReset: () => { seen.streamed = false; call.io.onContentReset(); },
        });
        if (out.noEndpoint !== undefined) seen.noEndpoint = out.noEndpoint;
        return out.result;
      },
    };
  }

  private async run(call: HostRunCall<RuleSession>): Promise<HostRunResult<RuleSession>> {
    let s = call.session;
    if (s.rounds.rounds.length === 0 || s.pin === null) {
      if (s.scope === "vault" && this.vaultSample === null) await this.refreshCandidates();
      if (call.signal.aborted) return { ok: false, kind: "aborted" };
      const read = this.readPin(s.scope);
      if (!read.ok) return { ok: false, kind: "error", message: read.message };
      s = { ...s, target: read.target, pin: read.pin };
    }
    const pin = s.pin;
    if (pin === null) return { ok: false, kind: "error", message: t("error.noEditor") };
    call.io.start();
    const seen: { streamed: boolean; noEndpoint: string | null } = { streamed: false, noEndpoint: null };
    const deps = this.runDeps(call, seen);
    const input = { text: pin.text, modelText: pin.modelText, target: this.targetField };
    const out = s.rounds.rounds.length === 0
      ? await generateRule(call.instruction, input, deps, this.stepOptions(pin))
      : await refineRule(s.rounds, call.instruction, input, deps, this.stepOptions(pin));
    if (call.signal.aborted) return { ok: false, kind: "aborted" };
    if (seen.noEndpoint !== null) return { ok: false, kind: "no-endpoint", detail: seen.noEndpoint };
    if (!out.ok) {
      // Die Rohantwort bleibt im Antwortbereich stehen (ohne Strom käme sie sonst nie dorthin).
      if (out.raw !== null && !seen.streamed) call.io.onToken(out.raw);
      return { ok: false, kind: "error", message: t(out.messageKey, ...out.args) };
    }
    const found = activeRound(out.rounds)?.hits.length ?? 0;
    return { ok: true, session: { ...s, rounds: out.rounds }, message: t("view.matches", found) };
  }

  /** „Warum trifft das nicht?“: ein Lauf des Rahmens, ohne neue Runde. */
  diagnose(): void {
    const s = this.session();
    const version = activeRound(s.rounds);
    if (version === null || s.pin === null || !canDiagnose(version)) return;
    this.failure = null;
    const started = this.panelHost.start("", async (call) => {
      const current = call.session;
      const index = current.rounds.active;
      const target = activeRound(current.rounds);
      const pin = current.pin;
      if (target === null || pin === null) return { ok: false, kind: "error", message: t("error.noEditor") };
      call.io.start();
      const seen: { streamed: boolean; noEndpoint: string | null } = { streamed: false, noEndpoint: null };
      const diagnosis = await diagnoseVersion(target, { text: pin.text, modelText: pin.modelText }, this.runDeps(call, seen), this.stepOptions());
      if (call.signal.aborted) return { ok: false, kind: "aborted" };
      if (seen.noEndpoint !== null) return { ok: false, kind: "no-endpoint", detail: seen.noEndpoint };
      const rounds = settleDiagnosis(current.rounds, index, target.rule.regex, diagnosis);
      if (diagnosis.kind === "failed") this.failure = t(diagnosis.messageKey, ...diagnosis.args);
      return { ok: true, session: { ...current, rounds }, message: this.failure ?? t("view.diagnosed") };
    });
    // `settled`, nie `panelHost.subscribe`: jede Anmeldung dort zählt als offenes Fenster, und der Eintrag der Statusleiste bliebe aus.
    if (started) void this.panelHost.settled().then(() => {
      if (this.failure !== null) this.panelHost.setStatus("error", this.failure);
      this.failure = null;
    });
  }

  // ── Schreibwege ────────────────────────────────────────────────────────────

  /** Die Wege der Fußzeile: in der Notiz „Anwenden“ (Rahmen: prüfen, Schnappschuss, ein Undo-Schritt) und „Muster kopieren“; beim ganzen Vault schreibt der Knopf im Vault-Rumpf. */
  ways(s: RuleSession): PromptPanelAnyWay<RuleSession>[] {
    const copy: PromptPanelAnyWay<RuleSession> = {
      id: "copy",
      label: t("view.copyRule"),
      blockedReason: (x) => ((activeRound(x.rounds)?.rule.regex ?? "") === "" ? t("view.nothingToCopy") : null),
      apply: (x) => this.copyRule(x),
    };
    if (s.scope === "vault") return [copy];
    const apply: PromptPanelAnyWay<RuleSession> = {
      id: "apply",
      label: t("view.apply"),
      kind: () => "refine",
      blockedReason: (x) => this.blocked(x),
      spec: {
        compute: (current, around) => this.compute(s, current, around),
        // Nur ein Teil angenommen: Die Mischung kann etwas enthalten, das in keiner der beiden Fassungen aktiv war.
        settle: (text, current, around) => { const rule = activeRound(s.rounds); return rule !== null && !fromModel(rule) ? text : quietMixed(text, current, parseYaml, around); },
      },
    };
    return [apply, copy];
  }

  /** Bereich „Auswahl“: Warum der Rahmen dort, wo er gleich schriebe, nicht schreiben darf (Schlüssel seiner Meldung). Er vergleicht nur den Text. Über die Auswahl ist schon geschrieben worden, und
   *  der neue Text beginnt mit dem alten: Die Ersetzung stünde sonst zweimal da. Oder der Text kommt mehrfach vor: Eine gleich lautende Zeile kann an den Platz der markierten gerückt sein.
   *  Fehlt der Text dort ganz, meldet der Rahmen es selbst. */
  private async strayed({ target, pin }: RuleSession): Promise<"selectionChanged" | "selectionMoved" | null> {
    if (target.kind !== "selection" || pin === null || pin.full === undefined) return null;
    const read = await readNoteText(obsidianWritePorts(this.app), target.path).catch(() => null);
    if (read === null) return null;
    // Der gemerkte Text kommt aus dem Editor; von der Platte gelesen kann der jetzige Windows-Umbrüche tragen.
    const now = read.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    if (now === pin.full) return null;
    if (pin === this.spent) return "selectionChanged";
    // Auch wenn er jetzt einmal dasteht: War er beim Markieren mehrfach da, kann die markierte Stelle die gelöschte sein.
    const once = (note: string): boolean => note.indexOf(pin.text) === note.lastIndexOf(pin.text);
    if (once(now) && once(pin.full)) return null;
    const found = locateSpan(now, target.from, target.to, target.text, target.noteLines);
    return "problem" in found || offsetOfPos(now, found.from) === placeIn(withinOf(pin), pin.text, now) ? null : "selectionMoved";
  }

  private blocked(s: RuleSession): string | null {
    if (s.target.kind !== "file" && s.target.kind !== "selection") return t("error.noEditor");
    const version = activeRound(s.rounds);
    if (version === null) return null;
    if (version.pending === true) return t("view.checking");
    if (version.problem !== null) return problemText(version.problem, this.uiLang(), t);
    return version.hits.some((_, i) => version.selected[i] === true) ? null : t("view.nothingSelected");
  }

  /** Nicht auf die alten Positionen vertrauen: die Regel gegen den jetzigen Text neu ausführen und nur schreiben, wenn dieselben Ersetzungen herauskommen wie in der Vorschau. */
  private compute(s: RuleSession, current: string | null, around?: { before: string; after: string }): { ok: true; text: string } | { ok: false; problem: string } {
    const version = activeRound(s.rounds);
    if (version === null || s.pin === null) return { ok: false, problem: t("error.noteChanged") };
    if (current === null) return { ok: false, problem: t("error.noteGone", s.pin.name) };
    const fresh = revalidateVersion(version, s.pin.text, current, this.clock(), this.stepOptions());
    if (fresh.kind !== "ok") {
      // Trägt die Notiz einen Text, den der Worker noch nicht sah (`unproven`), wird erst geprobt: die Liste kommt dann mit der Probe.
      void this.showCurrent(s, current);
      return { ok: false, problem: t(fresh.kind === "unproven" ? "error.noteChecking" : "error.noteChangedRefreshed") };
    }
    const count = fresh.hits.filter((_, i) => version.selected[i] === true).length;
    const proposal = ruleWriter(version)(current, fresh.hits, version.selected, around);
    // Muster, Flags und Ersetzung bleiben stehen (ein zweites Anwenden mit kleiner Korrektur braucht keine neue Anfrage); „Neu“ räumt bewusst weg.
    this.next = { ...s, rounds: { rounds: [version], active: 0 } };
    this.after = async () => {
      this.spent = s.target.kind === "selection" ? s.pin : null;
      // Im Dialog Abgelehntes steht nicht in der Notiz: dann stimmt die Zahl nicht.
      new Notice(this.marked ?? (this.partly ? t("view.appliedReviewed") : t("view.applied", count)));
      // Die Liste endete vor dem Ende der Notiz: was dahinter steht, ist nicht ersetzt.
      if (version.timedOutAtLine !== null) new Notice(t("view.partialWarning", version.timedOutAtLine + 1));
      await this.followAfterWrite(s);
    };
    return { ok: true, text: proposal };
  }

  /** Nach einer Ablehnung die Listen aller Runden am jetzigen Text neu rechnen (`carrySelection`: Abgewähltes bleibt es) und sagen, was die Person jetzt sieht. */
  private async showCurrent(s: RuleSession, text: string): Promise<void> {
    await this.panelHost.settled();
    const now = this.session();
    if (now.pin === null || now.rounds !== s.rounds) return;
    const pin = movedOn(now.pin, text);
    this.panelHost.setSession({ ...now, pin, rounds: this.repinned(now.rounds, pin, now.pin) });
    await this.settle();
    const shown = this.activeVersion();
    if (shown === null || this.session().pin?.text !== text || this.panelHost.busy()) return;
    this.panelHost.setStatus("error", shown.problem === null ? withUnticked(t("error.noteChangedRefreshed"), shown.selected) : problemText(shown.problem, this.uiLang(), t));
  }

  /** Die Liste ist leer, weil „Anwenden“ eben alles ersetzt hat: dasselbe Muster auf dem Text, den der Lauf hinterlassen hat. */
  replacedAll({ rule, hits }: Version): boolean {
    const done = this.replaced;
    return done !== null && hits.length === 0 && rule.regex === done.regex && rule.flags === done.flags && this.session().pin?.text === done.text;
  }

  /** Bei „Ganze Notiz“ zieht der gemerkte Textstand auf den frischen Inhalt nach, sonst rechnete eine Handänderung noch gegen den Text von vorher. Bei „Auswahl“ bleibt der alte Anker: dort meldet ein
   *  zweites Anwenden zu Recht „geändert“. */
  private async followAfterWrite(s: RuleSession): Promise<void> {
    if (s.scope !== "file" || s.target.kind !== "file") return;
    const text = await readNoteText(obsidianWritePorts(this.app), s.target.path).catch(() => null);
    const now = this.session();
    if (text === null || now.pin === null || now.target.kind !== "file" || now.target.path !== s.target.path) return;
    const pin = movedOn(now.pin, text);
    // Mit den Marken „in der Notiz“ ist noch nichts ersetzt, sondern erst vorgeschlagen.
    const rule = activeRound(now.rounds)?.rule;
    this.replaced = this.marked === null && rule !== undefined ? { regex: rule.regex, flags: rule.flags, text: pin.text } : null;
    this.panelHost.setSession({ ...now, pin, rounds: this.repinned(now.rounds, pin, now.pin) });
  }

  async copyRule(s: RuleSession): Promise<void> {
    const version = activeRound(s.rounds);
    if (version === null) return;
    // effectiveFlags, nicht rule.flags: kopiert wird, was wirklich läuft.
    const text = `/${version.rule.regex}/${effectiveFlags(version.rule.flags)}`;
    await copyToClipboard(text, { copiedMessage: t("view.copied"), failedMessage: (_reason, err) => t("view.copyFailed", errorMessage(err)) });
  }

  // ── Zurücksetzen ───────────────────────────────────────────────────────────

  /** „Zurücksetzen“ verwirft die Runden, deshalb dort mit Rückfrage; ohne Runde gibt es nichts zu verlieren. Der getippte Auftrag bleibt stehen. */
  async resetWithConfirm(): Promise<void> {
    if (this.panelHost.busy()) return;
    if (this.session().rounds.rounds.length > 0) {
      const message = t("view.resetConfirmBody");
      const ok = this.o.confirm
        ? await this.o.confirm(message)
        : await confirmAction(this.app, { title: t("view.resetConfirmTitle"), message, confirmLabel: t("view.reset"), cancelLabel: t("view.cancel") });
      if (!ok) return;
    }
    this.panelHost.startNew();
  }

  // ── Vault ──────────────────────────────────────────────────────────────────

  private clearVaultResults(): void {
    this.previewTicket++;
    this.previewKey = null;
    this.kept.clear();
    this.picked.clear();
    this.clearList();
    this.vault.run = RUN_IDLE;
    this.vault.outcome = EMPTY_OUTCOME();
    this.lastSnapshot = null;
  }

  private clearList(): void {
    this.previewed.clear();
    this.vault.pending = true;
    this.vault.files = [];
    this.vault.totalHits = 0;
    this.vault.expanded.clear();
  }

  private previewKeyOf(rule: RuleDraft): string {
    return JSON.stringify([ruleKey(rule), this.vault.filter]);
  }

  /** Merkt sich vor dem Räumen der Liste, was die Person gewählt hat; von einer Datei, in der alles steht, wie es begann, nur den Text. Unvollständige Listen sind es von selbst, das ist keine Wahl. */
  private keepUnticked(): void {
    const kept = this.keptOf(this.listedPattern);
    const spared = this.spared();
    for (const { path, hits, selected, complete } of this.vault.files) {
      const shown = this.previewed.get(path);
      if (shown === undefined || !complete) continue;
      kept.files.set(path, { ...shown, ...chosenOf({ text: shown.text, hits, selected }, spared) });
    }
    this.followRenames(kept);
  }

  private keptOf(pattern: string): KeptPreview {
    const kept = this.kept.get(pattern) ?? nothingKept();
    this.kept.set(pattern, kept);
    return kept;
  }

  /** Die gemerkten Listen des Musters, das jetzt dran ist. Die des vorigen bleiben nur, wenn darin etwas abgewählt ist: Sie halten den Text jeder Notiz. */
  private keptFor(pattern: string): KeptPreview {
    const last = this.kept.get(this.listedPattern);
    if (last !== undefined && last.missing.size === 0 && !allLists(last).some(hasChoice)) this.kept.delete(this.listedPattern);
    const kept = this.keptOf(pattern);
    this.followRenames(kept);
    return kept;
  }

  private followRenames(kept: KeptPreview): void {
    // Beim Umbenennen und Verschieben behält Obsidian das `TFile` und ändert dessen Pfad: die Liste zieht mit, was auch immer am Text geschah. Von außen verschoben (Sync, Finder) ist es eine neue
    // Datei, dann ordnet `carryLists` nach dem Text zu.
    const lists = [...kept.files].map(([path, listed]) => ({ path, listed, now: listed.file !== null && this.app.vault.getFileByPath(listed.file.path) === listed.file ? listed.file.path : null }));
    const files = new Map(lists.flatMap(({ listed, now }) => (now === null ? [] : [[now, listed] as const])));
    for (const { path, listed, now } of lists) {
      if (now !== null) continue;
      if (files.has(path)) kept.gone.push({ path, listed, gone: true });
      else files.set(path, listed);
    }
    kept.files = files;
  }

  /** Tragen aktive Runde und Filter etwas anderes als die Vorschau, fällt die Liste weg; Ergebnis und „Rückgängig“ des letzten Schreibens bleiben stehen. */
  syncPreview(): void {
    if (this.previewKey === null || this.panelHost.busy()) return;
    const rule = this.activeVersion()?.rule;
    if (rule !== undefined && this.previewKeyOf(rule) === this.previewKey) return;
    this.dropPreview();
  }

  private dropPreview(): void {
    this.keepUnticked();
    // Ein abgebrochener Lauf kann noch zu Ende rechnen: Seine Liste gehört zum alten Filter oder Muster.
    this.previewTicket++;
    this.previewKey = null;
    this.clearList();
    this.vault.run = RUN_IDLE;
    this.vault.outcome = { ...this.vault.outcome, unreadable: [], incomplete: [] };
  }

  setFilter(patch: Partial<FileFilter>): Promise<void> {
    this.vault.filter = { ...this.vault.filter, ...patch };
    this.syncPreview();
    this.changed("body");
    return this.refreshCandidates();
  }

  private folderChoices(): string[] {
    const out = new Set<string>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      const dir = vaultDirname(file.path);
      if (dir) out.add(dir);
    }
    return [...out].sort();
  }

  /** Die Notizen, die der Filter jetzt trifft. */
  private listVault(): void {
    this.vaultPaths = listCandidates(this.app, this.vault.filter);
    this.vault.candidates = this.vaultPaths.length;
    this.vault.total = this.app.vault.getMarkdownFiles().length;
  }

  /** Kandidaten, Vervollständigungen und Beispieltext zum aktuellen Filter; der jüngste Aufruf gewinnt. */
  async refreshCandidates(): Promise<void> {
    const ticket = ++this.candidateTicket;
    this.listVault();
    this.vault.folders = this.folderChoices();
    this.vault.tags = allTags(this.app);
    const sample = await this.buildVaultSample();
    if (ticket !== this.candidateTicket) return;
    this.vaultSample = sample;
    this.changed("candidates");
  }

  /** Der Beispieltext für den Prompt: die offene Notiz gewinnt, aber nur, wenn der Filter sie einschließt. Er ist die Modellfassung (offene Änderungsmarken in abgelehnter Form). */
  private async buildVaultSample(): Promise<{ text: string; label: string } | null> {
    const source = chooseSampleSource(mainMarkdownView(this.app)?.file.path ?? null, this.vaultPaths);
    if (source.kind === "none") return null;
    const read = makeReader(this.app);
    const paths = source.kind === "active" ? [source.path] : source.paths;
    const parts: { path: string; text: string }[] = [];
    for (const path of paths) {
      const text = await read(path);
      if (text !== null) parts.push({ path, text: machineReadText(text) });
    }
    if (parts.length === 0) return null;
    const label = source.kind === "active" ? t("view.sampleFrom", parts[0]?.path ?? "") : t("view.sampleFromMany", String(parts.length));
    return { text: buildSample(parts, this.o.settings().sampleChars), label };
  }

  private setRun(next: RunState): void {
    this.vault.run = next;
    this.changed("body");
  }

  /** Die Vorschau über den ganzen Umfang: ein Lauf des Rahmens (ein Lauf zur Zeit, Abbrechen), an einem Knopf und nie am Tipp-Timer. */
  computePreview(): void {
    if (this.activeVersion() === null) return;
    this.panelHost.start("", async (call) => {
      const version = activeRound(call.session.rounds);
      if (version === null) return { ok: false, kind: "error", message: t("view.noCandidates") };
      if (version.pending === true) return { ok: false, kind: "error", message: t("view.checking") };
      if (version.problem?.kind === "too-slow" || version.problem?.kind === "unchecked") return { ok: false, kind: "error", message: problemText(version.problem, this.uiLang(), t) };
      const ticket = ++this.previewTicket;
      const alive = (): boolean => ticket === this.previewTicket;
      const at = this.stamp();
      this.vault.outcome = EMPTY_OUTCOME();
      this.keepUnticked();
      // Wer abbricht und neu startet, merkte sich dieselbe Liste sonst ein zweites Mal, und sie überschriebe, was inzwischen an ihren Pfad gezogen ist.
      this.clearList();
      const pattern = patternKey(version.rule);
      const before = this.keptFor(pattern);
      this.previewKey = this.previewKeyOf(version.rule);
      // Seit dem Öffnen des Fensters können Notizen entstanden, verschoben oder aus dem Filter gefallen sein.
      this.listVault();
      const files = new Map(this.vaultPaths.map((path) => [path, this.app.vault.getFileByPath(path)]));
      this.changed("candidates");
      this.setRun(runStarted(this.vaultPaths.length));
      // Muster laufen erst auf dem Fensterfaden, wenn sie im Worker fertig geworden sind; die uebrigen Notizen stehen als unvollstaendig da.
      const source = makeReader(this.app);
      const { read, seen, slow } = provenReader(version.rule, this.vaultPaths, source, this.inTime, this.o.settings().budgetMs, call.signal);
      const run = await runOverFiles(this.vaultPaths, version.rule, version.riskAccepted === version.rule.regex, read, this.evalOptions(), {
        signal: call.signal,
        onProgress: (done, _total, path) => { if (alive() && !call.signal.aborted) this.setRun(runProgressed(this.vault.run, done, path)); },
        // Echter Makrotask: ohne ihn wird der Klick auf „Abbrechen“ nie zugestellt.
        yieldToUi: () => this.macrotask.pause(),
      });
      // Auch die Notizen außerhalb des Filters, von denen eine Liste mit Abwahl gemerkt ist: nur so ist zu sehen, ob sie noch dort liegen oder umgezogen sind.
      const texts = new Map(seen);
      for (const [path, list] of before.files) {
        if (call.signal.aborted) break;
        if (texts.has(path) || !hasChoice(list)) continue;
        const text = await source(path);
        if (text !== null) texts.set(path, text);
      }
      if (!alive()) return { ok: false, kind: "aborted" };
      this.vault.pending = false;
      // Seit dem Start umbenannt: Unter dem alten Pfad kann eine andere Notiz gelesen worden sein, unter dem neuen fehlt sie in dieser Liste.
      const renamed = new Set([...files].flatMap(([path, file]) => (file !== null && file.path !== path ? [path] : [])));
      for (const path of renamed) texts.delete(path);
      const listed = [...run.files, ...[...slow].map((path) => ({ path, hits: [], selected: [], timedOutAtLine: 0, complete: false }))].filter((f) => !renamed.has(f.path));
      this.previewed = new Map(listed.flatMap((f) => { const text = seen.get(f.path); return text === undefined ? [] : [[f.path, { text, file: files.get(f.path) ?? null, at }]]; }));
      const whole = listed.flatMap((f) => { const text = seen.get(f.path); return text === undefined || !f.complete ? [] : [{ path: f.path, text, hits: f.hits }]; });
      const kept = [...before.files].map(([path, list]): KeptAt => {
        const unread = list.file !== null && list.file.path !== path && this.lives(list.file);
        return { path, listed: list, gone: !unread && this.app.vault.getFileByPath(path) === null, unread };
      });
      const touched = (path: string, since: number): boolean => { const file = files.get(path) ?? null; return file === null || this.changedAt(file) >= since; };
      const { selected, taken, vanished, missing, found, inChange } = carryLists([...kept, ...before.gone], texts, whole, before.missing, touched, this.spared());
      for (const list of taken) list.left = true;
      for (const [list, lines] of vanished) list.missed = new Set([...(list.missed ?? []), ...lines]);
      for (const [path, shown] of this.previewed) {
        const was = before.files.get(path);
        const missed = stillMissed(was, was && vanished.get(was), shown.text);
        if (missed.size > 0) shown.missed = missed;
      }
      const ticks = new Map(whole.map((note, i) => [note.path, selected[i] ?? []]));
      this.vault.files = listed.map((f) => ({ ...f, selected: ticks.get(f.path) ?? f.selected }));
      this.listedPattern = pattern;
      const total = listed.reduce((n, f) => n + f.hits.length, 0);
      this.vault.totalHits = total;
      this.vault.outcome = { applied: null, skippedChanged: [], unreadable: [...run.unreadable.filter((path) => !seen.has(path) && !renamed.has(path)), ...renamed], incomplete: listed.filter((f) => !f.complete).map((f) => f.path) };
      // Abbrechen während der Probe der letzten Notiz sieht der Lauf selbst nicht mehr.
      const aborted = run.aborted || call.signal.aborted;
      // Dateien, auf denen das Muster nicht fertig wurde, stehen in der Liste, haben aber keinen Treffer: Die Zahl nennt sie nicht, die Zeile „unvollständig“ schon.
      const withHits = listed.filter((f) => f.hits.length > 0).length;
      this.setRun(aborted ? runAborted(this.vault.run) : runFinished(this.vault.run, withHits, total));
      // Eine halbe Liste sagt nicht, wo eine Zeile überall steht: Dann wird sie weiter gesucht.
      if (!aborted) for (const line of found) missing.delete(line);
      before.missing = missing;
      // Nach einem Abbruch sind die übrigen Notizen gelesen, aber nicht gerechnet.
      const gaps = new Set([...renamed, ...this.vault.outcome.incomplete]);
      if (!aborted) for (const [path, list] of before.files) {
        const text = seen.get(path);
        if (text !== undefined && !gaps.has(path) && list.file === (files.get(path) ?? null)) list.last = text;
      }
      if (aborted) return { ok: false, kind: "aborted" };
      return { ok: true, session: { ...call.session }, message: withUnticked(t("view.affected", String(withHits), String(total)), this.vault.files.flatMap((f) => (f.complete ? f.selected : [])), inChange) };
    });
  }

  private lives(file: TFile): boolean { return this.app.vault.getFileByPath(file.path) === file; }

  /** Die Uhr des Geräts, denn verglichen wird auch mit der Zeit an den Dateien. Sie läuft nie zurück: Eine Meldung nach dem Beginn einer Vorschau ist nie früher. */
  private stamp(): number { return (this.stamped = Math.max(Date.now(), this.stamped)); }

  private changedAt(file: TFile): number { return Math.max(file.stat.mtime, this.reported.get(file) ?? 0); }

  toggleVaultFile(path: string): void { this.vault.files = toggleFile(this.vault.files, path); this.changed("body"); }

  toggleVaultHit(path: string, index: number): void { this.vault.files = toggleHit(this.vault.files, path, index); this.changed("body"); }

  setAllVault(value: boolean): void { this.vault.files = setAllFiles(this.vault.files, value); this.changed("body"); }

  expand(path: string): void {
    if (this.vault.expanded.has(path)) this.vault.expanded.delete(path);
    else this.vault.expanded.add(path);
    this.changed("body");
  }

  private activeRuleKey(): string | null {
    const rule = this.activeVersion()?.rule;
    return rule === undefined ? null : ruleKey(rule);
  }

  /** Der Knopf im Vault-Rumpf: ab der Schwelle mit Rückfrage. */
  applyVault(): void {
    if (this.panelHost.busy() || this.asking) return;
    this.syncPreview();
    const counted = countSelected(this.vault.files);
    if (counted.files === 0 || this.activeVersion() === null) return;
    if (counted.files >= this.o.settings().confirmThreshold) {
      void this.confirmThenWrite();
      return;
    }
    void this.writeVault();
  }

  /**
   * Die Rückfrage nennt, was wirklich geschrieben wird: Dateien, die kein UTF-8 sind oder inzwischen fehlen, zählen nicht mit. Bleibt keine übrig, nennt `writeVault` sie ohne Rückfrage.
   * Ändern sich Auswahl oder Regel, während geprüft oder gefragt wird, gilt die Zahl der Rückfrage nicht mehr: dann wird nichts geschrieben.
   */
  private async confirmThenWrite(): Promise<void> {
    // Das Prüfen der Bytes dauert: ohne diese Sperre fragte ein zweiter Klick ein zweites Mal.
    this.asking = true;
    try {
      // Jede Änderung der Auswahl ersetzt das Array, jede neue Vorschau auch.
      const files = this.vault.files;
      const rule = this.activeRuleKey();
      const stale = (): boolean => {
        if (this.vault.files === files && this.activeRuleKey() === rule) return false;
        new Notice(t("view.confirmStale"));
        return true;
      };
      const chosen = files.filter((f) => f.selected.some((x) => x));
      // Scheitert das Lesen, zählt die Rückfrage alle; `writeVault` liest erneut und meldet den Fehler.
      const { notText } = await splitByEncoding(this.app, chosen.map((f) => f.path)).catch(() => ({ notText: [] as string[] }));
      if (stale()) return;
      const skip = new Set(notText);
      const counted = countSelected(chosen.filter((f) => !skip.has(f.path) && this.app.vault.getFileByPath(f.path) !== null));
      const ok = counted.files === 0 || (await confirmAction(this.app, {
        title: tn("view.confirmTitle", counted.files),
        message: tn("view.confirmBody", counted.files, counted.hits),
        confirmLabel: t("view.confirmApply"),
        cancelLabel: t("view.cancel"),
        // Kein roter Knopf: der Lauf lässt sich zurückholen.
        warning: false,
      }));
      if (ok && !stale()) await this.writeVault();
    } finally {
      this.asking = false;
    }
  }

  /**
   * Erst sichern, dann ändern; die Sperre des Halters trägt den Lauf. Scheitert der Schnappschuss, wird NICHTS geschrieben: ein Schnappschuss, der parallel zum Schreiben entsteht, schützt genau die
   * Dateien nicht, bei denen es schiefging. Die Schreibphase ist nicht abbrechbar.
   */
  async writeVault(): Promise<void> {
    this.syncPreview();
    // Ohne angehakte Datei zur aktiven Regel gibt es nichts zu schreiben, und es entsteht kein Lauf.
    if (countSelected(this.vault.files).files === 0) return;
    await this.panelHost.accept(async (s) => {
      const active = activeRound(s.rounds);
      if (active === null) return { ok: false, message: t("view.noCandidates") };
      const touched = this.vault.files.filter((f) => f.selected.some((x) => x)).map((f) => f.path);
      let run: VaultRun;
      let notText: string[];
      let writable: string[];
      try {
        ({ text: writable, notText } = await splitByEncoding(this.app, touched));
        if (writable.length === 0) {
          // Kein Lauf ohne Datei: er stünde leer in der Läufe-Liste.
          this.vault.outcome = { ...this.vault.outcome, notText };
          this.changed("body");
          return { ok: false, message: skippedMessage("view.skippedNotText", notText) };
        }
        // Was seit der Vorschau verschoben oder gelöscht wurde, lässt sich nicht sichern; `writeSelected` überspringt es, die Meldung nennt es.
        run = await startVaultRun(this.app, active.rule, writable.filter((path) => this.app.vault.getFileByPath(path) !== null));
      } catch (err) {
        const message = t("error.snapshotFailed", errorMessage(err));
        new Notice(message);
        return { ok: false, message };
      }
      this.setRun(runPhaseChanged(runStarted(writable.length), "writing"));
      const keep = new Set(writable);
      const out = await writeSelected(
        this.app, this.vault.files.filter((f) => keep.has(f.path)), (path) => {
          // Dort kann seither eine andere, gleich lautende Notiz liegen (Namen getauscht, Doublette gelöscht und die übrige umbenannt): Die Häkchen gehören der Notiz, nicht dem Pfad.
          const shown = this.previewed.get(path);
          return shown === undefined || (shown.file !== null && this.app.vault.getFileByPath(path) !== shown.file) ? undefined : shown.text;
        },
        (done, _total, path) => { this.setRun(runProgressed(this.vault.run, done, path)); },
        (path, text) => {
          run.wrote(path, text);
          const shown = this.previewed.get(path);
          if (shown) shown.written = text.replace(/^\uFEFF/, "");
        },
        (path, text) => run.unchanged(path, text),
        ruleWriter(active),
      );
      const busy = out.skippedBusy.length === 0 ? null : t("view.skippedBusy", out.skippedBusy.map(noteName).join(", "));
      if (out.written === 0 && out.failedAt === null) {
        // Nichts geschrieben: kein leerer Lauf, Ergebnis und „Rückgängig“ des vorigen bleiben.
        await run.discard().catch(() => undefined);
        this.vault.outcome = { ...this.vault.outcome, skippedChanged: out.skippedChanged, notText };
        this.vault.run = runFinished(this.vault.run, 0, 0);
        this.changed("body");
        // Wurde nur übersprungen, was noch lädt, wäre „0 Dateien geändert“ falsch.
        const changed = busy !== null && out.skippedChanged.length === 0 ? null : skippedMessage("view.skippedChanged", out.skippedChanged);
        return { ok: false, message: [busy, changed].filter((x) => x !== null).join(" ") };
      }
      await run.finish();
      if (busy !== null) new Notice(busy);
      if (out.written === 0 && out.failedAt !== null) {
        // Die Sicherung bleibt in der Läufe-Liste (ein abgebrochener Schreibvorgang kann die Datei angefangen haben),
        // Ergebnis und „Rückgängig“ zeigen aber weiter auf den vorigen Lauf.
        const message = t("error.writeFailed", "0", String(writable.length), out.failedAt.message.replace(/[.\s]+$/, ""));
        new Notice(message);
        this.vault.run = runFinished(this.vault.run, 0, 0);
        this.changed("body");
        return { ok: false, message };
      }
      this.lastSnapshot = run.id;
      this.vault.outcome = {
        // Angezeigt wird der Zeitstempel; der Ordner liegt unter `snapshots/by-run/`.
        applied: { files: out.written, hits: out.hits, snapshotDir: baseName(run.id) },
        skippedChanged: out.skippedChanged,
        notText,
        unreadable: this.vault.outcome.unreadable,
        incomplete: this.vault.outcome.incomplete,
      };
      if (out.failedAt !== null) new Notice(t("error.writeFailed", String(out.written), String(writable.length), out.failedAt.message.replace(/[.\s]+$/, "")));
      this.vault.run = runFinished(this.vault.run, out.written, out.hits);
      this.next = { ...s };
      return { ok: true, message: t("view.appliedVault", String(out.hits), String(out.written)) };
    });
  }

  /** „Rückgängig“ am Ergebnis: der Kit-Dialog „Lauf zurückholen“ für den letzten Lauf. Ältere Läufe stehen in der Liste. */
  async undoVault(): Promise<void> {
    if (this.lastSnapshot === null || this.restoring || this.panelHost.busy()) return;
    this.restoring = true;
    try {
      const out = await restoreVaultRun(this.app, this.lastSnapshot);
      // Abbruch oder Fehler (das Kit meldet ihn): Ergebnis und Rückgängig bleiben stehen.
      if (out.status === "cancelled" || out.status === "failed") return;
      // Kam nicht alles zurück, bleibt „Rückgängig“ für den nächsten Versuch.
      if (out.status === "restored" && out.failed.length + out.refused.length + out.skipped.length > 0) return;
      this.forgetLastRun();
    } finally {
      this.restoring = false;
    }
  }

  /** Ein Lauf ist anderswo zurückgeholt worden (Läufe-Liste, „Stände dieser Datei“, Befehl): war es der letzte dieses Fensters, verschwinden Ergebnis und „Rückgängig“. */
  runRestored(runId?: string): void {
    if (runId !== undefined && runId === this.lastSnapshot) this.forgetLastRun();
  }

  private forgetLastRun(): void {
    // Der geschriebene Text gilt nicht mehr: Taucht er wieder auf, etwa durch den Abgleich, ist die Notiz nicht daran wiederzuerkennen.
    for (const list of [...this.previewed.values(), ...[...this.kept.values()].flatMap(allLists)]) delete list.written;
    this.vault.outcome = EMPTY_OUTCOME();
    this.lastSnapshot = null;
    this.changed("body");
  }
}
