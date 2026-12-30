// vendored from obsidian-kit@0.173.0, src/apps/transmute/obsidian/app.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Transmute — der Ablauf (Welle 42, gehoben aus obsidian-transmute `src/main.ts`): Einstellungen, Verbindung, Halter des Auftrags-Fensters (`./desk`), Panel, Befehle, Ribbon, Einstellungs-Tab, lab-Meldung und die lesenden Befehle am Obsidian-CLI.
// Kein Leaf-Detach beim Entladen (PROF-OBS-13): Obsidian räumt registrierte Views selbst ab.
import { Notice, type Plugin, type WorkspaceLeaf } from "obsidian";
import { toCompleteResult, type CompleteResult } from "../core/llm/client";
import type { CompleteFeature } from "../core/steps";
import { RULE_RESPONSE_SCHEMA } from "../core/llm/prompt";
import { DEFAULT_SETTINGS, FUNCTION_DIAGNOSE, findSamePreset, loadSettings, type PresetDef, type TransmuteSettings } from "../core/settings";
import type { ChatMessage } from "../core/types";
import { getLang, t } from "../../../kit/i18n";
import { noEndpointText, resolveLlmConnectionStrings } from "../../../kit-obsidian/llm-connection-strings";
import { withFunctionModel, type FunctionModelConnection } from "../../../kit-obsidian/function-model-connection";
import { createLlmConnection, type LlmConnection, type LlmResult } from "../../../kit-obsidian/llm-connection";
import { redactExchange } from "../../../kit-obsidian/chat-client";
import { createShortcutsChatTransport } from "../../../kit-obsidian/chat-transport";
import { createShortcutsBridge, type ShortcutsBridge } from "../../../kit-obsidian/shortcuts-bridge";
import { logToLab } from "../../../kit-obsidian/lab-client";
import type { EndpointSourceResult } from "../../../kit/endpoint-source";
import { cliState, transmuteCliActions } from "./cli";
import { TransmuteSettingTab, type TransmuteSettingsHost } from "./settings-tab";
import { TransmuteView, VIEW_TYPE_TRANSMUTE } from "./view";
import { TransmuteDesk, type DeskCompletion, type DeskIo } from "./desk";
import { registerThinkingCommand } from "../../../kit-obsidian/model-bar";
import { addOpenSidebarCommand, openSidebarView } from "../../../kit-obsidian/sidebar-view";
import { registerCliActions } from "../../../kit-obsidian/cli-actions";
import { registerCriticReview } from "../../../kit-obsidian/critic-review-view";
import { addRunListCommand, addSnapshotBrowserCommand } from "../../../kit-obsidian/snapshot-browser";
import { runOptions } from "./snapshot-io";
import { promptText } from "../../../kit-obsidian/prompt-text";

/** Das Plugin-Objekt, wie es nach `mountTransmute` aussieht (die Naht für Treiber und Einstellungs-Tab). */
export type TransmuteHost = Plugin & TransmuteSettingsHost;

export class TransmuteApp {
  settings: TransmuteSettings = DEFAULT_SETTINGS;
  /** Die ganze LLM-Anbindung: Endpunkt-Quelle, Modellliste, Anfrage-Parameter, Client, Settings-Abschnitte. */
  llm!: LlmConnection;
  /** Dieselbe Verbindung mit dem eigenen Modell der Diagnose. */
  private diagnosis!: FunctionModelConnection;
  /** Bruecke zu Apples on-device-Modell (Kurzbefehl) — im Konsumenten gebaut, der Manager-Vertrag exponiert keine. */
  private shortcutsBridge!: ShortcutsBridge;
  private labMismatchWarned = false;
  private settingTab: TransmuteSettingTab | null = null;
  /** Halter des Fensters: Sitzung, Lauf und Schreibwege (überleben das Schließen der Ansicht). */
  desk!: TransmuteDesk;

  /** Letzte gemeldete Auflösung der Verbindung, `null` vor der ersten; die Einstellungsseite liest daraus, ob Endpunkt oder Modell fehlt. */
  resolution: EndpointSourceResult | null = null;

  constructor(private readonly plugin: Plugin) {}

  get app() { return this.plugin.app; }
  get manifest() { return this.plugin.manifest; }

  /** data.json kam von außen (Sync): derselbe Prüfweg wie beim Start, ohne zu speichern. */
  reloadSettings(data: Record<string, unknown>): void {
    this.settings = loadSettings(data);
    this.llm.invalidate();
    this.setStatusBar(this.settings.showStatusBar);
    this.settingTab?.update();
  }

  async load(): Promise<void> {
    const stored: unknown = await this.plugin.loadData();
    this.settings = loadSettings(stored);
    // Das globale Modell ist in die Zeilen gewandert (loadSettings): einmal speichern, damit der Altschluessel
    // aus der data.json verschwindet.
    if (typeof stored === "object" && stored !== null && "model" in stored) await this.saveSettings();

    this.shortcutsBridge = createShortcutsBridge(this.plugin, { protocolAction: "transmute-shortcut" });
    this.llm = createLlmConnection({
      app: this.app,
      pluginId: this.manifest.id,
      caller: "transmute",
      capability: "chat",
      // Die Antwort ist ein JSON-Vertrag (Regel, Ersetzung, Erklaerung): Modus „structured“.
      mode: "structured",
      restoreContent: "json",
      transports: {
        // Antwort als Strom (Standard des Kits, XHR; scheitert er am Netz oder an CORS, einmal ohne Strom über `requestUrl`, Hauptprozess, ohne Origin). Der Kurzbefehl (Apple Intelligence) liefert
        // ohnehin eine volle Completion.
        shortcuts: (shortcut) => createShortcutsChatTransport({ bridge: this.shortcutsBridge, shortcut }),
        // Opt-in auf Claude: ein Manager-Endpunkt mit provider „anthropic“ wird dem Plugin angeboten, die Anfrage geht an die
        // Messages-API von Anthropic. Ohne diese Zeile sieht das Plugin keinen.
        anthropic: true,
      },
      // „Am Limit ohne Text“ ist hier eine eigene Fehlerart (error.truncatedEmpty), kein Ergebnis.
      truncated: "error",
      lang: () => getLang(),
      // Die Einstellungsseite liest die letzte Auflösung: fehlt Endpunkt oder Modell (Spec E4).
      onResolved: (r) => { this.resolution = r; },
      getSettings: () => ({
        endpoints: this.settings.endpoints,
        choice: this.settings.choice,
        request: this.settings.request,
      }),
      // Erst in die Settings schreiben, dann speichern: die Endpunkt-Liste liest ihre Zeilen danach zurueck.
      persist: (patch) => {
        Object.assign(this.settings, patch);
        return this.saveSettings();
      },
    });
    this.diagnosis = withFunctionModel(this.llm, FUNCTION_DIAGNOSE, () => this.settings.functions);

    this.desk = new TransmuteDesk({
      plugin: this.plugin,
      llm: this.llm,
      settings: () => this.settings,
      saveSettings: () => this.saveSettings(),
      complete: (messages, feature, turnId, io) => this.complete(messages, feature, turnId, io),
      now: () => performance.now(),
      newTurnId: () => window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      open: () => { void this.activatePanel(); },
      addPreset: (rule) => this.addPreset(rule),
    });
    this.plugin.register(() => { this.desk.destroy(); });

    this.plugin.registerView(
      VIEW_TYPE_TRANSMUTE,
      (leaf: WorkspaceLeaf) =>
        new TransmuteView(leaf, {
          desk: this.desk,
          showTargetField: () => this.settings.showTargetField,
          getPresets: () => this.settings.presets,
          addPreset: (rule) => this.addPreset(rule),
        }),
    );

    this.plugin.addRibbonIcon("replace", t("main.ribbon"), () => {
      void this.activatePanel();
    });

    // Ohne Default-Hotkey, ID ohne Plugin-Praefix, sentence-case (PROF-OBS-14).
    addOpenSidebarCommand(this.plugin, { id: "open-panel", lang: getLang(), open: () => { void this.activatePanel(); } });
    this.plugin.addCommand({
      id: "reset-panel",
      name: t("main.resetPanel"),
      checkCallback: (checking) => {
        if (this.openView() === null) return false;
        if (!checking) void this.desk.resetWithConfirm();
        return true;
      },
    });
    this.plugin.addCommand({
      id: "open-history",
      name: t("main.openHistory"),
      checkCallback: (checking) => {
        const panel = this.openView()?.panel ?? null;
        if (panel === null || this.settings.historyKeep === 0) return false;
        if (!checking) panel.openHistory();
        return true;
      },
    });
    registerThinkingCommand(this.plugin, () => this.openView()?.thinkingTarget() ?? null, { strings: { lang: getLang() === "de" ? "de" : "en" } });

    // „Stände dieser Datei“ (Stände vor dem Anwenden in einer Notiz und die Läufe, die die Datei berührt haben) und die Liste aller Läufe, Altbestand eingeschlossen.
    const snapshots = { ...runOptions(), onRestored: (id?: string) => this.desk.runRestored(id) };
    addSnapshotBrowserCommand(this.plugin, snapshots);
    addRunListCommand(this.plugin, snapshots);

    // „In der Notiz prüfen“: die Karten in der Seitenleiste, der Befehl dazu und die Marken im Editor. Entschieden wird dort, auch wenn die Stellung inzwischen zurückgestellt ist.
    registerCriticReview(this.plugin, { strings: () => ({ lang: getLang() === "de" ? "de" : "en" }) });

    this.settingTab = new TransmuteSettingTab(this.app, this.plugin, this);
    this.plugin.addSettingTab(this.settingTab);

    // Die Befehle am Obsidian-CLI (`transmute:status` und die Aktionen aus `obsidian/cli.ts`), alle nur lesend: angewendet wird im Panel,
    // wo jeder Treffer geprueft wird. Auf einer App ohne diese API geschieht nichts.
    registerCliActions(this.plugin, transmuteCliActions(() => this.settings), { state: () => cliState(this.settings) });
  }

  private openView(): TransmuteView | null {
    const view = this.app.workspace.getLeavesOfType(VIEW_TYPE_TRANSMUTE)[0]?.view;
    return view instanceof TransmuteView ? view : null;
  }

  setStatusBar(on: boolean): void {
    this.desk.panelHost.setStatusBarVisible(on);
  }

  /** Ein Aufruf eines Laufs: strömt in den Antwortbereich des Rahmens. */
  private async complete(messages: ChatMessage[], feature: CompleteFeature, turnId: string, io: DeskIo): Promise<DeskCompletion> {
    const started = Date.now();
    // Eine Regel soll bei gleicher Eingabe gleich ausfallen: Temperatur 0 je Aufruf, das Profil gaebe 0.1.
    // Auf Claude entfaellt das: die API lehnt `temperature` ab (Modelle ab 4.7), der Kit sendet den Wert dort nicht und
    // meldet ihn in „Letzte Anfrage“ als `override-dropped`. Dort gilt die Absicht „gleiche Eingabe, gleiche Regel“ nicht.
    // Every model answer here is newly generated text (rule, explanation, diagnosis, suggested fix); the note is only changed by the rule
    // engine. So stray non-breaking hyphens and narrow spaces are cleaned, although `restoreContent: "json"` turns that off by default.
    // A pattern that targets such a character has to write it as a regex escape. A replacement has no such escape (`unescapeTemplate` knows only
    // `\n`, `\t`, `\\`), so a model cannot make a rule that inserts one; a rule edited by hand still can.
    const r = await (feature === FUNCTION_DIAGNOSE ? this.diagnosis : this.llm).complete({ messages }, {
      overrides: { temperature: 0 }, normalizeChars: true,
      ...(feature === "rule:apply" ? { responseSchema: RULE_RESPONSE_SCHEMA } : {}), signal: io.signal, onToken: io.onToken, onReasoning: io.onReasoning, onContentReset: io.onContentReset,
    });
    const result = this.toResult(r);
    // Ein abgebrochener Aufruf ist keine Antwort: nichts ans Lab.
    if (!(!r.ok && r.kind === "aborted")) {
      this.reportToLab({ feature, result, source: r.source, ...(r.params ? { params: r.params } : {}), messages, latencyMs: Date.now() - started, turnId, contextPaths: this.currentNotePath() });
    }
    const noEndpoint = !r.ok && r.kind === "no-endpoint" && r.source.transport !== "shortcuts" && !result.ok ? result.error : undefined;
    return noEndpoint === undefined ? { result } : { result, noEndpoint };
  }

  /** `LlmResult` der Verbindung → `CompleteResult`. Ohne Endpunkt: mit Manager nennt die Meldung den Grund, den der
   *  Manager meldet (Kit-Text je Code: kein Endpunkt, Wahl weg, abgeschaltet, Schluessel fehlt, nicht erreichbar), ohne
   *  ihn die lokale Liste. */
  private toResult(r: LlmResult): CompleteResult {
    const shortcuts = r.source.transport === "shortcuts";
    if (!r.ok && r.kind === "no-endpoint" && !shortcuts) {
      // Quelle Manager: der Text zum Grund; lokale Liste: der Kit-Text (Kit 0.61.0 `noEndpointText`).
      return { ok: false, error: noEndpointText(resolveLlmConnectionStrings({ lang: getLang() }), r.source, r.detail) };
    }
    return toCompleteResult(r, shortcuts);
  }

  /** Die zurzeit bearbeitete Notiz, falls eine offen ist — fail-open: bleibt leer, greift
   *  der Ordner-Filter im Lab einfach nicht (llm-lab plugin_api.ts, contextPaths-Kommentar,
   *  Muster koda-agent). */
  private currentNotePath(): string[] {
    const path = this.app.workspace.getActiveFile()?.path;
    return path !== undefined ? [path] : [];
  }

  /** Meldet einen LLM-Aufruf ans llm-lab, falls installiert. Fire-and-forget und darf
   *  einen Lauf nie mitreissen — Muster koda-agent 004e329/vault-rag `reportToLab`. */
  private reportToLab(input: {
    feature: CompleteFeature;
    result: CompleteResult;
    source: LlmResult["source"];
    messages: ChatMessage[];
    params?: Record<string, unknown>;
    latencyMs: number;
    turnId: string;
    contextPaths: string[];
  }): void {
    const apiKey = input.source.config?.apiKey;
    // Das Lab bekommt den GESENDETEN Text (Platzhalter), nicht die Originale — das Log soll dem Draht entsprechen.
    const sent = redactExchange({
      messages: input.messages,
      answer: input.result.ok ? input.result.content : "",
      reasoning: input.result.ok ? input.result.reasoning : null,
    });
    const promptTemplate = sent.messages.find((m) => m.role === "system")?.content ?? "";
    const lab = logToLab(this.app, {
      plugin: "transmute",
      feature: input.feature,
      model: input.source.sentModel || input.source.model,
      endpointUrl: input.source.config?.url ?? "",
      messages: sent.messages,
      content: sent.answer,
      ...(input.params ? { params: input.params } : {}),
      ...(sent.reasoning !== null ? { reasoning: sent.reasoning } : {}),
      ...(input.result.ok && input.result.truncated ? { finishReason: "length" } : {}),
      latencyMs: input.latencyMs,
      ...(input.result.ok ? {} : { error: input.result.error }),
      ...(apiKey ? { secrets: [apiKey] } : {}),
      ...(input.contextPaths.length > 0 ? { contextPaths: input.contextPaths } : {}),
      ...(promptTemplate !== "" ? { promptTemplate } : {}),
      turnId: input.turnId,
    });
    // Ein Lab, das da ist, aber nicht antwortet wie erwartet (andere apiVersion), sah bisher aus
    // wie „kein Lab“ — einmal je Sitzung melden.
    if (!lab.ok && lab.reason === "version-mismatch" && !this.labMismatchWarned) {
      this.labMismatchWarned = true;
      console.warn(`Transmute: ${lab.detail} — Aufzeichnung im Lab ist aus`);
    }
  }

  /** „In Bibliothek speichern“ im Arbeitsbereich: die Gegenrichtung zum Ausführen eines Eintrags. Eine Regel, die schon dasteht, wird mit ihrem Namen genannt statt verdoppelt. */
  private async addPreset(rule: Omit<PresetDef, "id" | "name">): Promise<void> {
    if (rule.regex === "") {
      new Notice(t("view.presetNoPattern"));
      return;
    }
    const known = findSamePreset(this.settings.presets, rule);
    if (known !== undefined) {
      new Notice(t("view.presetExists", known.name));
      return;
    }
    const name = await promptText(this.app, { title: t("view.presetTitle"), placeholder: t("set.presetName"), okLabel: t("view.presetOk"), cancelLabel: t("view.presetCancel") });
    if (name === null) return;
    const { regex, flags, replacement, fromModel } = rule;
    this.settings.presets = [...this.settings.presets, { id: `preset-${Date.now()}-${this.settings.presets.length}`, name, regex, flags, replacement, ...(fromModel === true ? { fromModel } : {}) }];
    await this.saveSettings();
    new Notice(t("view.presetSaved", name));
  }

  async saveSettings(): Promise<void> {
    await this.plugin.saveData(this.settings);
  }

  private async activatePanel(): Promise<void> {
    await openSidebarView(this.app.workspace, VIEW_TYPE_TRANSMUTE);
  }
}
