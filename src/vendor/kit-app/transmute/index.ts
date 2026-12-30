// vendored from obsidian-kit@0.173.0, src/apps/transmute/index.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Transmute als App im Kit (Welle 42): der Einstieg `mountTransmute(plugin)`. Das Plugin trägt nur noch Manifest, `main.ts` (`extends Plugin`, ruft `mountTransmute`), `styles.css` (erzeugt aus `TRANSMUTE_CSS` in `./styles`) und Doku;
 *  alles andere liegt hier und wird per `tools/kit-sync` nach `src/vendor/kit-app/transmute/` vendort. Kein Export über das Haupt-Barrel (eine App gehört einem Plugin).
 *
 *  `mountTransmute` registriert Texte und Sprache, lädt die Einstellungen, baut Verbindung, Halter des Fensters, Panel, Befehle, Ribbon, Einstellungs-Tab und die lesenden Befehle am Obsidian-CLI auf. Die Naht für Treiber bleibt, wie sie am Plugin war:
 *  `plugin.settings`, `plugin.llm`, `plugin.desk` (Halter des Fensters; vor der Etappe 5 `plugin.sessionInstance`), `plugin.saveSettings()`. */
import type { Plugin } from "obsidian";
import { initPluginLanguage } from "../../kit-obsidian/plugin-language";
import { TRANSMUTE_STRINGS, START_OVER } from "./strings";
import { TransmuteApp } from "./obsidian/app";
import { watchExternalSettings } from "../../kit-obsidian/external-settings";

// `TRANSMUTE_CSS` wird bewusst NICHT hier re-exportiert: ein Zusammensetzen aus Aufrufen schüttelt esbuild nicht weg, das CSS stünde doppelt (main.js und styles.css). Es kommt aus `./styles` (Build-Skript, Tests).
export { TRANSMUTE_STRINGS, TRANSMUTE_STRINGS_EN, TRANSMUTE_STRINGS_DE } from "./strings";
export { TransmuteApp, type TransmuteHost } from "./obsidian/app";

/** Aufrufort: `onload`. Rückgabe ist der Ablauf (Zustand) für den Verdrahtungstest. */
export async function mountTransmute(plugin: Plugin): Promise<TransmuteApp> {
  // Die Sprache vor jedem sichtbaren Text: Obsidian liest Befehlsnamen nur beim Registrieren.
  initPluginLanguage({ strings: TRANSMUTE_STRINGS });
  const app = new TransmuteApp(plugin);
  Object.defineProperties(plugin, {
    settings: { get: () => app.settings, set: (v: TransmuteApp["settings"]) => { app.settings = v; }, configurable: true },
    llm: { get: () => app.llm, set: (v: TransmuteApp["llm"]) => { app.llm = v; }, configurable: true },
    desk: { get: () => app.desk, configurable: true },
    setStatusBar: { value: (on: boolean) => app.setStatusBar(on), configurable: true },
    saveSettings: { value: () => app.saveSettings(), configurable: true },
  });
  // Vor dem ersten loadData: Sync vom anderen Gerät neu einlesen (Kit `external-settings`).
  const external = watchExternalSettings(plugin, () => app.settings, (data) => { app.reloadSettings(data); }, { startOver: START_OVER });
  await external.start(() => app.load());
  return app;
}
