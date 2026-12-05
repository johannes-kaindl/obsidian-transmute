// vendored from obsidian-kit@0.132.0, src/apps/transmute/obsidian/settings-tab.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { App, PluginSettingTab, Setting, type Plugin, type SettingDefinitionItem } from "obsidian";
import type { LlmConnection } from "../../../kit-obsidian/llm-connection";
import type { PresetDef, ScopeKind, TransmuteSettings } from "../core/settings";
import { t } from "../../../kit/i18n";
import { settingBodyHost } from "../../../kit-obsidian/setting-body-host";
import { getLang } from "../../../kit/i18n";
import { githubHelpUrls, helpSettingDefinition } from "../../../kit-obsidian/help-setting";
import { statusBarSettingDefinition } from "../../../kit-obsidian/status-bar-item";

/** Was der Tab von der App braucht (Welle 42: die Einstellungen liegen in `TransmuteApp`, nicht mehr in der Plugin-Klasse). */
export interface TransmuteSettingsHost {
  settings: TransmuteSettings;
  llm: LlmConnection;
  saveSettings(): Promise<void>;
  /** Der Schalter „Statusleiste“ wurde umgelegt (Eintrag anlegen oder abhängen). */
  setStatusBar?(on: boolean): void;
}

type ControlDef = {
  type: "text" | "textarea" | "toggle" | "dropdown" | "number";
  key: string;
  options?: Record<string, string>;
  placeholder?: string;
  min?: number;
};

type ItemDef = { name?: string; desc?: string; control?: ControlDef; render?: (setting: Setting) => void | (() => void) };
type GroupDef = { type?: string; heading?: string; items?: ItemDef[] };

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
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    // Hilfe-Zeile (UI-STANDARD §8): ERSTES Element, vor jeder Gruppe. Repo-Name, nicht Plugin-ID.
    const help = helpSettingDefinition({
      ...githubHelpUrls("obsidian-transmute"),
      texts: {
        name: t("help.name"),
        desc: t("help.desc"),
        openDocs: t("help.openDocs"),
        reportIssue: t("help.reportIssue"),
      },
    });
    const defs: (GroupDef | typeof help)[] = [
      help,
      {
        type: "group",
        heading: t("set.groupConnection"),
        items: [
          // Endpunkte, Modell, Anfrage-Abschnitt (Sampling, Denken): alles aus der Kit-Verbindung.
          // Eigener Host, weil die Verbindung ihren Container bei jedem Neuzeichnen leert.
          {
            render: (setting) => this.renderConnection(setting),
          },
        ],
      },
      {
        type: "group",
        heading: t("set.groupBehaviour"),
        items: [
          {
            name: t("set.scope"),
            desc: t("set.scopeDesc"),
            control: {
              type: "dropdown",
              key: "defaultScope",
              options: {
                file: t("view.scope.file"),
                selection: t("view.scope.selection"),
                vault: t("view.scope.vault"),
              },
            },
          },
          { name: t("set.sampleChars"), desc: t("set.sampleCharsDesc"), control: { type: "number", key: "sampleChars", min: 200 } },
          { name: t("set.budgetMs"), desc: t("set.budgetMsDesc"), control: { type: "number", key: "budgetMs", min: 200 } },
          { name: t("set.confirmThreshold"), desc: t("set.confirmThresholdDesc"), control: { type: "number", key: "confirmThreshold", min: 1 } },
          { name: t("set.showTargetField"), desc: t("set.showTargetFieldDesc"), control: { type: "toggle", key: "showTargetField" } },
          statusBarSettingDefinition({
            value: this.owner.settings.showStatusBar,
            strings: { lang: getLang() === "de" ? "de" : "en" },
            onChange: async (value) => {
              this.owner.settings.showStatusBar = value;
              this.owner.setStatusBar?.(value);
              await this.owner.saveSettings();
            },
          }) as ItemDef,
        ],
      },
      {
        type: "group",
        heading: t("set.groupPresets"),
        items: [
          {
            name: t("set.presets"),
            desc: t("set.presetsDesc"),
            render: (setting) => {
              this.renderPresets(setting);
            },
          },
        ],
      },
    ];
    return defs as unknown as SettingDefinitionItem[];
  }

  /**
   * Presets-Liste: Name + Muster + Flags + Ersetzung, eine Zeile je Preset.
   *
   * Commit bei Aenderung direkt ins Array (kein eigener Zwischenzustand) — ein
   * vollstaendiger Redraw passiert nur bei Hinzufuegen/Loeschen, nicht bei jedem
   * Tastendruck (sonst verliert das Feld unter dem Cursor Fokus und Undo-Stack).
   */
  private renderPresets(setting: Setting): void {
    const host = settingBodyHost(setting);
    const list = host.createDiv({ cls: "transmute-preset-list" });

    const renderRow = (preset: PresetDef): void => {
      const row = new Setting(list).setName(preset.name.length > 0 ? preset.name : t("set.presetUnnamed"));
      row.addText((c) =>
        c
          .setPlaceholder(t("set.presetName"))
          .setValue(preset.name)
          .onChange((value) => {
            preset.name = value;
            void this.owner.saveSettings();
          }),
      );
      row.addText((c) =>
        c
          .setPlaceholder(t("set.presetPattern"))
          .setValue(preset.regex)
          .onChange((value) => {
            preset.regex = value;
            void this.owner.saveSettings();
          }),
      );
      row.addText((c) =>
        c
          .setPlaceholder(t("set.presetFlags"))
          .setValue(preset.flags)
          .onChange((value) => {
            preset.flags = value;
            void this.owner.saveSettings();
          }),
      );
      row.addText((c) =>
        c
          .setPlaceholder(t("set.presetReplacement"))
          .setValue(preset.replacement)
          .onChange((value) => {
            preset.replacement = value;
            void this.owner.saveSettings();
          }),
      );
      row.addExtraButton((b) =>
        b
          .setIcon("trash-2")
          .setTooltip(t("set.presetDelete"))
          .onClick(() => {
            this.owner.settings.presets = this.owner.settings.presets.filter((p) => p.id !== preset.id);
            void this.owner.saveSettings().then(() => this.update());
          }),
      );
    };

    for (const preset of this.owner.settings.presets) renderRow(preset);

    new Setting(host).addButton((b) =>
      b
        .setButtonText(t("set.presetAdd"))
        .onClick(() => {
          this.owner.settings.presets = [
            ...this.owner.settings.presets,
            { id: `preset-${Date.now()}-${this.owner.settings.presets.length}`, name: "", regex: "", flags: "", replacement: "" },
          ];
          void this.owner.saveSettings().then(() => this.update());
        }),
    );
  }

  /** Gibt den Abbau zurueck: der Host ruft ihn bei update(), Tabwechsel und Schliessen. */
  private renderConnection(setting: Setting): () => void {
    const host = settingBodyHost(setting);
    // Zwei Geschwister: die Verbindung leert ihren Container bei jedem Neuzeichnen, der Hinweis darf das nicht verlieren.
    const connectionEl = host.createDiv({ cls: "transmute-connection" });
    const hintEl = host.createDiv({ cls: "transmute-connection-hint" });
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
