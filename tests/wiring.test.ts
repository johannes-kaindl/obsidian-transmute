// Verdrahtungstest: Transmute ist ein Plugin ohne eigenen Code. main.ts ruft die vendorte App; styles.css ist die Kopie der Kit-Konstante. Die Fachtests laufen im Kit (`tests/apps/transmute/`).
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Plugin, makeFakeApp, runCli } from "./vendor/kit/obsidian-mock";
import TransmutePlugin from "../src/main";
import { TRANSMUTE_CSS } from "../src/vendor/kit-app/transmute/styles";
import { validateCliEnvelope, validateCliStatus } from "../src/vendor/kit/cli-contract";

describe("main.ts", () => {
  it("mountet die App: Befehle, Panel, Einstellungs-Tab, die Naht fuer Treiber und die lesenden Befehle am Obsidian-CLI", async () => {
    vi.stubGlobal("activeDocument", { addEventListener: () => {}, removeEventListener: () => {}, activeElement: null });
    const app = makeFakeApp() as unknown as { vault: { configDir: string; adapter: unknown } };
    app.vault.configDir = ".obsidian";
    app.vault.adapter = { exists: () => Promise.resolve(false), list: () => Promise.resolve({ files: [], folders: [] }), read: () => Promise.resolve("") };
    const Ctor = TransmutePlugin as unknown as new (a: unknown, m: unknown) => TransmutePlugin;
    const plugin = new Ctor(app, { id: "transmute", name: "Transmute", version: "0", minAppVersion: "1.15.1" });
    const seam = plugin as unknown as { loadData: () => Promise<unknown>; saveData: () => Promise<void>; commands: { id: string }[]; views: Record<string, unknown>; settingTabs: unknown[]; settings: unknown; llm: unknown; desk: unknown; cliHandlers: Record<string, unknown> };
    seam.loadData = () => Promise.resolve({});
    seam.saveData = () => Promise.resolve();
    await plugin.onload();
    expect(seam.commands.map((c) => c.id)).toEqual(["open-panel", "reset-panel", "open-history", "toggle-thinking", "file-versions", "restore-run", "review-note-changes"]);
    expect(Object.keys(seam.views)).toEqual(["transmute-panel", "transmute-critic-review"]);
    expect(seam.settingTabs).toHaveLength(1);
    expect(seam.settings).toBeDefined();
    expect(seam.llm).toBeDefined();
    expect(seam.desk).toBeDefined();
    // Obsidian-CLI: Status und fünf lesende Aktionen sind angemeldet, der Status haelt den Vertrag, jede Aktion lehnt einen unbekannten Parameter ab.
    const actions = ["status", "presets", "candidates", "preview", "preview-vault", "preset-preview"];
    expect(Object.keys(seam.cliHandlers)).toEqual(actions.map((a) => `transmute:${a}`));
    expect(validateCliStatus(JSON.parse(await runCli(plugin, "transmute:status", { format: "json" })))).toEqual([]);
    for (const a of actions.filter((x) => x !== "preview" && x !== "preset-preview")) {
      const env = JSON.parse(await runCli(plugin, `transmute:${a}`, { format: "json", nonsense: "1" })) as { error?: { code: string } };
      expect(validateCliEnvelope(env)).toEqual([]);
      expect(env.error?.code).toBe("usage");
    }
    vi.unstubAllGlobals();
  });
  it("erbt von Plugin", () => {
    expect(TransmutePlugin.prototype).toBeInstanceOf(Plugin as unknown as new () => unknown);
  });
});

describe("styles.css", () => {
  it("traegt TRANSMUTE_CSS des Kits wortgleich (nach Neu-Vendoring: npm run styles)", () => {
    expect(readFileSync("styles.css", "utf8")).toContain(TRANSMUTE_CSS);
  });
});
