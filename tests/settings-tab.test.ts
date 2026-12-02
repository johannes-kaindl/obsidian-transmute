import { afterEach, describe, expect, it, vi } from "vitest";
import { Setting, makeFakeEl } from "./__mocks__/obsidian";
import { TransmuteSettingTab } from "../src/obsidian/settings-tab";
import { setLang } from "../src/vendor/kit/i18n";
import "../src/core/i18n/strings";

/** Floor 1.15.1: der Host zeichnet aus `getSettingDefinitions()` und ruft `display()` nie.
 *  Neuzeichnen ist `update()`, Aufräumen gibt die Hatch-Zeile zurück. */

type Component = { textValue?: string; iconName?: string; clickCB?: () => void };
type Hatch = (s: Setting) => void | (() => void);
type Def = { type?: string; heading?: string; items?: { render?: Hatch }[] };
type FakeEl = { children?: FakeEl[]; __setting?: { components: Component[] } };

function components(root: unknown): Component[] {
  const out: Component[] = [];
  const walk = (node: FakeEl): void => {
    if (node.__setting) out.push(...node.__setting.components);
    for (const child of node.children ?? []) walk(child);
  };
  walk(root as FakeEl);
  return out;
}

function makeTab() {
  const plugin = {
    settings: { presets: [{ id: "p1", name: "Eins", regex: "a", flags: "g", replacement: "b" }] },
    saveSettings: vi.fn(() => Promise.resolve()),
    llm: {
      renderSettings: vi.fn(),
      resolve: vi.fn(() => Promise.resolve({ transport: "http" })),
      hideSettings: vi.fn(),
    },
  };
  const tab = new TransmuteSettingTab({} as never, plugin as never);
  return { tab, plugin };
}

function hatch(tab: TransmuteSettingTab, group: number): Hatch {
  const groups = (tab.getSettingDefinitions() as unknown as Def[]).filter((d) => d.type === "group");
  const render = groups[group]?.items?.[0]?.render;
  if (!render) throw new Error(`keine Hatch-Zeile in Gruppe ${group}`);
  return render;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("Einstellungs-Tab ohne display()", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setLang("en");
  });

  it("bringt keine eigene display()-Methode mit", () => {
    expect(Object.prototype.hasOwnProperty.call(TransmuteSettingTab.prototype, "display")).toBe(false);
  });

  it("zeichnet nach „Preset hinzufügen“ über update() neu, nachdem gespeichert ist", async () => {
    const { tab, plugin } = makeTab();
    const update = vi.spyOn(tab, "update");
    const setting = new Setting(makeFakeEl());
    hatch(tab, 2)(setting);
    components(setting.settingEl).find((c) => c.textValue === "Add a preset…")?.clickCB?.();
    await flush();
    expect(plugin.settings.presets).toHaveLength(2);
    expect(plugin.saveSettings).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("zeichnet nach „Preset löschen“ über update() neu", async () => {
    const { tab, plugin } = makeTab();
    const update = vi.spyOn(tab, "update");
    const setting = new Setting(makeFakeEl());
    hatch(tab, 2)(setting);
    components(setting.settingEl).find((c) => c.iconName === "trash-2")?.clickCB?.();
    await flush();
    expect(plugin.settings.presets).toHaveLength(0);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("die Verbindungs-Zeile gibt ihren Abbau zurück: der Beobachter wird getrennt", () => {
    const disconnect = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal("MutationObserver", class {
      observe = observe;
      disconnect = disconnect;
    });
    const { tab } = makeTab();
    const off = hatch(tab, 0)(new Setting(makeFakeEl()));
    expect(observe).toHaveBeenCalledTimes(1);
    expect(typeof off).toBe("function");
    expect(disconnect).not.toHaveBeenCalled();
    (off as () => void)();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
