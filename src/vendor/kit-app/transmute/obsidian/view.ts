// vendored from obsidian-kit@0.131.0, src/apps/transmute/obsidian/view.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Das Fenster „Suchen und Ersetzen“: ein Hub aus Arbeitsbereich und Bibliothek. Der Arbeitsbereich ist das Auftrags-Fenster des Kits (`buildPromptPanel`); dieses Modul zeichnet nur das Eigene:
// Station 3 Bereich, Vault-Filter, Zielfeld und „Regel selbst schreiben“, den Editor-Platz mit den Regel-Feldern, die Regel-Auskunft als Vorschau und darunter Problem, Treffer (Prüfliste),
// Vault-Rumpf und Diagnose. Sitzung, Lauf und Schreibwege liegen in `./desk`.
import { ItemView, Scope, type EventRef, type WorkspaceLeaf } from "obsidian";
import { buildPromptPanel, type PromptPanel, type PromptPanelSlots } from "../../../kit-obsidian/prompt-panel";
import { buildHubInto, type HubController, type HubPanel } from "../../../kit-obsidian/hub";
import { openRunList } from "../../../kit-obsidian/snapshot-browser";
import { type ModelBarThinkingResult } from "../../../kit-obsidian/model-bar";
import { t } from "../../../kit/i18n";
import type { PresetDef } from "../core/settings";
import type { RuleDraft, Version } from "../core/types";
import { countSelected } from "../core/vault/selection";
import type { RuleSession, TransmuteDesk } from "./desk";
import { runOptions } from "./snapshot-io";
import { renderScopeBlock, renderVaultBody, updateScopeStatus } from "./vault-render";
import { renderDiagnosis, renderHits, renderLibrary, renderProblem, renderRule, renderRuleInfo, renderScopeSwitch, type HitFocus } from "./view-render";

export const VIEW_TYPE_TRANSMUTE = "transmute-panel";

/** Die zwei Tabs des Hubs: der Arbeitsbereich und die Bibliothek der gespeicherten Regeln. */
type TabId = "work" | "library";

/** Woran Getipptes hängt: eine Runde mit anderem Muster, anderer Ersetzung oder anderen Flags bekommt es nicht. */
const ruleKey = (rule: RuleDraft): string => JSON.stringify([rule.regex, rule.replacement, rule.flags]);

/** Tipppause, nach der die Regel neu gerechnet wird: ohne sie liefe jeder halbfertige Zwischenstand, von denen manche teuer sind. */
const EDIT_DELAY_MS = 300;

export type TransmuteViewDeps = {
  desk: TransmuteDesk;
  showTargetField(): boolean;
  getPresets(): PresetDef[];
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
  /** Getipptes, das noch nicht in der Regel steht, samt der Regel, an der es begann: übersteht ein Neuzeichnen des Editors innerhalb der Tipppause. */
  private unflushed: { base: string; patch: Partial<RuleDraft> } | null = null;
  /** Der gezeichnete Vault-Rumpf samt dem Stand, aus dem er stammt, und den Sperren seiner Knöpfe. */
  private vaultDrawn: { key: readonly unknown[]; el: HTMLElement; locks: [HTMLButtonElement, boolean][]; apply: HTMLButtonElement | null } | null = null;
  private readonly cheatsheet = { open: false };
  private hitFocus: HitFocus = null;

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
    this.vaultDrawn = null;
    this.scopeBlock = null;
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
        this.frameInstance = buildPromptPanel<Version, RuleSession>(el, this.desk.panelHost, this.desk.panelDeps(), this.slots());
      }),
      // Presets werden in den Einstellungen verwaltet: beim Öffnen des Tabs frisch lesen.
      panel("library", () => t("view.tabLibrary"), "library", (el) => { this.libraryEl = el; }, () => { this.drawLibrary(); }),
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
      const next = this.desk.edited(s, patch);
      if (next !== s) ctx.setSession(next);
    };
    // window, nicht activeWindow: die prefer-window-timers-Regel des Stores zielt auf DOM-Timer, dieser hat keinen DOM-Bezug.
    const wait = (): void => {
      this.clearEditTimer();
      this.editTimer = window.setTimeout(flush, EDIT_DELAY_MS);
    };
    if (carried !== null && carried.base === base) {
      this.unflushed = carried;
      wait();
    }
    const shown = this.unflushed === null ? round : { ...round, rule: { ...round.rule, ...this.unflushed.patch } };
    renderRule(host, shown, this.cheatsheet, {
      onPatch: (patch, now) => {
        this.unflushed = { base: this.unflushed?.base ?? base, patch: { ...this.unflushed?.patch, ...patch } };
        if (now) flush();
        else wait();
      },
      onFlush: flush,
    });
  }

  private clearEditTimer(): void {
    if (this.editTimer !== null) {
      window.clearTimeout(this.editTimer);
      this.editTimer = null;
    }
  }

  private renderChanges(host: HTMLElement, round: Version | null, busy: boolean): void {
    this.vaultBody = null;
    if (round === null) return;
    const desk = this.desk;
    renderProblem(host, round, () => desk.acceptRisk());
    if (desk.session().scope === "vault") {
      const kept = this.vaultDrawn;
      if (kept !== null && this.sameVault(kept.key)) {
        host.appendChild(kept.el);
        this.vaultBody = kept.el;
      } else {
        this.vaultBody = host.createDiv({ cls: "transmute-vault-body" });
      }
      this.drawVaultBody(busy);
    } else {
      const focus = this.hitFocus;
      this.hitFocus = null;
      renderHits(host, round, {
        onToggle: (index) => { this.hitFocus = { id: String(index), cls: round.selected[index] ? "okit-review-reject" : "okit-review-accept" }; desk.toggle(index); },
        onSetAll: (value) => { desk.setAll(value); },
      }, focus);
    }
    renderDiagnosis(host, round, { onDiagnose: () => desk.diagnose(), onApplyFix: () => desk.applyFix() });
  }

  /** Woraus der Vault-Rumpf besteht. `expanded` wird an Ort und Stelle geändert, darum als Text. */
  private vaultKey(): readonly unknown[] {
    const v = this.desk.vault;
    return [v.run, v.files, v.totalHits, v.outcome, [...v.expanded].join("\n")];
  }

  private sameVault(key: readonly unknown[]): boolean {
    return this.vaultKey().every((part, i) => Object.is(part, key[i]));
  }

  /** Der Rumpf des Vault-Laufs: Fortschritt, Trefferliste, Knopf zum Schreiben und Ergebnis. Neu gezeichnet wird er allein (Fortschritt, Häkchen), nie die Regel. Der Rahmen zeichnet „Änderungen“ nach
   *  einem Lauf mehrmals; bei unverändertem Stand bleibt der Rumpf stehen (gemessen 2026-12-05: dreimaliger Neubau nach jeder Vorschau, bei 6000 Dateien Sekunden). Nur die Sperren der Knöpfe werden
   *  zurückgesetzt, denn der Rahmen sperrt im Lauf zu und gibt nie frei. */
  private drawVaultBody(busy: boolean = this.desk.panelHost.busy()): void {
    const host = this.vaultBody;
    if (host === null) return;
    const kept = this.vaultDrawn;
    if (kept !== null && kept.el === host && this.sameVault(kept.key)) {
      for (const [button, disabled] of kept.locks) button.disabled = disabled;
      if (kept.apply !== null) kept.apply.disabled = busy;
      return;
    }
    const desk = this.desk;
    host.empty();
    renderVaultBody(host, desk.vault, {
      onToggleFile: (path) => desk.toggleVaultFile(path),
      onToggleHit: (path, index) => desk.toggleVaultHit(path, index),
      onExpand: (path) => desk.expand(path),
      onSetAll: (value) => desk.setAllVault(value),
      onUndo: () => { void desk.undoVault(); },
    });
    const locks = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).map((b): [HTMLButtonElement, boolean] => [b, b.disabled === true]);
    let apply: HTMLButtonElement | null = null;
    if (desk.vault.run.status !== "running" && countSelected(desk.vault.files).files > 0) {
      apply = host.createEl("button", { text: t("view.apply"), cls: "mod-cta transmute-vault-apply", attr: { type: "button" } });
      apply.disabled = busy;
      apply.addEventListener("click", () => desk.applyVault());
    }
    this.vaultDrawn = { key: this.vaultKey(), el: host, locks, apply };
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
        if (this.desk.loadPreset(preset)) this.hub?.setTab("work");
      },
    });
  }
}
