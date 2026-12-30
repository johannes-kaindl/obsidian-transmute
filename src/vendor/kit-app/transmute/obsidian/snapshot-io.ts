// vendored from obsidian-kit@0.172.0, src/apps/transmute/obsidian/snapshot-io.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { App } from "obsidian";
import type { RuleDraft } from "../core/types";
import { getLang, t } from "../../../kit/i18n";
import { startRunSnapshot, type RunInfo, type RunLegacy } from "../../../kit-obsidian/run-snapshot";
import { restoreRunInteractive, type RunRestoreInteractiveOptions, type RunRestoreOutcome } from "../../../kit-obsidian/run-restore-modal";
import { strictText } from "../../../kit-obsidian/file-snapshot";
import { sameNoteText } from "../../../kit/note-edit";
import type { RunListOptions } from "../../../kit-obsidian/snapshot-browser";
import { capText } from "../../../kit/text-clip";

/** Ordner unter `<configDir>/plugins/`, seit 0.5.0 gleich der manifest-id. */
export const PLUGIN_ID = "transmute";

/**
 * Läufe vor 0.21 liegen in eigenem Format direkt unter `snapshots/<Zeitstempel>/`. Der Kit-Baustein liest sie dort,
 * holt sie zurück und dünnt sie mit den neuen (`snapshots/by-run/`) nach derselben GFS-Vorgabe aus, die
 * `rotateSnapshots` hatte; deshalb kein eigenes `policy`.
 */
const LEGACY: RunLegacy = { format: "transmute", dir: "snapshots" };

/** Ein vault-weiter Lauf mit Schnappschuss (Kit `run-snapshot`). */
export interface VaultRun {
  /** Kennung für `restoreVaultRun`, zugleich der Ordner unter `<configDir>/plugins/transmute/`. */
  id: string;
  /** Meldet den Text, den der Lauf in `path` geschrieben hat (aus dem Schreibzug). */
  wrote(path: string, text: string): void;
  /** Traegt `text` noch den gesicherten Stand von `path`? Nur darueber darf geschrieben werden, sonst holte „Rückgängig“ einen aelteren zurueck. */
  unchanged(path: string, text: string): boolean;
  /** Phase 2: Hashes nachtragen, danach ausdünnen. */
  finish(): Promise<void>;
  /** Verwirft den Lauf: er hat nichts geschrieben und stünde sonst leer in der Läufe-Liste. */
  discard(): Promise<void>;
}

/**
 * Sichert die betroffenen Dateien und schreibt das Manifest, VOR der ersten Änderung.
 *
 * Wirft, wenn eine Datei nicht gesichert werden kann oder fehlt; dann wird nichts geschrieben.
 *
 * `finish` bekommt vom Kit, was der Lauf hinterlassen hat (`finish(left)`), statt die Platte zu lesen: ein vault-weiter
 * Lauf dauert über tausende Notizen Minuten; bearbeitet jemand währenddessen eine schon geschriebene Notiz (oder eine,
 * die der Drift-Schutz übersprungen hat), gälte seine Änderung sonst als Ergebnis des Laufs, und „Rückgängig“ schriebe
 * still darüber. Eine nicht gemeldete Datei gilt als unverändert (Vorabstand).
 */
export async function startVaultRun(app: App, rule: RuleDraft, paths: readonly string[]): Promise<VaultRun> {
  const run = await startRunSnapshot(app, { pluginId: PLUGIN_ID, legacy: LEGACY, origin: "transmute", meta: { rule } });
  try {
    await run.capture(paths);
    const missing = run.manifest().entries.find((e) => !e.existed);
    if (missing !== undefined) throw new Error(missing.path);
  } catch (err) {
    // Es wird nichts geschrieben: der Lauf stünde ohne Wirkung in der Liste, und das Zurückholen hielte eine später wiedergekommene Notiz für von ihm angelegt.
    await run.discard().catch(() => undefined);
    throw err;
  }
  const left = new Map<string, string>();
  return {
    id: run.id,
    // Ohne BOM: gegen diesen Stand vergleicht das Zurückholen, was `vault.read` liefert, und das zieht ihn ab.
    wrote: (path, text) => { left.set(path, text.replace(/^\uFEFF/, "")); },
    unchanged: (path, text) => { const secured = run.secured().get(path); return secured !== undefined && secured !== null && sameNoteText(secured, text); },
    finish: async () => { await run.finish(left); },
    discard: () => run.discard(),
  };
}

/**
 * Trennt vor dem Lauf die Dateien ab, deren Bytes kein UTF-8 sind: sie lassen sich weder sichern noch ohne Verlust
 * umschreiben (`vault.read` liefert Ersatzzeichen), der Lauf überspringt und nennt sie. Gelesen werden die Bytes.
 * Eine fehlende Datei bleibt in `text`: der Lauf sichert sie nicht, und das Schreiben überspringt und nennt sie.
 */
export async function splitByEncoding(app: App, paths: readonly string[]): Promise<{ text: string[]; notText: string[] }> {
  const adapter = app.vault.adapter;
  const out = { text: [] as string[], notText: [] as string[] };
  for (const path of paths) {
    const binary = (await adapter.exists(path)) && strictText(await adapter.readBinary(path)) === null;
    (binary ? out.notText : out.text).push(path);
  }
  return out;
}

/** Anzeigename eines Laufs: die Regel, mit der er lief. Das Manifest ist eine Eingabe; ohne brauchbare Regel steht der allgemeine Name da. */
export function runLabel(run: RunInfo): string {
  const rule: unknown = run.manifest.meta?.rule;
  const { regex, flags } = (typeof rule === "object" && rule !== null ? rule : {}) as { regex?: unknown; flags?: unknown };
  if (typeof regex !== "string" || regex === "") return t("runs.unnamed");
  const shown = capText(regex, 60);
  return `/${shown}/${typeof flags === "string" ? flags.slice(0, 8) : ""}`;
}

/** Was „Lauf zurückholen“ und „Stände dieser Datei“ für Transmute wissen müssen, Altbestand eingeschlossen. */
export function runOptions(): Omit<RunListOptions, "confirm" | "onRestored"> {
  return { pluginId: PLUGIN_ID, legacy: LEGACY, runLabel, strings: { lang: getLang() } };
}

/**
 * Holt einen Lauf über den Kit-Dialog zurück: je Datei eine Zeile, angehakt ist nur, was noch genau das enthält, was der Lauf hinterlassen hat; Anhaken heißt bewusst überschreiben.
 * Vorher entsteht ein Sicherungslauf. Wirft nie; Ergebnis und Fehler meldet das Kit als Notice.
 */
export function restoreVaultRun(app: App, id: string, o: { confirm?: RunRestoreInteractiveOptions["confirm"] } = {}): Promise<RunRestoreOutcome> {
  return restoreRunInteractive(app, { pluginId: PLUGIN_ID, legacy: LEGACY, id, strings: { lang: getLang() }, confirm: o.confirm });
}
