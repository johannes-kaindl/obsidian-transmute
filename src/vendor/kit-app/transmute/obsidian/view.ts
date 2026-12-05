// vendored from obsidian-kit@0.130.0, src/apps/transmute/obsidian/view.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { ItemView, MarkdownView, Notice, Scope, type WorkspaceLeaf } from "obsidian";
import type { TransmuteSession } from "../core/session";
import type { PresetDef, ScopeKind } from "../core/settings";
import { getLang, t } from "../../../kit/i18n";
import type { BackendId, FamilyId, ThinkingLevel } from "../../../kit/sampling-profiles";
import { buildModelBar, type ModelBar, type ModelBarConnection } from "../../../kit-obsidian/model-bar";
import { thinkingOffTexts } from "../../../kit-obsidian/thinking-control";
import { copyToClipboard } from "../../../kit-obsidian/clipboard";
import { locateQuote } from "../../../kit/text-anchor";
import { createMacrotaskPause } from "../../../kit/macrotask-pause";
import { readScope, viewForPath } from "./editor-io";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";
import { renderLibrary, renderOutcome, renderPanel, type PanelHandlers, type PanelModel, type PanelParts } from "./view-render";
import { effectiveFlags } from "../core/regex/compile";
import type { RuleDraft } from "../core/types";
import type { EvalOptions } from "../core/regex/evaluate";
import { EMPTY_FILTER } from "../core/vault/scope";
import { runOverFiles } from "../core/vault/run";
import {
  RUN_IDLE, runAborted, runFinished, runPhaseChanged, runProgressed, runStarted,
} from "../core/vault/state";
import { countSelected, setAllFiles, toggleFile, toggleHit } from "../core/vault/selection";
import { buildSample, chooseSampleSource } from "../core/vault/sample";
import { allTags, listCandidates, makeReader, writeSelected } from "./vault-io";
import { restoreVaultRun, runOptions, startVaultRun, type VaultRun } from "./snapshot-io";
import { applyToNote } from "./apply-note";
import { changeFeedbackText, createChangeReviewHook, type ChangeReviewHook } from "../../../kit-obsidian/change-review";
import { buildSnapshotBrowserButton, openRunList } from "../../../kit-obsidian/snapshot-browser";
import { ConfirmModal } from "./confirm-modal";
import { neutralizeModelMarkdown } from "../../../kit/safe-markdown";
import { renderMarkdownGuarded } from "../../../kit-obsidian/dom-guard";
import { confirmAction } from "../../../kit-obsidian/confirm";
import type { VaultPanel } from "./view-render";
import { buildHubInto, type HubController, type HubPanel } from "../../../kit-obsidian/hub";
import { errorMessage } from "../../../kit/error-message";

export const VIEW_TYPE_TRANSMUTE = "transmute-panel";

/** Die zwei Tabs des Hubs: der Arbeitsbereich (heutiges Panel) und die Bibliothek der Presets. */
type TabId = "work" | "library";

/**
 * Tippause, nach der die Regel neu gerechnet wird.
 *
 * Ohne die Pause liefe die Regel bei jedem Tastendruck — auch ueber jeden halbfertigen
 * Zwischenstand, von denen manche teuer sind.
 */
const EDIT_DELAY_MS = 300;

/** Die Notiz, an der die laufende Runde haengt — samt des Textstands von der Vorschau. */
type Pinned = { path: string; name: string; scope: ScopeKind; text: string; baseOffset: number };

export type TransmuteViewDeps = {
  session(): TransmuteSession;
  defaultScope(): ScopeKind;
  showTargetField(): boolean;
  /** Die Verbindung zum Endpunkt: die Modellzeile (Kit-Baustein) liest Liste, Wahl und Standard-Modell daraus; Familie und Backend der Quelle
   *  sagen dem Denk-Knopf, ob „aus“ moeglich ist (nicht der Modellname). Eine `LlmConnection` passt hinein. */
  llm: Omit<ModelBarConnection, "source"> & { source(): { defaultModel?: string; family: FamilyId | null; backend: BackendId } };
  /** Denkstufe des Modus `structured` (Settings → Request): `onLevel` ist die Stufe, auf die „an“ schaltet. */
  thinking: { current(): ThinkingLevel; onLevel(): ThinkingLevel; setLevel(level: ThinkingLevel): Promise<void> };
  /** Dieselben Werte, die auch die Sitzung bekommt (main.ts). */
  runOptions(): { sampleChars: number; budgetMs: number; maxHits: number };
  confirmThreshold(): number;
  getPresets(): PresetDef[];
  /** Ersetzt den Dialog „Änderungen prüfen“ (Tests). */
  review?: ChangeReviewHook;
};

const EMPTY_VAULT_OUTCOME = {
  applied: null,
  skippedChanged: [] as string[],
  unreadable: [] as string[],
  incomplete: [] as string[],
};

export class TransmuteView extends ItemView {
  private scopeKind: ScopeKind;
  private instruction = "";
  private refinement = "";
  private target = "";
  private pinned: Pinned | null = null;
  /** Container fuer den Teil-Draw, aus dem letzten Voll-Draw. */
  private parts: PanelParts = null;
  private editTimer: number | null = null;
  /** Hub (einmal gebaut) und die Container seiner Panels; jeder Inhalt darf neu gezeichnet werden. */
  private hub: HubController<TabId> | null = null;
  private workEl: HTMLElement | null = null;
  /** Die Modellzeile (Kit): einmal gebaut, ausserhalb des Voll-Draws, in `onClose` abgemeldet. */
  private bar: ModelBar | null = null;
  private libraryEl: HTMLElement | null = null;
  private reasoningOpen = false;

  /** Alles, was der vault-weite Lauf zum Zeichnen braucht. */
  private vault: VaultPanel = {
    filter: EMPTY_FILTER,
    candidates: 0,
    total: 0,
    folders: [],
    tags: [],
    files: [],
    expanded: new Set<string>(),
    totalHits: 0,
    run: RUN_IDLE,
    outcome: { ...EMPTY_VAULT_OUTCOME },
  };
  /** Die Kandidaten zum aktuellen Filter — Grundlage fuer Lauf und Stichprobe. */
  private vaultPaths: string[] = [];
  /** Der Beispieltext fuer das Modell. Wird beim Filterwechsel vorbereitet, damit
   *  `pinScope()` synchron bleiben kann. */
  private vaultSample: { text: string; label: string } | null = null;
  private abortCtrl: AbortController | null = null;
  /** Pause des Vault-Laufs (Kit `macrotask-pause`): ein Makrotask ohne Timer, den Chromium im Hintergrund nicht drosselt. In `onClose` geschlossen. */
  private readonly macrotask = createMacrotaskPause();
  private lastSnapshot: string | null = null;
  /** Der Haken „Änderungen prüfen“: einmal je Fenster, damit die Entscheidungen zum selben Vorschlag wieder dastehen. */
  private reviewHook: ChangeReviewHook | null = null;
  /** Prüfen oder Zurückholen läuft: ein zweiter Klick tut nichts. */
  private writing = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly deps: TransmuteViewDeps,
  ) {
    super(leaf);
    this.scopeKind = deps.defaultScope();
  }

  getViewType(): string {
    return VIEW_TYPE_TRANSMUTE;
  }

  getDisplayText(): string {
    return t("view.title");
  }

  getIcon(): string {
    return "replace";
  }

  protected onOpen(): Promise<void> {
    // View-lokaler Scope mit Fallthrough (PROF-OBS-14): ohne das editiert Mod+Z im
    // Eingabefeld das ganze Dokument statt des getippten Textes. View.scope ist
    // standardmaessig null — erst anlegen, dann registrieren.
    this.scope ??= new Scope(this.app.scope);
    this.scope.register(["Mod"], "z", () => false);
    this.scope.register(["Mod", "Shift"], "z", () => false);

    this.buildHub();
    this.deps.session().onChange((_state, reason) => {
      // Ein Voll-Draw leert den Container und zoege damit das Eingabefeld unter dem
      // Cursor weg — samt Fokus, Cursorposition und Undo-Stack des Feldes.
      if (reason === "edit") this.drawOutcome();
      else this.draw();
    });
    this.draw();
    // Der Bereich kommt beim Start aus den Einstellungen, nicht aus einem Klick — es findet
    // also kein `onScope` statt, und `onFilter` erst recht nicht. Ohne diesen Aufruf bleibt
    // `vaultPaths` leer, und das Panel behauptet „Keine Notiz passt zu diesem Bereich" fuer
    // einen vollen Vault (gemessen 2026-09-02: 12.002 Notizen, `vaultPaths: 0`).
    //
    // NACH `draw()`, nicht statt: `refreshCandidates` liest fuer den Beispieltext Dateien
    // und zeichnet erst am Ende — sonst bliebe das Panel bis dahin leer.
    if (this.scopeKind === "vault") void this.refreshCandidates();
    return Promise.resolve();
  }

  /** Kein Leaf-Detach hier (PROF-OBS-13) — Obsidian raeumt die View selbst ab.
   *  Der Timer dagegen muss weg, sonst feuert er in ein geleertes Panel. */
  protected onClose(): Promise<void> {
    this.clearEditTimer();
    this.abortCtrl?.abort();
    this.macrotask.close();
    this.bar?.destroy();
    this.bar = null;
    this.hub?.destroy();
    this.hub = null;
    return Promise.resolve();
  }

  /** Der Hub entsteht genau einmal; `draw()` zeichnet nur den Inhalt des Arbeitsbereichs neu. */
  private buildHub(): void {
    const panel = (id: TabId, label: () => string, icon: string, mount: (el: HTMLElement) => void, onShow?: () => void): HubPanel<TabId> => ({
      id,
      get label(): string { return label(); },
      icon,
      mount,
      onShow,
      destroy: () => {},
    });
    this.hub = buildHubInto(this.contentEl, [
      // Zwei Kinder: oben die Modellzeile (einmal gebaut), darunter der Arbeitsbereich, den `renderPanel` bei jedem Voll-Draw leert.
      panel("work", () => t("view.tabWork"), "replace", (el) => {
        this.bar = this.buildBar(el.createDiv({ cls: "transmute-model-host" }));
        this.workEl = el.createDiv();
      }),
      // Presets werden in den Einstellungen verwaltet — beim Oeffnen des Tabs frisch lesen.
      panel("library", () => t("view.tabLibrary"), "library", (el) => { this.libraryEl = el; }, () => { this.drawLibrary(); }),
    ], "work");
  }

  private handlers(): PanelHandlers {
    return {
      onScope: (scope) => {
        this.scopeKind = scope;
        if (scope === "vault") void this.refreshCandidates();
        else this.draw();
      },
      onFilter: (patch) => {
        this.vault.filter = { ...this.vault.filter, ...patch };
        void this.refreshCandidates();
      },
      onComputePreview: () => {
        void this.computeVaultPreview();
      },
      onToggleFile: (path) => {
        this.vault.files = toggleFile(this.vault.files, path);
        this.drawOutcome();
      },
      onToggleHit: (path, index) => {
        this.vault.files = toggleHit(this.vault.files, path, index);
        this.drawOutcome();
      },
      onExpand: (path) => {
        if (this.vault.expanded.has(path)) this.vault.expanded.delete(path);
        else this.vault.expanded.add(path);
        this.drawOutcome();
      },
      onAbort: () => {
        this.abortCtrl?.abort();
      },
      onUndo: () => {
        void this.undoVault();
      },
      onInstruction: (value) => {
        this.instruction = value;
      },
      onTarget: (value) => {
        this.target = value;
      },
      onRefinement: (value) => {
        this.refinement = value;
      },
      onGenerate: () => {
        void this.generate();
      },
      onRefine: () => {
        void this.refine();
      },
      onApply: () => {
        this.apply();
      },
      versionsButton: (parent) => {
        buildSnapshotBrowserButton(parent, this.app, { ...runOptions(), onRestored: (id) => this.runRestored(id), path: () => this.pinned?.path ?? null });
      },
      onRunList: () => {
        openRunList(this.app, { ...runOptions(), onRestored: (id) => this.runRestored(id) });
      },
      onSelectVersion: (index) => {
        this.deps.session().selectVersion(index);
      },
      onReset: () => {
        void this.resetWithConfirm();
      },
      renderMarkdown: (el, text) => {
        // Modell-Text: erst neutralisieren, dann rendern; scheitert der Renderer, bleibt der Rohtext.
        void renderMarkdownGuarded(this.app, neutralizeModelMarkdown(text), el, "", this)
          .catch(() => { (el).setText(text); });
      },
      onStartManual: () => {
        // Derselbe Weg wie beim Erzeugen — inklusive der Meldungen fuer Lesemodus,
        // fehlende Auswahl und fehlende Notiz. Ein zweiter Pfad wuerde driften.
        const pinned = this.pinScope();
        if (pinned === null) return;
        this.pinned = pinned;
        this.deps.session().startManual();
      },
      onEditRule: (patch) => {
        this.scheduleEdit(patch);
      },
      onLoadPreset: (preset) => {
        // Derselbe Weg wie "Von Hand" — nur mit den Feldern schon befuellt. Ein Preset
        // ERSETZT den Schritt, der sonst eine Regel erst entstehen laesst, nicht die
        // Evaluierung danach: editRule rechnet wie jede andere Handaenderung neu.
        const pinned = this.pinScope();
        if (pinned === null) return;
        this.pinned = pinned;
        this.deps.session().startManual();
        this.deps.session().editRule(
          { regex: preset.regex, flags: preset.flags, replacement: preset.replacement },
          pinned.text,
        );
        // `editRule` meldet "edit" und zeichnet nur das Ergebnis neu — die Regel-Felder, die
        // `startManual` leer gezeichnet hat, blieben leer, obwohl die Sitzung die Regel kennt.
        this.draw();
        // Das Ergebnis erscheint im Arbeitsbereich — ohne Wechsel saehe man nichts.
        this.hub?.setTab("work");
      },
      onAcceptRisk: () => {
        if (this.pinned === null) return;
        this.deps.session().acceptRisk(this.pinned.text);
      },
      onDiagnose: () => {
        // Dieselbe gemerkte Notiz wie fuer jede andere Runde — die Diagnose fragt ueber
        // genau den Text, den die Vorschau zeigt.
        if (this.pinned === null) return;
        void this.deps.session().diagnose(this.pinned.text);
      },
      onApplyFix: () => {
        if (this.pinned === null) return;
        this.deps.session().applyFix(this.pinned.text);
      },
      onCopyRule: () => {
        void this.copyRule();
      },
      onToggleReasoning: () => {
        // Nur merken, nicht zeichnen: das <details> hat sich selbst schon umgeschaltet.
        this.reasoningOpen = !this.reasoningOpen;
      },
      onToggle: (index) => {
        this.deps.session().toggle(index);
      },
      onSetAll: (value) => {
        if (this.scopeKind === "vault") {
          this.vault.files = setAllFiles(this.vault.files, value);
          this.drawOutcome();
          return;
        }
        this.deps.session().setAll(value);
      },
    };
  }

  /**
   * Liest den Arbeitsbereich aus der aktiven Notiz und merkt sie sich fuer die Runde.
   * Meldet den Grund, wenn es nicht geht.
   */
  private pinScope(): Pinned | null {
    // Der vault-weite Lauf braucht keine offene Notiz — der Umfang steht in den
    // Filterfeldern. Nur der BEISPIELTEXT fuer das Modell muss irgendwo herkommen.
    if (this.scopeKind === "vault") {
      if (this.vaultSample === null) {
        new Notice(t("view.noCandidates"));
        return null;
      }
      return {
        path: "",
        name: this.vaultSample.label,
        scope: "vault",
        text: this.vaultSample.text,
        baseOffset: 0,
      };
    }

    const note = mainMarkdownView(this.app);
    if (note === null) {
      new Notice(t("error.noEditor"));
      return null;
    }
    const { view } = note;
    const path = note.file.path;
    const read = readScope(view, this.scopeKind);
    if (read.kind === "reading-mode") {
      new Notice(t("error.readingMode"));
      return null;
    }
    if (read.kind === "no-selection") {
      new Notice(t("error.noSelection"));
      return null;
    }
    return {
      path,
      name: view.file?.basename ?? path,
      scope: this.scopeKind,
      text: read.text,
      baseOffset: read.baseOffset,
    };
  }

  /**
   * Der Bereich, auf den die Regel angewendet wird, im *aktuellen* Dokument.
   *
   * Bei „Ganze Notiz" ist das schlicht der jetzige Text. Bei „Auswahl" muss der damalige
   * Ausschnitt wiedergefunden werden — er kann sich verschoben haben, ohne sich geaendert
   * zu haben.
   */
  private currentRegion(documentText: string): { text: string; offset: number } | null {
    if (this.pinned === null) return null;
    if (this.pinned.scope !== "selection") return { text: documentText, offset: 0 };

    const found = locateQuote(documentText, { exact: this.pinned.text }, this.pinned.baseOffset);
    return found.kind === "found" ? { text: this.pinned.text, offset: found.start } : null;
  }

  /** Die gemerkte Notiz wiederfinden — welcher Reiter Fokus hat, ist dabei egal. */
  private pinnedView(): MarkdownView | null {
    if (this.pinned === null) return null;
    const view = viewForPath(this.app.workspace, this.pinned.path);
    if (view === null) new Notice(t("error.noteGone", this.pinned.name));
    return view;
  }

  private async generate(): Promise<void> {
    if (this.instruction.trim().length === 0) return;
    const pinned = this.pinScope();
    if (pinned === null) return;
    this.pinned = pinned;
    await this.deps.session().generate(this.instruction, pinned.text, this.target);
  }

  /**
   * Nachschaerfen laeuft gegen den gemerkten Textstand, nicht gegen die aktive Notiz.
   * Sonst muesste man erst den richtigen Reiter suchen, obwohl die Runde laengst an
   * einer bestimmten Notiz haengt.
   */
  private async refine(): Promise<void> {
    if (this.refinement.trim().length === 0 || this.pinned === null) return;
    const refinement = this.refinement;
    this.refinement = "";
    await this.deps.session().refine(refinement, this.pinned.text, this.target);
  }

  private apply(): void {
    if (this.writing) return;
    this.writing = true;
    const run = this.scopeKind === "vault" ? this.applyVault() : this.applyNote();
    void run.catch((err: unknown) => { new Notice(t("error.applyFailed", errorMessage(err))); }).finally(() => { this.writing = false; });
  }

  /** In der offenen Notiz: prüfen, Stand sichern, schreiben (`apply-note`). */
  private async applyNote(): Promise<void> {
    const active = this.deps.session().activeVersion;
    const pinned = this.pinned;
    if (active === null || pinned === null) return;

    const view = this.pinnedView();
    if (view === null) return;

    const region = this.currentRegion(view.editor.getValue());
    if (region === null) {
      new Notice(t("error.noteChanged"));
      return;
    }

    // Nicht auf die alten Positionen vertrauen, sondern die Regel gegen den jetzigen Text
    // neu ausfuehren. Geschrieben wird nur, wenn dabei dieselben Ersetzungen herauskommen
    // wie in der Vorschau.
    const fresh = this.deps.session().revalidate(region.text);
    if (fresh.kind === "changed") {
      new Notice(t("error.noteChanged"));
      return;
    }

    this.reviewHook ??= this.deps.review ?? createChangeReviewHook(this.app, { mode: () => "before-write", strings: { lang: getLang() } });
    const out = await applyToNote(this.app, view, {
      path: pinned.path, label: pinned.name, region, hits: fresh.hits, selected: active.selected, review: this.reviewHook,
    });
    if (out.status === "changed") { new Notice(t("error.noteChanged")); return; }
    if (out.status === "snapshot-failed") { new Notice(t("error.snapshotFailed", out.message)); return; }
    if (out.status === "revise") {
      // Abgelehntes und Kommentare steuern die naechste Runde, gegen den gemerkten Textstand wie jedes Nachschaerfen.
      // Nicht abwarten: die Modellrunde ist kein Schreiben und haelt weder die Anwenden-Sperre noch meldet sich ihr Fehler als gescheitertes Anwenden.
      void this.deps.session().refine(changeFeedbackText(out.feedback, { lang: getLang() }), pinned.text, this.target)
        .catch((err: unknown) => { new Notice(errorMessage(err)); });
      return;
    }
    if (out.status !== "applied") return;

    new Notice(out.count === null ? t("view.appliedPartial") : t("view.applied", out.count));
    // Muster, Flags und Ersetzung bleiben stehen — ein zweites Anwenden mit kleiner
    // Korrektur braucht sonst jedes Mal eine neue Anfrage von vorn. "Zurücksetzen"
    // leert bewusst, das Anwenden selbst tut es nicht mehr.
    //
    // Bei Geltungsbereich "Ganze Notiz" wird der gemerkte Textstand auf den frischen
    // Inhalt nachgezogen: sonst rechnet eine Handaenderung DANACH (editRule) noch gegen
    // den Text von VOR dieser Anwendung, und die Trefferliste zeigt Positionen, die es
    // im Dokument nicht mehr gibt. Bei "Auswahl" bleibt der alte Anker stehen — die
    // Auswahl selbst ist durch die Ersetzung ohnehin nicht mehr wiederzufinden, ein
    // zweites Anwenden dort meldet dann korrekt "error.noteChanged" (Revalidierung).
    if (this.pinned === pinned && pinned.scope !== "selection") {
      this.pinned = { ...pinned, text: view.editor.getValue() };
    }
  }

  /**
   * Die Regel erst nach einer Tippause neu rechnen.
   *
   * window, nicht activeWindow: die prefer-window-timers-Regel des Stores zielt auf
   * DOM-Timer, dieser hat keinen DOM-Bezug.
   */
  private scheduleEdit(patch: Partial<RuleDraft>): void {
    this.clearEditTimer();
    this.editTimer = window.setTimeout(() => {
      this.editTimer = null;
      if (this.pinned === null) return;
      this.deps.session().editRule(patch, this.pinned.text);
    }, EDIT_DELAY_MS);
  }

  private clearEditTimer(): void {
    if (this.editTimer !== null) {
      window.clearTimeout(this.editTimer);
      this.editTimer = null;
    }
  }

  private async copyRule(): Promise<void> {
    const active = this.deps.session().activeVersion;
    if (active === null) return;
    // effectiveFlags, nicht rule.flags: kopiert wird, was wirklich laeuft.
    const text = `/${active.rule.regex}/${effectiveFlags(active.rule.flags)}`;
    // Kein try/catch: copyToClipboard rejectet nie (kit-obsidian/clipboard.ts:89-90) — ein
    // stehengelassenes catch feuerte nie und taeuschte den naechsten Leser ueber den Ort
    // des Fehlerpfads. Der liegt jetzt in failedMessage.
    await copyToClipboard(text, {
      copiedMessage: t("view.copied"),
      failedMessage: (_reason, err) => t("view.copyFailed", errorMessage(err)),
    });
  }

  // ---------------------------------------------------------------------------
  // Vault-Scope

  private evalOptions(): EvalOptions {
    const opts = this.deps.runOptions();
    return { budgetMs: opts.budgetMs, now: () => Date.now(), maxHits: opts.maxHits };
  }

  private folderChoices(): string[] {
    const out = new Set<string>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      const cut = file.path.lastIndexOf("/");
      if (cut > 0) out.add(file.path.slice(0, cut));
    }
    return [...out].sort();
  }

  private tagChoices(): string[] {
    return allTags(this.app);
  }

  /** Kandidaten, Vervollstaendigungen und Beispieltext zum aktuellen Filter. */
  private async refreshCandidates(): Promise<void> {
    this.vaultPaths = listCandidates(this.app, this.vault.filter);
    this.vault.candidates = this.vaultPaths.length;
    this.vault.total = this.app.vault.getMarkdownFiles().length;
    this.vault.folders = this.folderChoices();
    this.vault.tags = this.tagChoices();
    this.vaultSample = await this.buildVaultSample();
    this.draw();
  }

  /**
   * Der Beispieltext fuer den Prompt.
   *
   * Die offene Notiz gewinnt — aber nur, wenn der Filter sie einschliesst. Sonst baut das
   * Modell die Regel an einem Text, der gar nicht im Umfang liegt.
   */
  private async buildVaultSample(): Promise<{ text: string; label: string } | null> {
    const activePath = mainMarkdownView(this.app)?.file.path ?? null;
    const source = chooseSampleSource(activePath, this.vaultPaths);
    if (source.kind === "none") return null;

    const read = makeReader(this.app);
    const paths = source.kind === "active" ? [source.path] : source.paths;
    const parts: { path: string; text: string }[] = [];
    for (const path of paths) {
      const text = await read(path);
      if (text !== null) parts.push({ path, text });
    }
    if (parts.length === 0) return null;

    const label = source.kind === "active"
      ? t("view.sampleFrom", parts[0]?.path ?? "")
      : t("view.sampleFromMany", String(parts.length));
    return { text: buildSample(parts, this.deps.runOptions().sampleChars), label };
  }

  private setRun(next: typeof this.vault.run): void {
    this.vault.run = next;
    this.drawOutcome();
  }

  /**
   * Die Vorschau ueber den ganzen Umfang.
   *
   * Bewusst an einem Knopf und nicht am Tipp-Timer: ein paar hundert Notizen zu lesen ist
   * nichts, was zwischen zwei Tastendruecken passieren sollte.
   */
  private async computeVaultPreview(): Promise<void> {
    const active = this.deps.session().activeVersion;
    if (active === null) return;

    const ctrl = new AbortController();
    this.abortCtrl = ctrl;
    this.vault.expanded.clear();
    this.vault.outcome = { ...EMPTY_VAULT_OUTCOME };
    this.setRun(runStarted(this.vaultPaths.length));

    const run = await runOverFiles(
      this.vaultPaths,
      active.rule,
      active.riskAccepted === active.rule.regex,
      makeReader(this.app),
      this.evalOptions(),
      {
        signal: ctrl.signal,
        onProgress: (done, _total, path) => this.setRun(runProgressed(this.vault.run, done, path)),
        // Echter Makrotask: ohne ihn wird der Klick auf „Abbrechen" nie zugestellt.
        yieldToUi: () => this.macrotask.pause(),
      },
    );
    this.abortCtrl = null;

    this.vault.files = run.files;
    this.vault.totalHits = run.totalHits;
    this.vault.outcome = {
      applied: null,
      skippedChanged: [],
      unreadable: run.unreadable,
      incomplete: run.files.filter((f) => !f.complete).map((f) => f.path),
    };
    this.setRun(run.aborted
      ? runAborted(this.vault.run)
      : runFinished(this.vault.run, run.files.length, run.totalHits));
  }

  private async applyVault(): Promise<void> {
    const counted = countSelected(this.vault.files);
    if (counted.files === 0) return;
    if (counted.files >= this.deps.confirmThreshold()) {
      new ConfirmModal(this.app, counted.files, counted.hits, () => { void this.writeVault(); }).open();
      return;
    }
    await this.writeVault();
  }

  /**
   * Erst sichern, dann aendern.
   *
   * Scheitert der Snapshot, wird NICHTS geschrieben — ein Snapshot, der parallel zum
   * Schreiben entsteht, schuetzt genau die Dateien nicht, bei denen es schiefging.
   */
  private async writeVault(): Promise<void> {
    const active = this.deps.session().activeVersion;
    if (active === null) return;
    const touched = this.vault.files.filter((f) => f.selected.some((s) => s)).map((f) => f.path);

    let run: VaultRun;
    try {
      run = await startVaultRun(this.app, active.rule, touched);
    } catch (err) {
      new Notice(t("error.snapshotFailed", errorMessage(err)));
      return;
    }

    this.setRun(runPhaseChanged(runStarted(touched.length), "writing"));
    const out = await writeSelected(
      this.app, this.vault.files, active.rule,
      active.riskAccepted === active.rule.regex, this.evalOptions(),
      (done, _total, path) => this.setRun(runProgressed(this.vault.run, done, path)),
      (path, text) => run.wrote(path, text),
    );
    await run.finish();

    this.lastSnapshot = run.id;
    this.vault.outcome = {
      // Angezeigt wird der Zeitstempel; der Ordner liegt unter `snapshots/by-run/`.
      applied: { files: out.written, hits: out.hits, snapshotDir: run.id.slice(run.id.lastIndexOf("/") + 1) },
      skippedChanged: out.skippedChanged,
      unreadable: this.vault.outcome.unreadable,
      incomplete: this.vault.outcome.incomplete,
    };
    if (out.failedAt !== null) {
      new Notice(t(
        "error.writeFailed",
        String(out.written), String(touched.length), out.failedAt.message,
      ));
    }
    this.setRun(runFinished(this.vault.run, out.written, out.hits));
  }

  /** „Rückgängig“ am Ergebnis: der Kit-Dialog „Lauf zurückholen“ für den letzten Lauf. Ältere Läufe stehen in der Liste (`openRunList`). */
  private async undoVault(): Promise<void> {
    if (this.lastSnapshot === null || this.writing) return;
    this.writing = true;
    try {
      const out = await restoreVaultRun(this.app, this.lastSnapshot);
      // Abbruch oder Fehler (das Kit meldet ihn): Ergebnis und Rückgängig bleiben stehen.
      if (out.status === "cancelled" || out.status === "failed") return;
      this.forgetLastRun();
    } finally {
      this.writing = false;
    }
  }

  /** Ein Lauf ist anderswo zurückgeholt worden (Läufe-Liste, „Stände dieser Datei“, Befehl): war es der letzte dieses Panels, verschwinden Ergebnis und „Rückgängig“. */
  runRestored(runId?: string): void {
    if (runId !== undefined && runId === this.lastSnapshot) this.forgetLastRun();
  }

  private forgetLastRun(): void {
    this.vault.outcome = { ...EMPTY_VAULT_OUTCOME };
    this.lastSnapshot = null;
    this.draw();
  }

  private panelModel(): PanelModel {
    return {
      state: this.deps.session().state,
      scope: this.scopeKind,
      instruction: this.instruction,
      refinement: this.refinement,
      showTarget: this.deps.showTargetField(),
      target: this.target,
      pinnedName: this.pinned?.name ?? null,
      reasoningOpen: this.reasoningOpen,
      // `hasRule` kommt aus derselben Quelle, die `computeVaultPreview` prueft — nicht
      // aus einer zweiten Bedingung, die dasselbe zu wissen glaubt.
      vault: this.scopeKind === "vault"
        ? { ...this.vault, hasRule: this.deps.session().activeVersion !== null }
        : undefined,
    };
  }

  /** „Zuruecksetzen“ verwirft eine Vorschau samt Verlauf; deshalb dort mit Rueckfrage. Ohne Vorschau gibt es nichts zu verlieren. */
  async resetWithConfirm(): Promise<void> {
    if (this.deps.session().state.phase === "preview") {
      const ok = await confirmAction(this.app, {
        title: t("view.resetConfirmTitle"),
        message: t("view.resetConfirmBody"),
        confirmLabel: t("view.reset"),
        cancelLabel: t("view.cancel"),
      });
      if (!ok) return;
    }
    this.resetNow();
  }

  private resetNow(): void {
    // Die Anweisung bleibt stehen: geleert wird das Ergebnis, nicht der Gedanke.
    this.clearEditTimer();
    this.refinement = "";
    this.pinned = null;
    this.vault.files = [];
    this.vault.totalHits = 0;
    this.vault.expanded.clear();
    this.vault.run = RUN_IDLE;
    this.vault.outcome = { ...EMPTY_VAULT_OUTCOME };
    this.lastSnapshot = null;
    this.deps.session().reset();
  }

  private draw(): void {
    if (this.workEl === null) return;
    this.parts = renderPanel(this.workEl, this.panelModel(), this.handlers());
    // Die Sperre haengt an der Phase (`generating`): die Zeile zeichnet sich aus dem Zustand neu, ohne neu gebaut zu werden.
    this.bar?.update();
  }

  /** Die Modellzeile des Kits (`buildModelBar`, UI-STANDARD §8) samt Denk-Knopf; gesperrt, solange ein Lauf laeuft. */
  private buildBar(host: HTMLElement): ModelBar {
    const { llm, thinking } = this.deps;
    return buildModelBar({
      app: this.app,
      containerEl: host,
      llm,
      strings: { lang: getLang() },
      disabled: () => this.deps.session().state.phase === "generating",
      thinking: {
        family: () => llm.source().family,
        backend: () => llm.source().backend,
        current: () => thinking.current(),
        onLevel: () => thinking.onLevel(),
        setLevel: (level) => thinking.setLevel(level),
        levelPicker: () => false,
        strings: {
          button: (level) => (level === "off" ? t("view.thinkingOff") : t("view.thinkingOn")),
          // „Aus“ nicht moeglich (Claude, gpt-oss, gemma 4 auf LM Studio): Beschriftung und Hinweis aus dem Kit, in der Sprache der Oberflaeche.
          offNotPossible: thinkingOffTexts(getLang()),
          level: (level) => t(`view.thinkingLevel.${level}`),
          pickerLabel: t("view.thinkingPicker"),
        },
      },
    });
  }

  private drawLibrary(): void {
    if (this.libraryEl === null) return;
    renderLibrary(this.libraryEl, this.deps.getPresets(), this.handlers());
  }

  /** Teil-Draw: Verlauf und Ergebnis neu, die Regel-Felder bleiben stehen. */
  private drawOutcome(): void {
    renderOutcome(this.parts, this.panelModel(), this.handlers());
  }
}
