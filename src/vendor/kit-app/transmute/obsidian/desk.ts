// vendored from obsidian-kit@0.161.0, src/apps/transmute/obsidian/desk.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Stand hinter dem Fenster „Suchen und Ersetzen“ (Welle 42, Auftrags-Fenster Etappe 5): Sitzung, Lauf, Schreibwege und der Vault-Lauf leben im Halter des Kits (`createPromptPanelHost`) und
// überstehen das Schließen der Ansicht. Die Ansicht (`./view`) zeichnet nur.
//
// Eine Runde ist ein Regelstand (`Version`). Geschrieben wird in der Notiz über den Rahmen (`acceptPanel`: Datei oder Markierung, mit „Änderungen prüfen“ und Schnappschuss); der vault-weite Lauf hat
// seinen eigenen Lauf-Schnappschuss und passt nicht in eine `AcceptSpec`: er schreibt über `host.accept` (Sperre des Halters). Nach jedem Schreiben bleibt die Regel stehen, „Neu“ räumt sie weg.
//
// Notiztext, der zum Modell geht, ist die **Modellfassung** (code-kit `pure/machine-read`: offene Änderungsmarken in abgelehnter Form); Treffer, Prüfen und Schreiben rechnen am rohen Text.
import { Notice, type App, type Plugin } from "obsidian";
import { createPromptPanelHost, type PromptPanelHost } from "../../../kit-obsidian/prompt-panel-host";
import type { PromptPanelAnyWay, PromptPanelDeps } from "../../../kit-obsidian/prompt-panel";
import type { PromptPanelStrings } from "../../../kit-obsidian/prompt-panel-strings";
import { resolveAcceptStrings } from "../../../kit-obsidian/panel-accept-strings";
import { captureSelection } from "../../../kit-obsidian/capture-selection";
import { createInNoteReview } from "../../../kit-obsidian/in-note-review";
import { confirmAction } from "../../../kit-obsidian/confirm";
import { openPluginSettings } from "../../../kit-obsidian/plugin-settings";
import { createSignal } from "../../../kit/typed-emitter";
import { copyToClipboard } from "../../../kit-obsidian/clipboard";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";
import { statusBarEnabled } from "../../../kit-obsidian/status-bar-item";
import { obsidianWritePorts } from "../../../kit-obsidian/write-ports";
import type { LlmConnection } from "../../../kit-obsidian/llm-connection";
import { readNoteText } from "../../../kit/note-edit";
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
import { MAX_HITS, type PresetDef, type ScopeKind, type TransmuteSettings } from "../core/settings";
import {
  acceptRiskRounds, applyFixRounds, canDiagnose, diagnoseVersion, editRounds, evaluateVersion, generateRule, manualRounds, presetRounds, refineRule, revalidateVersion,
  selectAllRound, settleDiagnosis, toggleRound, versionAt, type CompleteFeature, type StepDeps, type StepOptions,
} from "../core/steps";
import type { ChatMessage, RuleDraft, Version } from "../core/types";
import { applyHitsToText } from "../../../kit/hit-apply";
import { runOverFiles } from "../../../kit/file-run";
import { buildSample, chooseSampleSource } from "../core/vault/sample";
import { EMPTY_FILE_FILTER, type FileFilter } from "../../../kit/file-filter";
import { countSelected, setAllFiles, toggleFile, toggleHit } from "../../../kit/hit-selection";
import { RUN_IDLE, runAborted, runFinished, runPhaseChanged, runProgressed, runStarted, type RunState } from "../core/vault/state";
import { readScope } from "./editor-io";
import { PLUGIN_ID, restoreVaultRun, runOptions, splitByEncoding, startVaultRun, type VaultRun } from "./snapshot-io";
import { allTags, listCandidates, makeReader, writeSelected } from "./vault-io";
import { notTextMessage } from "./vault-render";
import { problemText } from "./view-render";
import type { VaultPanel } from "./view-render";
import { vaultDirname } from "../../../kit/vault-path";
import { baseName } from "../../../kit/rel-path";

/** Der gemerkte Textstand einer Sitzung: woran die Regel rechnet (`text`), was das Modell lesen darf (`modelText`) und wie es heißt. */
export type Pin = { text: string; modelText: string; name: string; baseOffset: number };

export interface RuleSession extends PanelSession<Version> {
  scope: ScopeKind;
  /** `null`, solange noch keine Runde an einen Text gebunden ist. */
  pin: Pin | null;
}

/** Was ein Lauf vom Modell zurückbekommt; `noEndpoint`: ohne erreichbaren Endpunkt, mit dem Grund (der Rahmen zeigt den Leerzustand). */
export type DeskCompletion = { result: CompleteResult; noEndpoint?: string };

export type DeskIo = Pick<HostRunCall<RuleSession>["io"], "onToken" | "onReasoning" | "onContentReset"> & { signal: AbortSignal };

export interface TransmuteDeskOptions {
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
  /** Die Regel (`ruleKey`), mit der die Vorschau gerechnet wurde; `null` ohne Vorschau. */
  private previewRule: string | null = null;
  /** Pause des Vault-Laufs (Kit `macrotask-pause`): ein Makrotask ohne Timer, den Chromium im Hintergrund nicht drosselt. */
  private readonly macrotask = createMacrotaskPause();
  private lastSnapshot: string | null = null;
  /** Zurückholen läuft: ein zweiter Klick tut nichts. */
  private restoring = false;
  /** Die Rückfrage vor dem vault-weiten Lauf ist unterwegs. */
  private asking = false;
  /** Die Sitzung, die das nächste `fresh` des Halters liefert (gelungenes Übernehmen: die Regel bleibt stehen). */
  private next: RuleSession | null = null;
  /** Was nach einem gelungenen Übernehmen noch geschieht (Meldung, Textstand nachziehen). */
  private after: (() => Promise<void>) | null = null;
  /** Die Meldung von „In der Notiz“, wenn beim laufenden Anwenden Marken statt Ersetzungen geschrieben werden; `null` beim Schreiben (auch beim Rückfall auf den Dialog). */
  private marked: string | null = null;
  /** Die Diagnose ist ohne Antwort geblieben: die Statuszeile bekommt den Fehler, sobald der Lauf zu ist (der Rahmen meldet ihn sonst als Erfolg, die Runde muss ihn aber behalten). */
  private failure: string | null = null;
  private readonly changes = createSignal<DeskChange>({ onListenerError: (e) => { console.warn("transmute: listener failed", e); } });

  constructor(private readonly o: TransmuteDeskOptions) {
    const inner = createPromptPanelHost<RuleSession>(
      {
        plugin: o.plugin,
        name: t("view.title"),
        open: () => { o.open(); },
        statusBar: () => statusBarEnabled(o.settings().showStatusBar),
        lang: this.uiLang(),
        strings: transmutePanelStrings(),
        fresh: (target) => this.fresh(target),
        run: (call) => this.run(call),
        model: () => o.llm.source().model,
      },
      { target: NEW_TARGET, rounds: EMPTY_ROUNDS, scope: o.settings().defaultScope, pin: null },
    );
    this.panelHost = {
      ...inner,
      accept: async (write) => {
        this.forget();
        const out = await inner.accept(async (s) => {
          const result = await write(s);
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
    this.panelHost.destroy();
    this.macrotask.close();
    this.changes.clear();
  }

  private stepOptions(): StepOptions {
    const s = this.o.settings();
    return { sampleChars: s.sampleChars, budgetMs: s.budgetMs, maxHits: MAX_HITS };
  }

  private clock(): Pick<StepDeps, "now" | "newTurnId"> {
    return { now: () => this.o.now(), newTurnId: () => this.o.newTurnId() };
  }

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
      lang: this.uiLang(),
      llm,
      thinking: {
        family: () => llm.source().family,
        backend: () => llm.source().backend,
        current: () => thinkingFor(this.o.settings().request, "structured"),
        onLevel: () => onLevelFor(this.o.settings().request, "structured"),
        setLevel: async (level) => {
          const current = this.o.settings();
          current.request = withThinkingLevel(current.request, "structured", level);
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
      changeReview: {
        mode: () => this.o.settings().changeReview,
        inNote: async (request) => {
          const verdict = await createInNoteReview({ strings: () => ({ lang: this.uiLang() }) })(request);
          this.marked = verdict.action === "apply" ? (verdict.message ?? null) : null;
          return verdict;
        },
      },
      strings: transmutePanelStrings(),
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
        pin: { text, modelText: machineReadRange(full, from, from + text.length), name: capture.view.file?.basename ?? capture.target.path, baseOffset: from },
      };
    }
    const note = mainMarkdownView(this.app);
    if (note === null) return { ok: false, message: t("error.noEditor") };
    const read = readScope(note.view, "file");
    if (read.kind !== "ok") return { ok: false, message: t("error.readingMode") };
    return {
      ok: true,
      target: { kind: "file", path: note.file.path, label: note.file.basename },
      pin: { text: read.text, modelText: machineReadText(read.text), name: note.file.basename, baseOffset: 0 },
    };
  }

  private repinned(rounds: Rounds<Version>, text: string): Rounds<Version> {
    return { rounds: rounds.rounds.map((v) => evaluateVersion(v, text, this.clock(), this.stepOptions())), active: rounds.active };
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
    if (scope === "vault") {
      this.put({ ...old, scope, target: NEW_TARGET, pin: old.rounds.rounds.length === 0 ? null : old.pin });
      await this.refreshCandidates();
      const s = this.session();
      const read = this.readPin("vault");
      if (s.scope === "vault" && s.rounds.rounds.length > 0 && read.ok && s.pin?.text !== read.pin.text) this.put({ ...s, pin: read.pin, rounds: this.repinned(s.rounds, read.pin.text) });
      return;
    }
    if (old.rounds.rounds.length === 0) {
      this.put({ ...old, scope, pin: null, target: this.currentTarget(scope) });
      return;
    }
    const read = this.readPin(scope);
    if (!read.ok) { new Notice(read.message); return; }
    this.put({ ...old, scope, target: read.target, pin: read.pin, rounds: old.pin?.text === read.pin.text ? old.rounds : this.repinned(old.rounds, read.pin.text) });
  }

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
  loadPreset(preset: PresetDef): boolean {
    if (this.panelHost.busy()) return false;
    const s = this.bound();
    if (s === null || s.pin === null) return false;
    const patch: Partial<RuleDraft> = { regex: preset.regex, flags: preset.flags, replacement: preset.replacement };
    return this.put({ ...s, rounds: presetRounds(s.rounds, patch, s.pin.text, this.clock(), this.stepOptions()) });
  }

  /** Die Handbearbeitung der Regel-Felder als nächste Sitzung (die Felder setzen sie über ihr eigenes `ctx`, damit sie stehen bleiben). */
  edited(s: RuleSession, patch: Partial<RuleDraft>): RuleSession {
    if (s.pin === null) return s;
    const rounds = editRounds(s.rounds, patch, s.pin.text, this.clock(), this.stepOptions());
    return rounds === s.rounds ? s : { ...s, rounds };
  }

  private step(next: (rounds: Rounds<Version>, text: string) => Rounds<Version>): void {
    const s = this.session();
    if (s.pin === null) return;
    const rounds = next(s.rounds, s.pin.text);
    if (rounds !== s.rounds) this.panelHost.setSession({ ...s, rounds });
  }

  acceptRisk(): void { this.step((r, text) => acceptRiskRounds(r, text, this.clock(), this.stepOptions())); }

  applyFix(): void { this.step((r, text) => applyFixRounds(r, text, this.clock(), this.stepOptions())); }

  toggle(index: number): void { this.step((r) => toggleRound(r, index)); }

  setAll(value: boolean): void { this.step((r) => selectAllRound(r, value)); }

  // ── Lauf ───────────────────────────────────────────────────────────────────

  /** Die Ports eines Laufs: das Modell strömt in den Antwortbereich des Rahmens, ein zweiter Versuch beginnt ihn neu. */
  private runDeps(call: HostRunCall<RuleSession>, seen: { streamed: boolean; noEndpoint: string | null }): StepDeps {
    let calls = 0;
    return {
      ...this.clock(),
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
      ? await generateRule(call.instruction, input, deps, this.stepOptions())
      : await refineRule(s.rounds, call.instruction, input, deps, this.stepOptions());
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
      spec: { compute: (current) => this.compute(s, current) },
    };
    return [apply, copy];
  }

  private blocked(s: RuleSession): string | null {
    if (s.target.kind !== "file" && s.target.kind !== "selection") return t("error.noEditor");
    const version = activeRound(s.rounds);
    if (version === null) return null;
    if (version.problem !== null) return problemText(version.problem);
    return version.hits.some((_, i) => version.selected[i] === true) ? null : t("view.nothingSelected");
  }

  /** Nicht auf die alten Positionen vertrauen: die Regel gegen den jetzigen Text neu ausführen und nur schreiben, wenn dieselben Ersetzungen herauskommen wie in der Vorschau. */
  private compute(s: RuleSession, current: string | null): { ok: true; text: string } | { ok: false; problem: string } {
    const version = activeRound(s.rounds);
    if (version === null || s.pin === null) return { ok: false, problem: t("error.noteChanged") };
    if (current === null) return { ok: false, problem: t("error.noteGone", s.pin.name) };
    const fresh = revalidateVersion(version, current, this.clock(), this.stepOptions());
    if (fresh.kind === "changed") return { ok: false, problem: t("error.noteChanged") };
    const count = fresh.hits.filter((_, i) => version.selected[i] === true).length;
    const proposal = applyHitsToText(current, fresh.hits, version.selected);
    // Muster, Flags und Ersetzung bleiben stehen (ein zweites Anwenden mit kleiner Korrektur braucht keine neue Anfrage); „Neu“ räumt bewusst weg.
    this.next = { ...s, rounds: { rounds: [version], active: 0 } };
    this.after = async () => {
      new Notice(this.marked ?? t("view.applied", count));
      await this.followAfterWrite(s);
    };
    return { ok: true, text: proposal };
  }

  /** Bei „Ganze Notiz“ zieht der gemerkte Textstand auf den frischen Inhalt nach, sonst rechnete eine Handänderung noch gegen den Text von vorher. Bei „Auswahl“ bleibt der alte Anker: dort meldet ein
   *  zweites Anwenden zu Recht „geändert“. */
  private async followAfterWrite(s: RuleSession): Promise<void> {
    if (s.scope !== "file" || s.target.kind !== "file") return;
    const text = await readNoteText(obsidianWritePorts(this.app), s.target.path).catch(() => null);
    const now = this.session();
    if (text === null || now.pin === null || now.target.kind !== "file" || now.target.path !== s.target.path) return;
    this.panelHost.setSession({ ...now, pin: { ...now.pin, text, modelText: machineReadText(text) }, rounds: this.repinned(now.rounds, text) });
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
    this.previewRule = null;
    this.vault.pending = true;
    this.vault.files = [];
    this.vault.totalHits = 0;
    this.vault.expanded.clear();
    this.vault.run = RUN_IDLE;
    this.vault.outcome = EMPTY_OUTCOME();
    this.lastSnapshot = null;
  }

  /** Trägt die aktive Runde eine andere Regel als die Vorschau, fällt die Liste weg; Ergebnis und „Rückgängig“ des letzten Schreibens bleiben stehen. */
  syncPreview(): void {
    if (this.previewRule === null || this.panelHost.busy()) return;
    const rule = this.activeVersion()?.rule;
    if (rule !== undefined && ruleKey(rule) === this.previewRule) return;
    this.previewRule = null;
    this.vault.pending = true;
    this.vault.files = [];
    this.vault.totalHits = 0;
    this.vault.expanded.clear();
    this.vault.run = RUN_IDLE;
    this.vault.outcome = { ...this.vault.outcome, unreadable: [], incomplete: [] };
  }

  setFilter(patch: Partial<FileFilter>): Promise<void> {
    this.vault.filter = { ...this.vault.filter, ...patch };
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

  /** Kandidaten, Vervollständigungen und Beispieltext zum aktuellen Filter; der jüngste Aufruf gewinnt. */
  async refreshCandidates(): Promise<void> {
    const ticket = ++this.candidateTicket;
    this.vaultPaths = listCandidates(this.app, this.vault.filter);
    this.vault.candidates = this.vaultPaths.length;
    this.vault.total = this.app.vault.getMarkdownFiles().length;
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
      const ticket = ++this.previewTicket;
      const alive = (): boolean => ticket === this.previewTicket;
      this.vault.expanded.clear();
      this.vault.outcome = EMPTY_OUTCOME();
      this.previewRule = ruleKey(version.rule);
      this.setRun(runStarted(this.vaultPaths.length));
      const run = await runOverFiles(this.vaultPaths, version.rule, version.riskAccepted === version.rule.regex, makeReader(this.app), this.evalOptions(), {
        signal: call.signal,
        onProgress: (done, _total, path) => { if (alive() && !call.signal.aborted) this.setRun(runProgressed(this.vault.run, done, path)); },
        // Echter Makrotask: ohne ihn wird der Klick auf „Abbrechen“ nie zugestellt.
        yieldToUi: () => this.macrotask.pause(),
      });
      if (!alive()) return { ok: false, kind: "aborted" };
      this.vault.pending = false;
      this.vault.files = run.files;
      this.vault.totalHits = run.totalHits;
      this.vault.outcome = { applied: null, skippedChanged: [], unreadable: run.unreadable, incomplete: run.files.filter((f) => !f.complete).map((f) => f.path) };
      this.setRun(run.aborted ? runAborted(this.vault.run) : runFinished(this.vault.run, run.files.length, run.totalHits));
      if (run.aborted || call.signal.aborted) return { ok: false, kind: "aborted" };
      return { ok: true, session: { ...call.session }, message: t("view.affected", String(run.files.length), String(run.totalHits)) };
    });
  }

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
   * Die Rückfrage nennt, was wirklich geschrieben wird: Dateien, die kein UTF-8 sind, zählen nicht mit. Bleibt keine übrig, nennt `writeVault` sie ohne Rückfrage.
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
      const counted = countSelected(chosen.filter((f) => !skip.has(f.path)));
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
          return { ok: false, message: notTextMessage(this.vault.outcome) };
        }
        run = await startVaultRun(this.app, active.rule, writable);
      } catch (err) {
        const message = t("error.snapshotFailed", errorMessage(err));
        new Notice(message);
        return { ok: false, message };
      }
      this.setRun(runPhaseChanged(runStarted(writable.length), "writing"));
      const keep = new Set(writable);
      const out = await writeSelected(
        this.app, this.vault.files.filter((f) => keep.has(f.path)), active.rule, active.riskAccepted === active.rule.regex, this.evalOptions(),
        (done, _total, path) => { this.setRun(runProgressed(this.vault.run, done, path)); },
        (path, text) => { run.wrote(path, text); },
      );
      if (out.written === 0 && out.failedAt === null) {
        // Nichts geschrieben: kein leerer Lauf, Ergebnis und „Rückgängig“ des vorigen bleiben.
        await run.discard().catch(() => undefined);
        this.vault.outcome = { ...this.vault.outcome, skippedChanged: out.skippedChanged, notText };
        this.vault.run = runFinished(this.vault.run, 0, 0);
        this.changed("body");
        return { ok: false, message: t("view.skippedChanged", String(out.skippedChanged.length)) };
      }
      await run.finish();
      if (out.written === 0 && out.failedAt !== null) {
        // Die Sicherung bleibt in der Läufe-Liste (ein abgebrochener Schreibvorgang kann die Datei angefangen haben),
        // Ergebnis und „Rückgängig“ zeigen aber weiter auf den vorigen Lauf.
        const message = t("error.writeFailed", "0", String(writable.length), out.failedAt.message);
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
      if (out.failedAt !== null) new Notice(t("error.writeFailed", String(out.written), String(writable.length), out.failedAt.message));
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
    this.vault.outcome = EMPTY_OUTCOME();
    this.lastSnapshot = null;
    this.changed("body");
  }
}
