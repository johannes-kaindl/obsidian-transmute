// vendored from obsidian-kit@0.178.0, src/apps/transmute/obsidian/view.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Das Fenster „Suchen und Ersetzen“: ein Hub aus Arbeitsbereich, Bibliothek und Spickzettel. Der Arbeitsbereich ist das Auftrags-Fenster des Kits (`buildPromptPanel`); dieses Modul zeichnet nur das Eigene:
// Station 3 Bereich, Vault-Filter, Zielfeld und „Regel selbst schreiben“, den Editor-Platz mit den Regel-Feldern, die Regel-Auskunft als Vorschau und darunter Problem, Treffer (Prüfliste),
// Vault-Rumpf und Diagnose. Sitzung, Lauf und Schreibwege liegen in `./desk`.
import { ItemView, Scope, type EventRef, type WorkspaceLeaf } from "obsidian";
import { letModEnterThrough } from "../../../kit-obsidian/mod-enter";
import { buildPromptPanel, type PromptPanel, type PromptPanelSlots } from "../../../kit-obsidian/prompt-panel";
import { buildHubInto, type HubController, type HubPanel } from "../../../kit-obsidian/hub";
import { openRunList } from "../../../kit-obsidian/snapshot-browser";
import { type ModelBarThinkingResult } from "../../../kit-obsidian/model-bar";
import { t } from "../../../kit/i18n";
import type { PresetDef } from "../core/settings";
import { fromModel } from "../core/rule-origin";
import type { RuleDraft, Version } from "../core/types";
import { countSelected } from "../../../kit/hit-selection";
import { ruleKey, type RuleSession, type TransmuteDesk } from "./desk";
import { runOptions } from "./snapshot-io";
import { renderScopeBlock, renderVaultBody, updateScopeStatus } from "./vault-render";
import { renderCheatsheet, renderDiagnosis, renderHits, renderLibrary, renderProblem, renderRule, renderRuleInfo, renderScopeSwitch, type HitFocus } from "./view-render";

export const VIEW_TYPE_TRANSMUTE = "transmute-panel";

/** Die Tabs des Hubs: Arbeitsbereich, Bibliothek der gespeicherten Regeln, Regex-Spickzettel. */
type TabId = "work" | "library" | "cheat";

/** Tipppause, nach der die Regel neu gerechnet wird: ohne sie liefe jeder halbfertige Zwischenstand, von denen manche teuer sind. */
const EDIT_DELAY_MS = 300;
/** So lange wartet die Tipppause nach einem `mousedown` in der Trefferliste höchstens auf das Loslassen: ein verschlucktes `mouseup` (Kontextmenü, Fensterwechsel) soll die Eingabe nicht festhalten. */
const PRESS_LIMIT_MS = 10_000;

export type TransmuteViewDeps = {
  desk: TransmuteDesk;
  showTargetField(): boolean;
  getPresets(): PresetDef[];
  /** Die Regel des Arbeitsbereichs als Eintrag der Bibliothek anlegen (Namensabfrage, Dubletten). */
  addPreset(rule: Omit<PresetDef, "id" | "name">): Promise<void>;
};

export class TransmuteView extends ItemView {
  private frameInstance: PromptPanel | null = null;
  private hub: HubController<TabId> | null = null;
  private libraryEl: HTMLElement | null = null;
  private vaultBody: HTMLElement | null = null;
  private scopeBlock: HTMLElement | null = null;
  private offs: (() => void)[] = [];
  private refs: EventRef[] = [];
  private editTimer: number | null = null;
  /** Schreibt das Getippte der gezeichneten Regel-Felder sofort in die Sitzung. */
  private flushEdit: (() => void) | null = null;
  /** Nimmt den Zuhörer auf das Loslassen der Maustaste zurück. */
  private releaseOff: (() => void) | null = null;
  /** Getipptes, das noch nicht in der Regel steht, samt der Regel, an der es begann: übersteht ein Neuzeichnen des Editors innerhalb der Tipppause. */
  private unflushed: { base: string; patch: Partial<RuleDraft> } | null = null;
  private hitFocus: HitFocus = null;
  /** Der Arbeitsbereich und der Platz des Klapp-Knopfs darin. */
  private workEl: HTMLElement | null = null;
  private inputToggleHost: HTMLElement | null = null;
  private inputCollapsed = false;
  /** Die Runde, für die schon einmal selbsttätig eingeklappt wurde: wer aufklappt, bleibt offen, bis ein neues Ergebnis kommt. */
  private collapsedFor: string | null = null;

  constructor(leaf: WorkspaceLeaf, private readonly deps: TransmuteViewDeps) {
    super(leaf);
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

  private get desk(): TransmuteDesk {
    return this.deps.desk;
  }

  /** Der Rahmen des offenen Fensters (`registerThinkingCommand`, Tests, Treiber). */
  get panel(): PromptPanel | null {
    return this.frameInstance;
  }

  /** Ziel von `registerThinkingCommand`. */
  thinkingTarget(): { toggleThinking(): Promise<ModelBarThinkingResult> } | null {
    return this.frameInstance;
  }

  protected onOpen(): Promise<void> {
    // View-lokaler Scope mit Fallthrough (PROF-OBS-14): ohne das editiert Mod+Z im Eingabefeld das ganze Dokument statt des getippten Textes.
    this.scope ??= new Scope(this.app.scope);
    this.scope.register(["Mod"], "z", () => false);
    this.scope.register(["Mod", "Shift"], "z", () => false);
    letModEnterThrough(this);

    this.release();
    this.contentEl.empty();
    this.buildHub();
    this.offs.push(this.desk.onChange((change) => {
      if (change === "body") this.drawVaultBody();
      else this.drawCandidates();
    }));
    const follow = (): void => {
      this.desk.offerCurrent();
      this.frameInstance?.refreshAccept();
    };
    this.refs.push(this.app.workspace.on("active-leaf-change", follow), this.app.workspace.on("file-open", follow));
    follow();
    // Der Bereich kommt beim Start aus den Einstellungen, nicht aus einem Klick: ohne diesen Aufruf blieben die Kandidaten leer (gemessen 2026-09-02: 12.002 Notizen, `vaultPaths: 0`).
    if (this.desk.session().scope === "vault") void this.desk.refreshCandidates();
    return Promise.resolve();
  }

  /** Kein Leaf-Detach hier (PROF-OBS-13). Lauf und Sitzung bleiben beim Halter; Obsidian wartet nicht auf die Rückfrage, die läuft nach `destroy()` weiter und erreicht den Halter. */
  protected onClose(): Promise<void> {
    // Getipptes, das die Tipppause noch hält, geht in die Sitzung des Halters; `release` löschte nur den Zeitgeber, und die letzte Eingabe wäre weg.
    this.flushEdit?.();
    const panel = this.frameInstance;
    this.frameInstance = null;
    if (panel !== null) {
      void panel.requestClose();
      panel.destroy();
    }
    this.release();
    this.contentEl.empty();
    return Promise.resolve();
  }

  private release(): void {
    this.clearEditTimer();
    for (const off of this.offs) off();
    this.offs = [];
    for (const ref of this.refs) this.app.workspace.offref(ref);
    this.refs = [];
    this.frameInstance?.destroy();
    this.frameInstance = null;
    this.hub?.destroy();
    this.hub = null;
    this.libraryEl = null;
    this.vaultBody = null;
    this.scopeBlock = null;
    this.workEl = null;
    this.inputToggleHost = null;
  }

  /** Der Hub entsteht genau einmal je Öffnen; der Rahmen zeichnet den Arbeitsbereich selbst. */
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
      panel("work", () => t("view.tabWork"), "replace", (el) => {
        el.addClass("transmute-panel");
        this.workEl = el;
        this.frameInstance = buildPromptPanel<Version, RuleSession>(el, this.desk.panelHost, this.desk.panelDeps(), this.slots());
      }),
      // Presets werden in den Einstellungen verwaltet: beim Öffnen des Tabs frisch lesen.
      panel("library", () => t("view.tabLibrary"), "library", (el) => { this.libraryEl = el; }, () => { this.drawLibrary(); }),
      panel("cheat", () => t("view.tabCheat"), "book-open", (el) => { renderCheatsheet(el); }),
    ], "work");
  }

  private slots(): PromptPanelSlots<Version, RuleSession> {
    return {
      renderControls: (host) => { this.renderControls(host); },
      renderEditor: (host, round, _session, ctx) => { this.renderEditor(host, round, ctx); },
      // Nur der Bereich: Getipptes steht nie im Schlüssel, und die erste Taste auf einer Modellrunde hängt eine Runde an, ohne neu zu zeichnen; fremde Änderungen zeichnen ohnehin neu.
      editorKey: (s) => s.scope,
      renderPreview: (host, round) => {
        if (round === null) return;
        const s = this.desk.session();
        renderRuleInfo(host, round, s.scope === "vault" ? (s.pin?.name ?? null) : null);
      },
      renderChanges: (host, round, _session, ctx) => { this.renderChanges(host, round, ctx.busy()); },
      roundLabel: (v) => (v.source === "manual" ? t("view.edited") : v.source === "fix" ? t("view.fixRound") : v.instruction),
      roundMeta: (v) => t("view.matches", v.hits.length),
      roundText: (v) => (v.rule.regex === "" ? "" : `/${v.rule.regex}/${v.rule.flags}`),
      quality: () => ({ measured: true, text: "" }),
      sendLabel: (s) => (s.rounds.rounds.length === 0 ? t("view.generate") : t("view.refine")),
      acceptWays: (s) => this.desk.ways(s),
      dispose: () => { this.clearEditTimer(); },
    };
  }

  /** Station 3: Bereich, beim ganzen Vault die Filter und die Läufe-Liste, das optionale Zielfeld und der Weg ohne Modell. */
  private renderControls(host: HTMLElement): void {
    const desk = this.desk;
    const s = desk.session();
    this.scopeBlock = null;
    renderScopeSwitch(host, s.scope, (scope) => { void desk.setScope(scope); });
    if (s.scope === "vault") {
      const wrap = host.createDiv();
      renderScopeBlock(wrap, { ...desk.vault, hasRule: s.rounds.rounds.length > 0 }, {
        onFilter: (patch) => { void desk.setFilter(patch); },
        onComputePreview: () => { desk.computePreview(); },
      });
      this.scopeBlock = wrap;
      const runs = host.createEl("button", { text: t("view.savedRuns"), cls: "transmute-runs-link transmute-link", attr: { type: "button" } });
      runs.addEventListener("click", () => { openRunList(this.app, { ...runOptions(), onRestored: (id) => desk.runRestored(id) }); });
    }
    if (this.deps.showTargetField()) {
      host.createDiv({ text: t("view.target"), cls: "transmute-label", attr: { id: "transmute-target-label" } });
      const input = host.createEl("input", { attr: { type: "text", placeholder: t("view.targetPlaceholder"), "aria-labelledby": "transmute-target-label" }, cls: "transmute-target" });
      input.value = desk.targetField;
      input.addEventListener("input", () => { desk.targetField = input.value; });
    }
    // Kein Tab und kein Modus: der Link öffnet dieselbe Vorschau, nur mit leerem Muster.
    const manual = host.createEl("button", { text: t("view.startManual"), cls: "transmute-manual-link transmute-link", attr: { type: "button" } });
    manual.addEventListener("click", () => { desk.startManual(); });
  }

  /** Die Regel-Felder. Handler lesen die Sitzung über `ctx.session()`; die Tipppause sammelt Änderungen an mehreren Feldern, statt nur die letzte zu behalten. Zeichnet der Rahmen den Editor
   *  währenddessen neu (eine Änderung von anderswo), wandert das Getippte mit, aber nur auf eine Runde mit derselben Regel. */
  private renderEditor(host: HTMLElement, round: Version | null, ctx: { session(): RuleSession; setSession(s: RuleSession): void }): void {
    this.clearEditTimer();
    const carried = this.unflushed;
    this.unflushed = null;
    if (round === null) return;
    const base = ruleKey(round.rule);
    const flush = (): void => {
      this.clearEditTimer();
      const patch = this.unflushed?.patch ?? {};
      this.unflushed = null;
      if (Object.keys(patch).length === 0) return;
      const s = ctx.session();
      const next = this.desk.edited(s, patch, (done) => { ctx.setSession(done); });
      if (next !== s) ctx.setSession(next);
    };
    // Kein `debounced` (code-kit): zwei Fristen (Tipppause, Obergrenze bei gedrückter Maustaste) teilen sich `editTimer`, und `holdEdit` hält die Pause an.
    // window, nicht activeWindow: die prefer-window-timers-Regel des Stores zielt auf DOM-Timer, dieser hat keinen DOM-Bezug.
    const wait = (): void => {
      this.clearEditTimer();
      this.editTimer = window.setTimeout(flush, EDIT_DELAY_MS);
    };
    this.flushEdit = flush;
    if (carried !== null && carried.base === base) {
      this.unflushed = carried;
      wait();
    }
    const shown = this.unflushed === null ? round : { ...round, rule: { ...round.rule, ...this.unflushed.patch } };
    renderRule(host, shown, {
      onPatch: (patch, now) => {
        this.unflushed = { base: this.unflushed?.base ?? base, patch: { ...this.unflushed?.patch, ...patch } };
        if (now) flush();
        else wait();
      },
      onFlush: flush,
      onSavePreset: (rule) => {
        flush();
        const shown = this.desk.activeVersion();
        void this.deps.addPreset({ ...rule, ...(shown !== null && fromModel(shown) ? { fromModel: true as const } : {}) });
      },
    });
  }

  /** Offene Eingabe und `mousedown` auf einer Treffer-Karte: das Feld behält den Fokus und die Tipppause wartet, sonst baute das Spülen die Karten zwischen `mousedown` und Klick neu und der Klick ginge ins Leere. */
  private holdEdit(event: Event): void {
    if (this.unflushed === null) return;
    event.preventDefault();
    this.clearEditTimer();
    // Solange die Taste unten ist, wird nicht gespült, egal wie lange. Der Klick kommt unmittelbar nach `mouseup`, vor dem Zeitgeber; bleibt er aus (Maus weggezogen), läuft die Eingabe trotzdem durch.
    const doc = this.contentEl.ownerDocument;
    const released = (): void => {
      this.clearEditTimer();
      this.editTimer = window.setTimeout(() => this.flushEdit?.(), EDIT_DELAY_MS);
    };
    doc.addEventListener("mouseup", released, true);
    this.releaseOff = (): void => doc.removeEventListener("mouseup", released, true);
    this.editTimer = window.setTimeout(() => this.flushEdit?.(), PRESS_LIMIT_MS);
  }

  /** Spült erst die offene Eingabe. `false`, wenn die Regel danach an anderen Stellen trifft als die Liste, auf die geklickt wurde. */
  private settled(shown: Version): boolean {
    if (this.unflushed === null) return true;
    this.flushEdit?.();
    const hits = this.desk.activeVersion()?.hits ?? [];
    return hits.length === shown.hits.length && hits.every((h, i) => h.start === shown.hits[i]?.start && h.end === shown.hits[i]?.end);
  }

  private clearEditTimer(): void {
    this.releaseOff?.();
    this.releaseOff = null;
    if (this.editTimer !== null) {
      window.clearTimeout(this.editTimer);
      this.editTimer = null;
    }
  }

  private renderChanges(host: HTMLElement, round: Version | null, busy: boolean): void {
    this.vaultBody = null;
    this.inputToggleHost = null;
    if (round === null) {
      this.collapsedFor = null;
      this.inputCollapsed = false;
      this.workEl?.removeClass("is-input-collapsed");
      return;
    }
    const desk = this.desk;
    this.inputToggleHost = host.createDiv();
    this.syncInput(busy);
    renderProblem(host, round, () => { void desk.acceptRisk(); });
    const vault = desk.session().scope === "vault";
    if (vault) {
      desk.syncPreview();
      this.vaultBody = host.createDiv({ cls: "transmute-vault-body" });
      this.drawVaultBody(busy);
    } else {
      const focus = this.hitFocus;
      this.hitFocus = null;
      renderHits(host, round, {
        onPress: (event) => { this.holdEdit(event); },
        onToggle: (index) => {
          const want = round.selected[index] !== true;
          if (!this.settled(round)) return;
          this.hitFocus = { id: String(index), cls: want ? "okit-review-accept" : "okit-review-reject" };
          // Nach dem Spülen ist die Auswahl neu: gesetzt wird, was der Klick meinte.
          if (desk.activeVersion()?.selected[index] !== want) desk.toggle(index);
        },
        onSetAll: (value) => { if (this.settled(round)) desk.setAll(value); },
      }, focus, desk.replacedAll(round));
    }
    // Über den ganzen Vault ist „findet nichts“ erst nach der Vorschau eine Aussage.
    if (vault && round.diagnosis === null && (desk.vault.pending === true || desk.vault.totalHits > 0)) return;
    if (!vault && desk.replacedAll(round)) return;
    renderDiagnosis(host, round, { onDiagnose: () => desk.diagnose(), onApplyFix: () => { void desk.applyFix(); } });
  }

  /** Der Eingabeteil (Modell, Bereich, Auftrag, Regel) klappt ein, sobald ein neues Ergebnis Treffer hat: in der Seitenleiste bliebe der Liste sonst nur ein Streifen. Eine Änderung von Hand klappt nichts
   *  zu, und ohne Treffer, bei einem Problem oder im Lauf steht alles offen. Ausblenden macht das CSS der App, der Rahmen zeichnet unverändert. */
  private syncInput(busy: boolean): void {
    const host = this.inputToggleHost;
    const round = this.desk.activeVersion();
    if (host === null || round === null) return;
    host.empty();
    const s = this.desk.session();
    const vault = this.desk.vault;
    const hits = round.problem !== null ? 0 : s.scope !== "vault" ? round.hits.length : vault.run.status === "running" ? 0 : vault.totalHits;
    const available = hits > 0 && !busy;
    const key = `${s.scope}:${s.rounds.rounds.length}:${s.rounds.active}:${ruleKey(round.rule)}`;
    if (available && round.source !== "manual" && key !== this.collapsedFor) {
      this.collapsedFor = key;
      this.inputCollapsed = true;
    }
    this.workEl?.toggleClass("is-input-collapsed", available && this.inputCollapsed);
    if (!available) return;
    const button = host.createEl("button", { cls: "transmute-input-toggle transmute-link", attr: { type: "button" } });
    const paint = (): void => {
      button.setText(t(this.inputCollapsed ? "view.showInput" : "view.hideInput"));
      button.setAttribute("aria-expanded", this.inputCollapsed ? "false" : "true");
      this.workEl?.toggleClass("is-input-collapsed", this.inputCollapsed);
    };
    paint();
    button.addEventListener("click", () => {
      this.inputCollapsed = !this.inputCollapsed;
      paint();
    });
  }

  /** Der Rumpf des Vault-Laufs: Fortschritt, Trefferliste, Knopf zum Schreiben und Ergebnis. Neu gezeichnet wird er allein (Fortschritt, Häkchen), nie die Regel. */
  private drawVaultBody(busy: boolean = this.desk.panelHost.busy()): void {
    const host = this.vaultBody;
    if (host === null) return;
    const desk = this.desk;
    this.syncInput(busy);
    host.empty();
    renderVaultBody(host, desk.vault, {
      onToggleFile: (path) => desk.toggleVaultFile(path),
      onToggleHit: (path, index) => desk.toggleVaultHit(path, index),
      onExpand: (path) => desk.expand(path),
      onSetAll: (value) => desk.setAllVault(value),
      onUndo: () => { void desk.undoVault(); },
    });
    // Der Rahmen sperrt im Lauf nur, was beim Sperren dasteht; ein Neubau aus „body“ (Häkchen) gäbe „Alle“ und „Keine“ sonst frei. Frei werden sie mit dem Neuzeichnen nach dem Lauf.
    if (busy) for (const button of Array.from(host.querySelectorAll<HTMLButtonElement>("button"))) button.disabled = true;
    if (desk.vault.run.status === "running") return;
    const counted = countSelected(desk.vault.files);
    if (counted.files === 0) return;
    const apply = host.createEl("button", { text: t("view.apply"), cls: "mod-cta transmute-vault-apply", attr: { type: "button" } });
    apply.disabled = busy;
    apply.addEventListener("click", () => desk.applyVault());
  }

  /** Neue Kandidaten: die Bedienteile neu, und falls ein Filterfeld den Fokus hält (dann verschiebt der Rahmen das), wenigstens Zahl und Knopf sofort. */
  private drawCandidates(): void {
    if (this.desk.session().scope !== "vault") return;
    if (this.frameInstance?.refreshControls() === "deferred" && this.scopeBlock !== null) {
      updateScopeStatus(this.scopeBlock, { ...this.desk.vault, hasRule: this.desk.session().rounds.rounds.length > 0 });
    }
  }

  private drawLibrary(): void {
    if (this.libraryEl === null) return;
    renderLibrary(this.libraryEl, this.deps.getPresets(), {
      onLoadPreset: (preset) => {
        // Das Ergebnis erscheint im Arbeitsbereich: ohne Wechsel sähe man nichts.
        void this.desk.loadPreset(preset).then((ok) => { if (ok) this.hub?.setTab("work"); });
      },
    });
  }
}
