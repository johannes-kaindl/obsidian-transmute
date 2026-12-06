// vendored from obsidian-kit@0.136.0, src/apps/transmute/obsidian/snapshot-io.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { App } from "obsidian";
import type { RuleDraft } from "../core/types";
import { getLang, t } from "../../../kit/i18n";
import { startRunSnapshot, vaultRunIo, type RunInfo, type RunLegacy, type RunSnapshotIo } from "../../../kit-obsidian/run-snapshot";
import { restoreRunInteractive, type RunRestoreInteractiveOptions, type RunRestoreOutcome } from "../../../kit-obsidian/run-restore-modal";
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
  /** Meldet den Text, den der Lauf in `path` geschrieben hat (aus dem `vault.process`-Callback). */
  wrote(path: string, text: string): void;
  /** Phase 2: Hashes nachtragen, danach ausdünnen. */
  finish(): Promise<void>;
}

/**
 * Sichert die betroffenen Dateien und schreibt das Manifest, VOR der ersten Änderung.
 *
 * Wirft, wenn eine Datei nicht gesichert werden kann oder fehlt; dann wird nichts geschrieben.
 *
 * Abweichung vom Kit-Standardweg, mit Grund: `finish()` des Kits hasht, was am ENDE des Laufs in der Datei steht. Ein
 * vault-weiter Lauf dauert über tausende Notizen Minuten; bearbeitet jemand währenddessen eine schon geschriebene Notiz
 * (oder eine, die der Drift-Schutz übersprungen hat), gälte seine Änderung als Ergebnis des Laufs, und „Rückgängig“
 * schriebe still darüber. Deshalb liest `finish` hier nicht die Platte, sondern was der Lauf hinterlassen hat: den
 * geschriebenen Text oder, bei einer übersprungenen Datei, den gesicherten Vorabstand (`done`, solange sie unverändert
 * ist, sonst `changed`). Der Preis: je betroffener Datei ein Text im Speicher, bis der Lauf durch ist.
 */
export async function startVaultRun(app: App, rule: RuleDraft, paths: readonly string[]): Promise<VaultRun> {
  const base = vaultRunIo(app);
  const left = new Map<string, string>();
  let finishing = false;
  const io: RunSnapshotIo = {
    ...base,
    async read(path) {
      if (finishing) return left.get(path) ?? base.read(path);
      const text = await base.read(path);
      if (text !== null) left.set(path, text);
      return text;
    },
  };
  const run = await startRunSnapshot(app, { pluginId: PLUGIN_ID, legacy: LEGACY, io, origin: "transmute", meta: { rule } });
  await run.capture(paths);
  const missing = run.manifest().entries.find((e) => !e.existed);
  if (missing !== undefined) throw new Error(missing.path);
  return {
    id: run.id,
    wrote: (path, text) => { left.set(path, text); },
    finish: async () => {
      finishing = true;
      await run.finish();
    },
  };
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
