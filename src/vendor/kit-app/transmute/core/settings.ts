// vendored from obsidian-kit@0.173.0, src/apps/transmute/core/settings.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { mergeSettings } from "../../../kit/settings";
import { oneOf, validateSettings } from "../../../kit/settings_schema";
import { fillMissingRowModels, migrateEndpointList, type EndpointConfig } from "../../../kit/endpoint_config";
import type { EndpointChoice } from "../../../kit/endpoint-source";
import { sanitizeFunctionChoices, type FunctionChoices } from "../../../kit/llm-settings";
import { onLevelFor, sanitizeRequestSettings, type RequestSettings } from "../../../kit/sampling-profiles";
import { migrateLegacyRemoveNewlines, removeNewlinesPreset } from "./presets/remove-newlines";

export type ScopeKind = "file" | "selection" | "vault";

/** Eine gespeicherte, per Klick abfeuerbare Regel — ohne erneuten Modell-Umweg. */
export type PresetDef = {
  id: string;
  name: string;
  regex: string;
  flags: string;
  replacement: string;
  /** Die Ersetzung stammt vom Modell: Was sie neu in eine Notiz schreibt, bleibt Text. Wer sie in den Einstellungen ändert, macht sie zur eigenen (`keepOrigin`). */
  fromModel?: true;
};

/** Die geänderte Bibliothek: Eine Ersetzung, die jetzt anders lautet als vorher, hat die Person geschrieben. */
export function keepOrigin(before: readonly PresetDef[], after: readonly PresetDef[]): PresetDef[] {
  const was = new Map(before.map((p) => [p.id, p.replacement]));
  return after.map((p) => { if (p.fromModel !== true || was.get(p.id) === p.replacement) return p; const { fromModel: _fromModel, ...own } = p; return own; });
}

export type TransmuteSettings = {
  /** Geordnete Fallback-Kette; der erste erreichbare gewinnt. Jede Zeile trägt ihren
   *  eigenen API-Schlüssel, damit lokale und gehostete Anbieter in EINER Liste stehen können. */
  endpoints: EndpointConfig[];
  /** Wahl gegenueber dem LLM Endpoint Manager (Endpunkt + Modell); leer = automatisch. Gilt nur,
   *  solange der Manager installiert ist — sonst zaehlt das Modell der Zeile. */
  choice: EndpointChoice;
  /** Eigene Modelle je Funktion ({@link FUNCTION_DIAGNOSE}); fehlt das Feld, gilt ueberall das Modell der Regel. */
  functions?: FunctionChoices;
  /** Anfrage-Parameter und Denkstufe je Modus (Kit-Abschnitt „Request“). Transmute fragt im Modus
   *  `structured`: die Antwort ist ein JSON-Vertrag. */
  request: RequestSettings;
  sampleChars: number;
  budgetMs: number;
  defaultScope: ScopeKind;
  /** Zweites, optionales Feld fuer das Ziel-Muster einblenden (Default aus:
   *  viele Anweisungen haben gar kein Ziel-Muster). */
  showTargetField: boolean;
  /** Ab wie vielen betroffenen Dateien vor dem Schreiben nachgefragt wird. */
  confirmThreshold: number;
  /** „Änderungen prüfen“ vor dem Schreiben in eine Notiz: im Dialog oder als CriticMarkup in der Notiz (Vorgabe im Dialog: ohne bewusste Wahl landen keine Marken in Notizen). */
  changeReview: "before-write" | "in-note";
  /** In den Einstellungen angelegt, in der Sidebar per Klick abfeuerbar. */
  presets: PresetDef[];
  /** Eigener Systemprompt der Regel-Erzeugung; leer = der mitgelieferte (`SYSTEM_PROMPT_TEMPLATE`). `{{language}}` wird beim Senden eingesetzt. */
  systemPrompt: string;
  /** Eigener Systemprompt der Diagnose; leer = der mitgelieferte (`DIAGNOSE_PROMPT_TEMPLATE`, `{{language}}` und `{{mode}}`). */
  diagnosePrompt: string;
  /** Eintrag in der Statusleiste, solange ein Lauf ohne Fenster läuft oder sein Ergebnis wartet (UI-STANDARD §8, Vorgabe an). */
  showStatusBar: boolean;
  /** Auftrags-Verlauf: Ordner im Vault (leer = `HISTORY_FOLDER`) und Zahl der Einträge; 0 = aus (Vorgabe). */
  historyFolder: string;
  historyKeep: number;
};

/** Schon in der Bibliothek? Gleich sind Muster, Flags und Ersetzung; der Name zählt nicht. Die Reihenfolge der Flags und das ohnehin erzwungene `g` sind kein Unterschied. */
export function findSamePreset(presets: PresetDef[], rule: Pick<PresetDef, "regex" | "flags" | "replacement">): PresetDef | undefined {
  const key = (r: Pick<PresetDef, "regex" | "flags" | "replacement">): string =>
    JSON.stringify([r.regex, [...new Set(r.flags)].filter((f) => f !== "g").sort().join(""), r.replacement]);
  const wanted = key(rule);
  return presets.find((p) => key(p) === wanted);
}

/**
 * Obergrenze fuer die Treffer eines Laufs.
 *
 * Bewusst eine Konstante und keine Einstellung: die Grenze schuetzt die Anzeige vor
 * Mustern wie a*, die an jeder Position den Leerstring treffen — das ist kein Geschmack,
 * sondern eine Belastungsgrenze. Wer sie erreicht, hat ein zu allgemeines Muster, nicht
 * eine zu kleine Zahl.
 */
export const MAX_HITS = 500;

export const HISTORY_FOLDER = "Transmute/History";

/** Kennung der Diagnose in `functions` („Modell je Funktion“), dieselbe wie in LLM Lab. */
export const FUNCTION_DIAGNOSE = "rule:diagnose";

export const DEFAULT_SETTINGS: TransmuteSettings = {
  endpoints: [{ url: "http://127.0.0.1:1234" }],
  choice: {},
  request: { overrides: {}, thinking: {}, lastOnLevel: {}, levelPickerInChat: false },
  sampleChars: 2000,
  budgetMs: 2000,
  defaultScope: "file",
  showTargetField: false,
  confirmThreshold: 50,
  changeReview: "before-write",
  presets: [],
  systemPrompt: "",
  diagnosePrompt: "",
  showStatusBar: true,
  historyFolder: "",
  historyKeep: 50,
};

export function loadSettings(raw: unknown): TransmuteSettings {
  // Die abgeloesten Schluessel (timeoutMs, suppressReasoning, snapshotKeep: das Kit rotiert Snapshots jetzt nach Tag/Woche/Monat) ueberleben mergeSettings als
  // Fremdfelder — hier raus, migrateRequest liest sie aus `raw`.
  // Dazu das globale Modell (Welle 17): es geht einmal in die Zeilen ohne Modell und faellt aus dem Ergebnis,
  // sonst liefe die Migration bei jedem Start erneut und fuellte eine absichtlich geleerte Zeile wieder.
  const { timeoutMs: _timeoutMs, suppressReasoning: _suppressReasoning, snapshotKeep: _snapshotKeep, model: legacyModel, functions: rawFunctions, ...merged } =
    mergeSettings(DEFAULT_SETTINGS, raw) as TransmuteSettings & { timeoutMs?: unknown; suppressReasoning?: unknown; snapshotKeep?: unknown; model?: unknown };
  // mergeSettings ist ein shallow, typ-blinder Merge: `endpoints` kann aus einer data.json
  // von vor 0.5.0 noch string[] sein. migrateEndpointList ist die einzige Stelle, die das
  // geradezieht — danach ist der Typ im ganzen Repo verlässlich.
  const rawList = merged.endpoints as unknown as (string | EndpointConfig)[] | undefined;
  // Geseedet wird nur, wenn `raw` den Schluessel `presets` GAR NICHT traegt (Erstinstallation
  // oder Upgrade von vor 0.6.0) — ein leeres Array ist eine bewusste Nutzerentscheidung
  // (alle Presets geloescht) und wird nicht resurrektiert. Ein Wertevergleich koennte beide
  // Faelle nicht unterscheiden, der Schluessel-Check kann es.
  const hadPresetsKey = typeof raw === "object" && raw !== null && "presets" in raw;
  // Ein gespeichertes Preset mit dem alten Standardmuster (Rückwärtsprüfung, iOS vor 16.4 kompiliert es nicht) wird auf das neue gezogen; abgewandelte bleiben.
  const presets = hadPresetsKey ? migrateLegacyRemoveNewlines(merged.presets) : [removeNewlinesPreset()];
  const functions = sanitizeFunctionChoices(rawFunctions);
  const rawChoice = (merged as { choice?: unknown }).choice as EndpointChoice | null | undefined;
  const choice: EndpointChoice = rawChoice && typeof rawChoice === "object"
    ? {
        ...(rawChoice.endpointId ? { endpointId: String(rawChoice.endpointId) } : {}),
        ...(rawChoice.model ? { model: String(rawChoice.model) } : {}),
      }
    : {};
  // Letzter Schritt: jedes bekannte Feld wird gegen die Form der Vorgabe geprüft (code-kit `validateSettings`). Die Listen und Objekte sind oben migriert
  // und gehen durch. Unbekannte Schlüssel bleiben (`...merged`): eine data.json aus einer neueren Version wird nicht beschnitten.
  const result: TransmuteSettings = { ...merged, endpoints: fillMissingRowModels(migrateEndpointList(undefined, rawList), legacyModel), presets, choice, request: migrateRequest(raw) };
  return { ...merged, ...(functions ? { functions } : {}), ...validateSettings(DEFAULT_SETTINGS, result, {
    endpoints: (v) => v as EndpointConfig[],
    choice: (v) => v as EndpointChoice,
    request: (v) => v as RequestSettings,
    presets: (v) => v as PresetDef[],
    defaultScope: oneOf<ScopeKind>(["file", "selection", "vault"]),
    changeReview: oneOf<TransmuteSettings["changeReview"]>(["before-write", "in-note"]),
    // Wie `clampPromptHistoryKeep` des Kits (dort mit `obsidian` verbunden, `core/` bleibt frei davon): 0 bis 500, ein kaputter Wert ist aus.
    historyKeep: (raw) => (typeof raw === "number" && Number.isFinite(raw) ? Math.min(500, Math.max(0, Math.floor(raw))) : 0),
  }) };
}

/** `request` aus der data.json — und die beiden Einstellungen, die der Verbindungs-Tausch (Welle 15) abloest:
 *  `timeoutMs` faellt weg (die Fristen kommen aus der Verbindung), `suppressReasoning: false`
 *  wird zur Denkstufe des Modus `structured` (der Default des Modus ist „off“, `true` war also
 *  schon die Voreinstellung). Nur wenn der Nutzer `request.thinking.structured` nicht selbst gesetzt hat. */
function migrateRequest(raw: unknown): RequestSettings {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const { settings } = sanitizeRequestSettings(obj.request);
  if (obj.suppressReasoning === false && settings.thinking.structured === undefined) {
    settings.thinking.structured = onLevelFor(settings, "structured");
  }
  return settings;
}
