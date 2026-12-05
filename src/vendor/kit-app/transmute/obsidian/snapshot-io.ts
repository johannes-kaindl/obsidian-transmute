// vendored from obsidian-kit@0.127.0, src/apps/transmute/obsidian/snapshot-io.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { App } from "obsidian";
import type { RuleDraft } from "../core/types";
import {
  restoreRun, startRunSnapshot, vaultRunIo, type RunLegacy, type RunSnapshotIo,
} from "../../../kit-obsidian/run-snapshot";

/** Ordner unter `<configDir>/plugins/`, seit 0.5.0 gleich der manifest-id. */
const PLUGIN_ID = "transmute";

/**
 * Läufe vor 0.21 liegen in eigenem Format direkt unter `snapshots/<Zeitstempel>/`. Der Kit-Baustein liest sie dort,
 * holt sie zurück und dünnt sie mit den neuen (`snapshots/by-run/`) nach derselben GFS-Vorgabe aus, die
 * `rotateSnapshots` hatte; deshalb kein eigenes `policy`.
 */
const LEGACY: RunLegacy = { format: "transmute", dir: "snapshots" };

/** Ein vault-weiter Lauf mit Schnappschuss (Kit `run-snapshot`). */
export interface VaultRun {
  /** Kennung für `undoVaultRun`, zugleich der Ordner unter `<configDir>/plugins/transmute/`. */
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

/**
 * Holt einen Lauf zurück, nur Dateien, die noch genau das enthalten, was der Lauf hinterlassen hat (kein `force`).
 * `notRestored`: geändert, ohne Nachweis oder zwischen Plan und Schreiben angefasst; eine gelöschte Datei zählt nicht mit.
 */
export async function undoVaultRun(app: App, id: string): Promise<{ restored: number; notRestored: number }> {
  const got = await restoreRun(app, { pluginId: PLUGIN_ID, legacy: LEGACY, id });
  const refused = got.refused.filter((r) => r.decision === "changed" || r.decision === "unverified");
  return { restored: got.restored.length, notRestored: refused.length + got.failed.length };
}
