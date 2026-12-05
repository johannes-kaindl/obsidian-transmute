import { describe, expect, it } from "vitest";
import type { App } from "obsidian";
import { TFile } from "./__mocks__/obsidian";
import { startVaultRun, undoVaultRun } from "../src/obsidian/snapshot-io";
import type { RuleDraft } from "../src/core/types";

const RULE: RuleDraft = { regex: "alt", flags: "g", replacement: "neu", explanation: "" };
const ROOT = ".obsidian/plugins/transmute/snapshots";

/** Vault-Dateien liegen in `notes` (Vault-API), alles unter `configDir` in `disk` (Adapter). */
function fakeApp(notes: Record<string, string> = {}, opts: { strictMkdir?: boolean } = {}) {
  const disk: Record<string, string> = {};
  const dirs = new Set<string>();
  const parent = (p: string): string => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
  const app = {
    vault: {
      configDir: ".obsidian",
      adapter: {
        exists: (p: string) => Promise.resolve(p in disk || dirs.has(p)),
        mkdir: (p: string) => {
          // Wie auf Mobilgeräten: mkdir verlangt den Elternordner.
          if (opts.strictMkdir === true && parent(p) !== "" && !dirs.has(parent(p))) return Promise.reject(new Error(`ENOENT ${p}`));
          dirs.add(p);
          return Promise.resolve();
        },
        write: (p: string, data: string) => { disk[p] = data; return Promise.resolve(); },
        read: (p: string) => (p in disk ? Promise.resolve(disk[p]) : Promise.reject(new Error(`weg: ${p}`))),
        remove: (p: string) => { delete disk[p]; return Promise.resolve(); },
        list: (p: string) => Promise.resolve({
          folders: [...dirs].filter((d) => d.startsWith(`${p}/`) && !d.slice(p.length + 1).includes("/")),
          files: Object.keys(disk).filter((k) => k.startsWith(`${p}/`) && !k.slice(p.length + 1).includes("/")),
        }),
        rmdir: (p: string) => {
          for (const d of [...dirs]) if (d === p || d.startsWith(`${p}/`)) dirs.delete(d);
          for (const k of Object.keys(disk)) if (k.startsWith(`${p}/`)) delete disk[k];
          return Promise.resolve();
        },
      },
      getFileByPath: (p: string) => (p in notes ? new TFile(p, "md") : null),
      read: (f: { path: string }) => Promise.resolve(notes[f.path]),
      modify: (f: { path: string }, text: string) => { notes[f.path] = text; return Promise.resolve(); },
      create: (p: string, text: string) => { notes[p] = text; return Promise.resolve(new TFile(p, "md")); },
    },
    fileManager: {
      trashFile: (f: { path: string }) => { delete notes[f.path]; return Promise.resolve(); },
    },
  } as unknown as App;
  return { app, disk, dirs, notes };
}

/** Ein Lauf wie in `writeVault`: sichern, schreiben (und melden), abschließen. */
async function lauf(app: App, notes: Record<string, string>, paths: string[], schreibe: string[] = paths) {
  const run = await startVaultRun(app, RULE, paths);
  for (const p of schreibe) {
    notes[p] = notes[p].replaceAll("alt", "neu");
    run.wrote(p, notes[p]);
  }
  return run;
}

describe("startVaultRun", () => {
  it("sichert den Vorabstand unter snapshots/by-run und schreibt das Manifest vor der ersten Änderung", async () => {
    const { app, disk, notes } = fakeApp({ "sub/a.md": "alt und alt" });
    const run = await startVaultRun(app, RULE, ["sub/a.md"]);
    expect(run.id).toMatch(/^snapshots\/by-run\/\d{4}-\d\d-\d\dT[\d-]+Z$/);
    expect(disk[`.obsidian/plugins/transmute/${run.id}/files/sub/a.md`]).toBe("alt und alt");
    const manifest = JSON.parse(disk[`.obsidian/plugins/transmute/${run.id}/manifest.json`]);
    expect(manifest.meta).toEqual({ rule: RULE });
    expect(manifest.entries).toEqual([{ path: "sub/a.md", existed: true, saved: "files/sub/a.md", afterHash: null }]);
    expect(notes["sub/a.md"]).toBe("alt und alt");
  });

  it("legt die ganze Ordnerkette an, auch wenn der Adapter nicht rekursiv anlegt", async () => {
    const { app, dirs } = fakeApp({ "sub/a.md": "alt" }, { strictMkdir: true });
    const run = await startVaultRun(app, RULE, ["sub/a.md"]);
    expect(dirs.has(".obsidian")).toBe(true);
    expect(dirs.has(`.obsidian/plugins/transmute/${run.id}/files/sub`)).toBe(true);
  });

  it("bricht ab, wenn eine Datei fehlt (dann wird nichts geschrieben)", async () => {
    const { app } = fakeApp({ "a.md": "alt" });
    await expect(startVaultRun(app, RULE, ["a.md", "weg.md"])).rejects.toThrow(/weg\.md/);
  });
});

describe("undoVaultRun", () => {
  it("stellt her, was seit dem Lauf unverändert blieb", async () => {
    const { app, notes } = fakeApp({ "a.md": "alt", "b.md": "alt alt" });
    const run = await lauf(app, notes, ["a.md", "b.md"]);
    await run.finish();
    expect(await undoVaultRun(app, run.id)).toEqual({ restored: 2, notRestored: 0 });
    expect(notes).toEqual({ "a.md": "alt", "b.md": "alt alt" });
  });

  it("lässt eine nach dem Lauf bearbeitete Datei in Ruhe und zählt sie", async () => {
    const { app, notes } = fakeApp({ "a.md": "alt" });
    const run = await lauf(app, notes, ["a.md"]);
    await run.finish();
    notes["a.md"] = "neu, aber von Hand ergänzt";
    expect(await undoVaultRun(app, run.id)).toEqual({ restored: 0, notRestored: 1 });
    expect(notes["a.md"]).toBe("neu, aber von Hand ergänzt");
  });

  // Die Abweichung vom Kit-Standardweg (Kommentar an startVaultRun). Gegenprobe: liest `finish` die Platte
  // (`if (finishing) return base.read(path)`), werden beide Tests rot, weil das Rückholen die Hand-Änderung überschreibt.
  it("lässt eine WÄHREND des Laufs bearbeitete, schon geschriebene Datei in Ruhe", async () => {
    const { app, notes } = fakeApp({ "a.md": "alt" });
    const run = await lauf(app, notes, ["a.md"]);
    notes["a.md"] = "neu, und während des Laufs ergänzt";
    await run.finish();
    expect(await undoVaultRun(app, run.id)).toEqual({ restored: 0, notRestored: 1 });
    expect(notes["a.md"]).toBe("neu, und während des Laufs ergänzt");
  });

  it("lässt eine übersprungene (nicht geschriebene) Datei in Ruhe, die während des Laufs bearbeitet wurde", async () => {
    const { app, notes } = fakeApp({ "a.md": "alt", "b.md": "alt" });
    const run = await lauf(app, notes, ["a.md", "b.md"], ["a.md"]);
    notes["b.md"] = "von Hand";
    await run.finish();
    expect(await undoVaultRun(app, run.id)).toEqual({ restored: 1, notRestored: 1 });
    expect(notes).toEqual({ "a.md": "alt", "b.md": "von Hand" });
  });

  it("wirft und schreibt nichts, wenn der Vorabstand seit dem Lauf verändert wurde", async () => {
    const { app, notes, disk } = fakeApp({ "a.md": "alt" });
    const run = await lauf(app, notes, ["a.md"]);
    await run.finish();
    disk[`.obsidian/plugins/transmute/${run.id}/files/a.md`] = "untergeschoben";
    await expect(undoVaultRun(app, run.id)).rejects.toThrow(/nothing restored/);
    expect(notes).toEqual({ "a.md": "neu" });
  });

  it("zählt eine gelöschte Datei nicht als bearbeitet und legt sie nicht neu an", async () => {
    const { app, notes } = fakeApp({ "a.md": "alt" });
    const run = await lauf(app, notes, ["a.md"]);
    await run.finish();
    delete notes["a.md"];
    expect(await undoVaultRun(app, run.id)).toEqual({ restored: 0, notRestored: 0 });
    expect(notes).toEqual({});
  });
});

/** Die Schleife von `hashText` bis 0.20 (Länge in Hex, `-`, FNV-1a 32 bit): so stehen die Hashes in alten Manifesten. */
function alterHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${text.length.toString(16)}-${h.toString(16).padStart(8, "0")}`;
}

describe("Läufe vor 0.21 (altes Format unter snapshots/<Zeitstempel>)", () => {
  const legen = (disk: Record<string, string>, dirs: Set<string>, name: string, at: string, nachher: string) => {
    dirs.add(ROOT);
    dirs.add(`${ROOT}/${name}`);
    disk[`${ROOT}/${name}/files/a.md`] = "alt";
    disk[`${ROOT}/${name}/manifest.json`] = JSON.stringify({ at, rule: RULE, files: [{ path: "a.md", hits: 1, afterHash: alterHash(nachher) }] });
  };

  it("bleiben zurückholbar, der alte Hash gilt", async () => {
    const { app, disk, dirs, notes } = fakeApp({ "a.md": "neu" });
    legen(disk, dirs, "2026-08-14T17-02-11-000Z", "2026-08-14T17:02:11.000Z", "neu");
    expect(await undoVaultRun(app, "snapshots/2026-08-14T17-02-11-000Z")).toEqual({ restored: 1, notRestored: 0 });
    expect(notes["a.md"]).toBe("alt");
  });

  it("Gegenprobe: ein alter Lauf, dessen Datei seither bearbeitet wurde, bleibt liegen", async () => {
    const { app, disk, dirs, notes } = fakeApp({ "a.md": "neu und mehr" });
    legen(disk, dirs, "2026-08-14T17-02-11-000Z", "2026-08-14T17:02:11.000Z", "neu");
    expect(await undoVaultRun(app, "snapshots/2026-08-14T17-02-11-000Z")).toEqual({ restored: 0, notRestored: 1 });
    expect(notes["a.md"]).toBe("neu und mehr");
  });

  it("werden mit den neuen zusammen ausgedünnt; der neue Lauf und unlesbare Ordner bleiben", async () => {
    const { app, disk, dirs, notes } = fakeApp({ "a.md": "alt" });
    // Zwei Läufe desselben Tages weit vor „heute“: GFS behält je Zeitraum einen, der andere weicht.
    legen(disk, dirs, "2026-08-10T09-00-00", "2026-08-10T09:00:00.000Z", "neu");
    legen(disk, dirs, "2026-08-10T15-00-00", "2026-08-10T15:00:00.000Z", "neu");
    dirs.add(`${ROOT}/fremd`);
    const run = await lauf(app, notes, ["a.md"]);
    await run.finish();
    const uebrig = [`${ROOT}/2026-08-10T09-00-00`, `${ROOT}/2026-08-10T15-00-00`].filter((d) => dirs.has(d));
    expect(uebrig).toHaveLength(1);
    expect(dirs.has(`.obsidian/plugins/transmute/${run.id}`)).toBe(true);
    expect(dirs.has(`${ROOT}/fremd`)).toBe(true);
  });
});
