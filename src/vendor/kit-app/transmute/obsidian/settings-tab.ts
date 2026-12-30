// vendored from obsidian-kit@0.173.0, src/apps/transmute/obsidian/settings-tab.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { changeReviewSettingDefinition } from "../../../kit-obsidian/change-review";
import { App, PluginSettingTab, Setting, type Plugin, type SettingDefinitionItem } from "obsidian";
import type { LlmConnection } from "../../../kit-obsidian/llm-connection";
import { connectionGap } from "../../../kit-obsidian/connection-gap";
import type { EndpointSourceResult } from "../../../kit/endpoint-source";
import { functionChoiceStore, functionModelSettingDefinition } from "../../../kit-obsidian/function-models-setting";
import { DEFAULT_SETTINGS, FUNCTION_DIAGNOSE, keepOrigin, type PresetDef, type ScopeKind, type TransmuteSettings, HISTORY_FOLDER } from "../core/settings";
import { promptHistorySettingDefinitions } from "../../../kit-obsidian/prompt-history";
import { getLang, t } from "../../../kit/i18n";
import { settingBodyHost } from "../../../kit-obsidian/setting-body-host";
import { descRow, rawSettingItem } from "../../../kit-obsidian/setting-rows";
import { githubHelpUrls } from "../../../kit-obsidian/help-setting";
import { namedListSettingDefinition } from "../../../kit-obsidian/named-list-settings";
import { installSettingsOverviewRefresh, settingsOverviewDefinitions, type SettingsArea } from "../../../kit-obsidian/settings-overview";
import { refreshSettingsTab } from "../../../kit-obsidian/settings_walker";
import { systemPromptSettingDefinition } from "../../../kit-obsidian/system-prompt-setting";
import { DIAGNOSE_PROMPT_TEMPLATE, SYSTEM_PROMPT_TEMPLATE } from "../core/llm/prompt";
import { statusBarSettingDefinition } from "../../../kit-obsidian/status-bar-item";
import { replacementLabel } from "./view-render";

/** Was der Tab von der App braucht (Welle 42: die Einstellungen liegen in `TransmuteApp`, nicht mehr in der Plugin-Klasse). */
export interface TransmuteSettingsHost {
  settings: TransmuteSettings;
  llm: LlmConnection;
  /** Letzte Auflösung der Verbindung, `null` vor der ersten. */
  resolution: EndpointSourceResult | null;
  saveSettings(): Promise<void>;
  /** Der Schalter „Statusleiste“ wurde umgelegt (Eintrag anlegen oder abhängen). */
  setStatusBar?(on: boolean): void;
}

/**
 * Deklarativer Settings-Tab: der Host zeichnet aus getSettingDefinitions() (Floor 1.15.1),
 * neu gezeichnet wird mit update().
 *
 * Keine einklappbaren Sektionen (PROF-OBS-06 [MUST NOT]): sie schliessen die deklarative
 * API aus und kosten dauerhaft die Settings-Suche. Sektionen laufen ueber heading.
 */
export class TransmuteSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: Plugin,
    private readonly owner: TransmuteSettingsHost,
  ) {
    super(app, plugin);
    installSettingsOverviewRefresh(this, () => this.areas());
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return settingsOverviewDefinitions({
      help: {
        ...githubHelpUrls("obsidian-transmute"),
        texts: { name: t("help.name"), desc: t("help.desc"), openDocs: t("help.openDocs"), reportIssue: t("help.reportIssue") },
      },
      areas: this.areas(),
      lang: getLang() === "de" ? "de" : "en",
    });
  }

  /** Die Bereiche der Seite (Spec Einstellungs-Angleichung): zuerst die Fachbereiche, dann Darstellung, Verbindung, Erweitert.
   *  Dieselbe Funktion speist `getSettingDefinitions()` und die Auffrischung nach `setControlValue`. */
  private areas(): SettingsArea[] {
    const s = this.owner.settings;
    return [
      {
        kind: "fach",
        name: t("set.groupBehaviour"),
        desc: t("set.areaBehaviourDesc"),
        items: [
          {
            name: t("set.scope"),
            desc: t("set.scopeDesc"),
            control: {
              type: "dropdown",
              key: "defaultScope",
              options: { file: t("view.scope.file"), selection: t("view.scope.selection"), vault: t("view.scope.vault") },
            },
          },
          { name: t("set.confirmThreshold"), desc: t("set.confirmThresholdDesc"), control: { type: "number", key: "confirmThreshold", min: 1, defaultValue: DEFAULT_SETTINGS.confirmThreshold } },
          changeReviewSettingDefinition({
            value: () => this.owner.settings.changeReview,
            inNoteAvailable: true,
            strings: { lang: getLang() === "de" ? "de" : "en" },
            onChange: async (mode) => {
              this.owner.settings.changeReview = mode;
              await this.owner.saveSettings();
            },
          }),
          systemPromptSettingDefinition({
            value: this.owner.settings.systemPrompt,
            shipped: SYSTEM_PROMPT_TEMPLATE,
            placeholders: ["language"],
            strings: { lang: getLang() === "de" ? "de" : "en" },
            onChange: async (value) => {
              this.owner.settings.systemPrompt = value;
              await this.owner.saveSettings();
            },
          }),
          systemPromptSettingDefinition({
            value: this.owner.settings.diagnosePrompt,
            shipped: DIAGNOSE_PROMPT_TEMPLATE,
            placeholders: ["language", "mode"],
            strings: { lang: getLang() === "de" ? "de" : "en", name: t("set.diagnosePrompt") },
            onChange: async (value) => {
              this.owner.settings.diagnosePrompt = value;
              await this.owner.saveSettings();
            },
          }),
        ],
      },
      {
        kind: "fach",
        name: t("set.presets"),
        desc: t("set.areaPresetsDesc"),
        items: [
          descRow("", t("set.presetsDesc")),
          namedListSettingDefinition<PresetDef>({
            app: this.app,
            items: () => this.owner.settings.presets,
            onChange: async (list) => {
              this.owner.settings.presets = keepOrigin(this.owner.settings.presets, list);
              await this.owner.saveSettings();
            },
            update: () => refreshSettingsTab(this),
            name: (p) => p.name,
            summary: (p) => (p.regex.length > 0 ? `/${p.regex}/${p.flags} ${replacementLabel(p)}` : ""),
            idOf: (p) => p.id,
            createItem: () => ({ id: `preset-${Date.now()}-${s.presets.length}`, name: "", regex: "", flags: "", replacement: "" }),
            // Muster und Ersetzung unbeschnitten: Leerraum ist Teil einer Regel (Datenform unveraendert).
            fields: [
              { type: "text", key: "name", label: t("set.presetName"), required: true },
              { type: "text", key: "regex", label: t("set.presetPattern"), trim: false },
              { type: "text", key: "flags", label: t("set.presetFlags") },
              { type: "text", key: "replacement", label: t("set.presetReplacement"), trim: false, wide: true },
            ],
            lang: getLang() === "de" ? "de" : "en",
          }),
        ],
      },
      {
        kind: "fach",
        name: t("set.history"),
        desc: t("set.areaHistoryDesc"),
        items: promptHistorySettingDefinitions({
          app: this.app,
          lang: getLang() === "de" ? "de" : "en",
          folder: () => this.owner.settings.historyFolder,
          keep: () => this.owner.settings.historyKeep,
          defaultFolder: HISTORY_FOLDER,
          configDir: this.app.vault?.configDir,
          onChange: async (key, value) => {
            if (key === "folder") this.owner.settings.historyFolder = String(value);
            else this.owner.settings.historyKeep = Number(value);
            await this.owner.saveSettings();
          },
        }),
      },
      {
        kind: "appearance",
        items: [
          { name: t("set.showTargetField"), desc: t("set.showTargetFieldDesc"), control: { type: "toggle", key: "showTargetField" } },
          statusBarSettingDefinition({
            value: () => this.owner.settings.showStatusBar,
            strings: { lang: getLang() === "de" ? "de" : "en" },
            onChange: async (value) => {
              this.owner.settings.showStatusBar = value;
              this.owner.setStatusBar?.(value);
              await this.owner.saveSettings();
            },
          }),
        ],
      },
      {
        // Die Verbindung zeichnet sich selbst (Endpunkte, Modell, Anfrage); eigener Host, weil sie ihren Container bei jedem Neuzeichnen leert.
        kind: "connection",
        // Spec E4: Warnzeichen nur, wo Endpunkt oder Modell fehlt.
        status: () => (this.gap() === null ? null : "warning"),
        displayValue: () => {
          const gap = this.gap();
          return gap === null ? "" : t(gap === "endpoint" ? "set.noEndpointSet" : "set.noModelSet");
        },
        items: [
          rawSettingItem({ render: (setting: Setting) => this.renderConnection(setting) }),
          functionModelSettingDefinition({
            llm: () => this.owner.llm,
            id: FUNCTION_DIAGNOSE,
            choices: functionChoiceStore(() => this.owner.settings, () => this.owner.saveSettings()),
            name: t("set.diagnoseModel"),
            desc: t("set.diagnoseModelDesc"),
            emptyLabel: t("set.diagnoseModelEmpty"),
            lang: getLang(),
          }),
        ],
      },
      {
        kind: "advanced",
        items: [
          { name: t("set.sampleChars"), desc: t("set.sampleCharsDesc"), control: { type: "number", key: "sampleChars", min: 200, defaultValue: DEFAULT_SETTINGS.sampleChars } },
          { name: t("set.budgetMs"), desc: t("set.budgetMsDesc"), control: { type: "number", key: "budgetMs", min: 200, defaultValue: DEFAULT_SETTINGS.budgetMs } },
        ],
      },
    ];
  }

  private gap(): ReturnType<typeof connectionGap> {
    return connectionGap(this.app, this.owner.settings.endpoints, this.owner.resolution);
  }

  /** Gibt den Abbau zurueck: der Host ruft ihn bei update(), Tabwechsel und Schliessen. */
  private renderConnection(setting: Setting): () => void {
    const host = settingBodyHost(setting);
    // Zwei Geschwister: die Verbindung leert ihren Container bei jedem Neuzeichnen, der Hinweis darf das nicht verlieren.
    const connectionEl = host.createDiv({ cls: "transmute-connection" });
    const hintEl = host.createDiv({ cls: "transmute-connection-hint" });
    // Die offene Seite zieht Warnzeile und Kurzwert nach, sobald sich der Stand aendert.
    const drawn = this.gap();
    const unsubscribe = this.owner.llm.subscribe(() => { if (this.gap() !== drawn) refreshSettingsTab(this); });
    this.owner.llm.renderSettings(connectionEl, { lang: getLang() });
    // Der Kurzbefehl-Hinweis haengt an der aufgeloesten Quelle (asynchron, die Verbindung merkt sie sich) und folgt
    // einer Wahl im offenen Tab: die Verbindung zeichnet ihren Container nach jeder Wahl neu, daran haengt der Beobachter.
    let gone = false;
    const updateHint = (): void => {
      void this.owner.llm.resolve().then((src) => {
        if (gone || !hintEl.isConnected) return;
        hintEl.empty();
        if (src.transport === "shortcuts") new Setting(hintEl).setDesc(t("src.appleHint"));
      }).catch(() => undefined);
    };
    updateHint();
    const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => updateHint());
    observer?.observe(connectionEl, { childList: true });
    return () => {
      gone = true;
      unsubscribe();
      observer?.disconnect();
    };
  }

  /** Die Verbindung haelt Modell-Listen fuer den Tab — beim Schliessen verwerfen. */
  hide(): void {
    this.owner.llm.hideSettings();
  }

  getControlValue(key: string): string | number | boolean | undefined {
    const s = this.owner.settings;
    switch (key) {
      case "defaultScope":
        return s.defaultScope;
      case "sampleChars":
        return s.sampleChars;
      case "budgetMs":
        return s.budgetMs;
      case "confirmThreshold":
        return s.confirmThreshold;
      case "showTargetField":
        return s.showTargetField;
      default:
        return undefined;
    }
  }

  setControlValue(key: string, value: unknown): void {
    const s = this.owner.settings;
    const asInt = (fallback: number): number => {
      const parsed = Number.parseInt(String(value), 10);
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    switch (key) {
      case "defaultScope": {
        // Vollstaendig ueber die Union gehen: ein Vergleich auf eine einzelne Variante
        // laesst jede spaeter hinzugekommene still auf "file" zurueckfallen.
        const wanted = String(value);
        const known: ScopeKind[] = ["file", "selection", "vault"];
        s.defaultScope = known.find((k) => k === wanted) ?? "file";
        break;
      }
      case "sampleChars":
        s.sampleChars = Math.max(200, asInt(s.sampleChars));
        break;
      case "budgetMs":
        s.budgetMs = Math.max(200, asInt(s.budgetMs));
        break;
      case "confirmThreshold":
        s.confirmThreshold = Math.max(1, asInt(s.confirmThreshold));
        break;
      case "showTargetField":
        s.showTargetField = Boolean(value);
        break;
      default:
        return;
    }
    void this.owner.saveSettings();
  }
}
