// vendored from obsidian-kit@0.130.0, src/apps/transmute/obsidian/app.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Transmute — der Ablauf (Welle 42, gehoben aus obsidian-transmute `src/main.ts`): Einstellungen, Verbindung, Sitzung, Panel, Befehle, Ribbon, Einstellungs-Tab, lab-Meldung und die lesenden Befehle am Obsidian-CLI.
// Kein Leaf-Detach beim Entladen (PROF-OBS-13): Obsidian räumt registrierte Views selbst ab.
import type { Plugin, WorkspaceLeaf } from "obsidian";
import { toCompleteResult, type CompleteResult } from "../core/llm/client";
import { TransmuteSession, type CompleteFeature } from "../core/session";
import { DEFAULT_SETTINGS, loadSettings, MAX_HITS, type TransmuteSettings } from "../core/settings";
import type { ChatMessage } from "../core/types";
import { getLang, t } from "../../../kit/i18n";
import { onLevelFor, thinkingFor, withThinkingLevel } from "../../../kit/sampling-profiles";
import { noEndpointText, resolveLlmConnectionStrings } from "../../../kit-obsidian/llm-connection-strings";
import { createLlmConnection, type LlmConnection, type LlmResult } from "../../../kit-obsidian/llm-connection";
import { redactExchange } from "../../../kit-obsidian/chat-client";
import { createShortcutsChatTransport, requestUrlTransport } from "../../../kit-obsidian/chat-transport";
import { createShortcutsBridge, type ShortcutsBridge } from "../../../kit-obsidian/shortcuts-bridge";
import { logToLab } from "../../../kit-obsidian/lab-client";
import { cliState, transmuteCliActions } from "./cli";
import { TransmuteSettingTab, type TransmuteSettingsHost } from "./settings-tab";
import { TransmuteView, VIEW_TYPE_TRANSMUTE } from "./view";
import { openSidebarView } from "../../../kit-obsidian/sidebar-view";
import { registerCliActions } from "../../../kit-obsidian/cli-actions";
import { addRunListCommand, addSnapshotBrowserCommand } from "../../../kit-obsidian/snapshot-browser";
import { runOptions } from "./snapshot-io";

/** Das Plugin-Objekt, wie es nach `mountTransmute` aussieht (die Naht für Treiber und Einstellungs-Tab). */
export type TransmuteHost = Plugin & TransmuteSettingsHost;

export class TransmuteApp {
  settings: TransmuteSettings = DEFAULT_SETTINGS;
  /** Die ganze LLM-Anbindung: Endpunkt-Quelle, Modellliste, Anfrage-Parameter, Client, Settings-Abschnitte. */
  llm!: LlmConnection;
  /** Bruecke zu Apples on-device-Modell (Kurzbefehl) — im Konsumenten gebaut, der Manager-Vertrag exponiert keine. */
  private shortcutsBridge!: ShortcutsBridge;
  private labMismatchWarned = false;
  sessionInstance!: TransmuteSession;

  constructor(private readonly plugin: Plugin) {}

  get app() { return this.plugin.app; }
  get manifest() { return this.plugin.manifest; }

  /** Jedem offenen Panel melden, dass ein Lauf zurückgeholt ist. */
  private runRestored(runId?: string): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_TRANSMUTE)) if (leaf.view instanceof TransmuteView) leaf.view.runRestored(runId);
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
      // Ohne Stream, wie bisher: `requestUrl` (Hauptprozess, kein Origin, keine CORS-Weigerung) statt
      // des XHR-Streams; der Kurzbefehl (Apple Intelligence) liefert ohnehin eine volle Completion.
      stream: false,
      // Die Antwort wird als JSON aus `content` geparst: ein geschwaerzter, mehrzeiliger Platzhalter
      // (PEM) muss JSON-escaped zurueckkommen, sonst waere das JSON nach der Restaurierung ungueltig.
      restoreContent: "json",
      transports: {
        http: requestUrlTransport,
        fallback: "none",
        shortcuts: (shortcut) => createShortcutsChatTransport({ bridge: this.shortcutsBridge, shortcut }),
        // Opt-in auf Claude: ein Manager-Endpunkt mit provider „anthropic“ wird dem Plugin angeboten, die Anfrage geht an die
        // Messages-API von Anthropic (über `http` oben, ohne Strom). Ohne diese Zeile sieht das Plugin keinen.
        anthropic: true,
      },
      // „Am Limit ohne Text“ ist hier eine eigene Fehlerart (error.truncatedEmpty), kein Ergebnis.
      truncated: "error",
      lang: () => getLang(),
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

    this.sessionInstance = new TransmuteSession(
      {
        complete: async (messages, feature, turnId) => {
          const started = Date.now();
          // Eine Regel soll bei gleicher Eingabe gleich ausfallen: Temperatur 0 je Aufruf, das Profil gaebe 0.1.
          // Auf Claude entfaellt das: die API lehnt `temperature` ab (Modelle ab 4.7), der Kit sendet den Wert dort nicht und
          // meldet ihn in „Letzte Anfrage“ als `override-dropped`. Dort gilt die Absicht „gleiche Eingabe, gleiche Regel“ nicht.
          const r = await this.llm.complete({ messages }, { overrides: { temperature: 0 } });
          const res = this.toResult(r);
          this.reportToLab({
            feature,
            result: res,
            source: r.source,
            messages,
            latencyMs: Date.now() - started,
            turnId,
            contextPaths: this.currentNotePath(),
          });
          return res;
        },
        now: () => performance.now(),
        newTurnId: () => window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
      () => ({ sampleChars: this.settings.sampleChars, budgetMs: this.settings.budgetMs, maxHits: MAX_HITS }),
    );

    this.plugin.registerView(
      VIEW_TYPE_TRANSMUTE,
      (leaf: WorkspaceLeaf) =>
        new TransmuteView(leaf, {
          session: () => this.sessionInstance,
          defaultScope: () => this.settings.defaultScope,
          showTargetField: () => this.settings.showTargetField,
          // Die Verbindung gehoert der Modellzeile (Kit): Liste, Wahl (mit Manager `choice.model`, ohne Manager das Modell der aktiven Zeile;
          // „Server waehlt“ ist `setModel("")`) und die Familie fuer den Denk-Knopf.
          llm: this.llm,
          // Der Denk-Knopf bedient die Denkstufe des Modus „structured“ (Settings → Request): aus = „off“, an = die zuletzt gewaehlte Stufe.
          thinking: {
            current: () => thinkingFor(this.settings.request, "structured"),
            onLevel: () => onLevelFor(this.settings.request, "structured"),
            setLevel: async (level) => {
              this.settings.request = withThinkingLevel(this.settings.request, "structured", level);
              await this.saveSettings();
            },
          },
          runOptions: () => ({
            sampleChars: this.settings.sampleChars,
            budgetMs: this.settings.budgetMs,
            maxHits: MAX_HITS,
          }),
          confirmThreshold: () => this.settings.confirmThreshold,
          getPresets: () => this.settings.presets,
        }),
    );

    this.plugin.addRibbonIcon("replace", t("main.ribbon"), () => {
      void this.activatePanel();
    });

    // Ohne Default-Hotkey, ID ohne Plugin-Praefix, sentence-case (PROF-OBS-14).
    this.plugin.addCommand({
      id: "open-panel",
      name: t("main.openPanel"),
      callback: () => {
        void this.activatePanel();
      },
    });
    this.plugin.addCommand({
      id: "reset-panel",
      name: t("main.resetPanel"),
      checkCallback: (checking) => {
        const view = this.app.workspace.getLeavesOfType(VIEW_TYPE_TRANSMUTE)[0]?.view;
        if (!(view instanceof TransmuteView)) return false;
        if (!checking) void view.resetWithConfirm();
        return true;
      },
    });

    // „Stände dieser Datei“ (Stände vor dem Anwenden in einer Notiz und die Läufe, die die Datei berührt haben) und die Liste aller Läufe, Altbestand eingeschlossen.
    const snapshots = { ...runOptions(), onRestored: (id?: string) => this.runRestored(id) };
    addSnapshotBrowserCommand(this.plugin, snapshots);
    addRunListCommand(this.plugin, snapshots);

    this.plugin.addSettingTab(new TransmuteSettingTab(this.app, this.plugin, this));

    // Die Befehle am Obsidian-CLI (`transmute:status` und die Aktionen aus `obsidian/cli.ts`), alle nur lesend: angewendet wird im Panel,
    // wo jeder Treffer geprueft wird. Auf einer App ohne diese API geschieht nichts.
    registerCliActions(this.plugin, transmuteCliActions(() => this.settings), { state: () => cliState(this.settings) });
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

  async saveSettings(): Promise<void> {
    await this.plugin.saveData(this.settings);
  }

  private async activatePanel(): Promise<void> {
    await openSidebarView(this.app.workspace, VIEW_TYPE_TRANSMUTE);
  }
}
