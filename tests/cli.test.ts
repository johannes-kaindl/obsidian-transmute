// The plugin's commands at the Obsidian CLI, wired through the real `onload` against the kit mock (`runCli` stands in for the CLI).
// The vault is invented. What only the real CLI can show is not claimed here.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Plugin, TFile, TFolder, makeFakeApp, runCli } from "./vendor/kit/obsidian-mock";
import TransmutePlugin from "../src/main";
import { cliState, transmuteCliActions } from "../src/obsidian/cli";
import { loadSettings } from "../src/core/settings";
import { registerCliActions } from "../src/vendor/kit-obsidian/cli-actions";
import { validateCliEnvelope, validateCliStatus } from "../src/vendor/kit/cli-contract";

const COMMANDS = ["transmute:status", "transmute:presets", "transmute:candidates", "transmute:preview", "transmute:preset-preview"];
const MANIFEST = { id: "transmute", name: "Transmute", version: "9.9.9" };

type Note = { body: string; frontmatter?: Record<string, unknown>; tags?: string[] };

const NOTES: Record<string, Note> = {
  "Top.md": { body: "alt top" },
  "shelf/Garden.md": { body: "alt rose\nnothing here\nalt tulip, alt lily", frontmatter: { status: "open", tags: ["plant"] } },
  "shelf/parts/Seeds.md": { body: "seeds 2026-01-02", frontmatter: { status: "done" }, tags: ["#plant/seed"] },
  "twin/a/Twin.md": { body: "a" },
};

const RULES = [
  { id: "rule-old", name: "Old to new", regex: "alt (\\w+)", flags: "", replacement: "neu $1" },
  { id: "rule-risky", name: "Risky", regex: "(a+)+b", flags: "", replacement: "x" },
  { id: "rule-empty", name: "", regex: "", flags: "", replacement: "" },
];

function vault(notes: Record<string, Note> = NOTES) {
  const app = makeFakeApp();
  const entries = new Map<string, TFile | TFolder>();
  const root = new TFolder("/");
  const folderAt = (path: string): TFolder => {
    if (path === "") return root;
    const known = entries.get(path);
    if (known instanceof TFolder) return known;
    const folder = new TFolder(path);
    entries.set(path, folder);
    folderAt(path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "").children.push(folder);
    return folder;
  };
  for (const path of [...Object.keys(notes), "shelf/pic.png"]) {
    const file = new TFile(path);
    folderAt(path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "").children.push(file);
    entries.set(path, file);
  }
  const files = (): TFile[] => [...entries.values()].filter((e): e is TFile => e instanceof TFile);
  app.vault.getRoot = () => root;
  app.vault.getAbstractFileByPath = (path: string) => entries.get(path) ?? null;
  app.vault.getFiles = files;
  app.vault.getMarkdownFiles = () => files().filter((f) => f.extension === "md");
  app.vault.cachedRead = (file: TFile) => Promise.resolve(notes[file.path].body);
  app.vault.configDir = ".obsidian";
  const written = [vi.fn(), vi.fn(), vi.fn()];
  [app.vault.process, app.vault.modify, app.vault.create] = written;
  app.vault.adapter.write = written[0];
  app.metadataCache.getFileCache = (file: TFile) => ({
    frontmatter: notes[file.path]?.frontmatter,
    tags: notes[file.path]?.tags?.map((tag) => ({ tag })),
  });
  app.metadataCache.getFirstLinkpathDest = (name: string) => files().find((f) => f.basename === name) ?? null;
  return { app, written };
}

async function loaded(data: Record<string, unknown> = { presets: RULES }, notes: Record<string, Note> = NOTES) {
  const { app, written } = vault(notes);
  const plugin = new TransmutePlugin(app as never, MANIFEST as never);
  const saved = vi.fn(() => Promise.resolve());
  Object.assign(plugin, { loadData: () => Promise.resolve(data), saveData: saved });
  await plugin.onload();
  const call = async (action: string, params: Record<string, string> = {}): Promise<Record<string, any>> => {
    const answer = JSON.parse(await runCli(plugin as never, `transmute:${action}`, { format: "json", ...params })) as Record<string, any>;
    expect(validateCliEnvelope(answer)).toEqual([]);
    return answer;
  };
  const text = (action: string, params: Record<string, string> = {}): Promise<string> => runCli(plugin as never, `transmute:${action}`, params);
  return { plugin, app, written, saved, call, text };
}

/** A clock that jumps by `step` ms with every reading, so that a time budget can be torn without a slow pattern. */
function jumpingClock(step: number): void {
  let t = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (t += step));
}

afterEach(() => vi.restoreAllMocks());

describe("registration", () => {
  it("binds five commands and no defect", () => {
    const plugin = new Plugin(makeFakeApp(), MANIFEST as never);
    const registered = registerCliActions(plugin as never, transmuteCliActions(() => loadSettings({})), { state: () => cliState(loadSettings({})) });
    expect(registered.defects).toEqual([]);
    expect(registered.commands).toEqual(COMMANDS);
  });

  it("offers no action that writes", () => {
    expect(transmuteCliActions(() => loadSettings({})).filter((a) => a.writes)).toEqual([]);
  });

  it("answers every command inside the contract, wired through onload", async () => {
    const { call } = await loaded();
    const status = await call("status");
    expect(status.ok).toBe(true);
    expect(validateCliStatus(status as never)).toEqual([]);
    expect(status.data.actions.map((a: { name: string }) => a.name)).toEqual(COMMANDS);
    expect(status.data.actions.every((a: { writes: boolean }) => !a.writes)).toBe(true);
  });

  it("refuses an unknown parameter and vault= behind the command, on every command", async () => {
    const { call } = await loaded();
    for (const command of COMMANDS) {
      const action = command.slice("transmute:".length);
      const wrong: Record<string, string>[] = [{ colour: "red" }, { vault: "x" }];
      for (const params of wrong) {
        const answer = await call(action, params);
        expect(answer.error.code, `${command} ${Object.keys(params)[0]}`).toBe("usage");
      }
    }
  });

  it("knows no switch that would write", async () => {
    const { call, written } = await loaded();
    for (const sw of ["dry-run", "overwrite", "delete", "apply"]) {
      expect((await call("preview", { path: "shelf/Garden.md", regex: "alt", [sw]: "true" })).error.code, sw).toBe("usage");
    }
    for (const w of written) expect(w).not.toHaveBeenCalled();
  });
});

describe("status", () => {
  it("shows settings and counts, no endpoint, key or saved pattern", async () => {
    const { call } = await loaded({ presets: RULES, endpoints: [{ url: "http://127.0.0.1:1", apiKey: "sk-invented-123456" }] });
    const answer = await call("status");
    expect(answer.data.state).toEqual({
      saved_rules: 3, default_scope: "file", show_target_field: false, sample_chars: 2000, budget_ms: 2000,
      confirm_threshold: 50, max_hits: 500, local_endpoints: 1,
    });
    const raw = JSON.stringify(answer);
    for (const secret of ["sk-invented", "127.0.0.1", "rule-old"]) expect(raw).not.toContain(secret);
  });
});

describe("presets", () => {
  it("lists the saved rules, limited by limit=", async () => {
    const { call, text, saved } = await loaded();
    const answer = await call("presets");
    expect(answer.effect).toBe("none");
    expect(answer.data.count).toBe(3);
    expect(answer.data.rules[0]).toEqual(RULES[0]);
    const short = await call("presets", { limit: "1" });
    expect(short.data.rules).toHaveLength(1);
    expect(await text("presets", { limit: "1" })).toMatch(/^3 saved rules \(showing 1;/);
    expect(saved).not.toHaveBeenCalled();
  });

  it("refuses a limit that is no whole number in range", async () => {
    const { call } = await loaded();
    for (const limit of ["0", "1.5", "x", "1001"]) expect((await call("presets", { limit })).error.code, limit).toBe("usage");
  });
});

describe("candidates", () => {
  it("lists the notes of the vault, a folder, a tag and a property, as the panel filters them", async () => {
    const { call } = await loaded();
    expect((await call("candidates")).data).toEqual({ count: 4, vault_notes: 4, notes: Object.keys(NOTES) });
    expect((await call("candidates", { all: "true" })).data.count).toBe(4);
    expect((await call("candidates", { folder: "shelf" })).data.notes).toEqual(["shelf/Garden.md", "shelf/parts/Seeds.md"]);
    expect((await call("candidates", { folder: "shelf", "no-subfolders": "true" })).data.notes).toEqual(["shelf/Garden.md"]);
    expect((await call("candidates", { folder: "/", "no-subfolders": "true" })).data.notes).toEqual(["Top.md"]);
    expect((await call("candidates", { folder: "/" })).data.count).toBe(4);
    expect((await call("candidates", { tag: "#plant" })).data.count).toBe(2);
    expect((await call("candidates", { field: "status", "field-value": "open" })).data.notes).toEqual(["shelf/Garden.md"]);
    const limited = await call("candidates", { limit: "2" });
    expect(limited.data.count).toBe(4);
    expect(limited.data.notes).toHaveLength(2);
  });

  it("names the scope in the text form", async () => {
    const { text } = await loaded();
    expect(await text("candidates", { folder: "shelf", tag: "plant" })).toMatch(/^2 of 4 notes are in scope: folder shelf, tag plant\./);
    expect(await text("candidates", { folder: "/", "no-subfolders": "true" })).toMatch(/^1 of 4 notes are in scope: the root folder without subfolders\./);
  });

  it("has an error for every filter it cannot read", async () => {
    const { call } = await loaded();
    const usage: Record<string, string>[] = [
      { "no-subfolders": "true" }, { all: "true", "no-subfolders": "true" }, { field: "status" }, { "field-value": "open" },
      { tag: "" }, { field: "", "field-value": "x" }, { folder: "shelf", all: "true" }, { limit: "0" }, { path: "Top.md" },
    ];
    for (const params of usage) expect((await call("candidates", params)).error.code, JSON.stringify(params)).toBe("usage");
    expect((await call("candidates", { folder: "nowhere" })).error.code).toBe("not-found");
    expect((await call("candidates", { folder: "Top.md" })).error.code).toBe("not-found");
  });
});

describe("preview", () => {
  it("shows every match and writes nothing, and leaves the panel alone", async () => {
    const { call, text, written, saved, plugin } = await loaded();
    const answer = await call("preview", { path: "shelf/Garden.md", regex: "alt (\\w+)", replacement: "neu $1" });
    expect(answer.effect).toBe("none");
    expect(answer.paths).toEqual([]);
    expect(answer.data).toMatchObject({ note: "shelf/Garden.md", flags: "g", count: 3, complete: true, stopped_at_line: null });
    expect(answer.data.hits[0]).toEqual({ line: 1, offset: 0, match: "alt rose", replacement: "neu rose", lead: "", lag: "" });
    expect(answer.data.hits[2]).toMatchObject({ line: 3, match: "alt lily", lead: "alt tulip, " });
    const out = await text("preview", { file: "Garden", regex: "alt", limit: "1" });
    expect(out).toMatch(/^3 matches of \/alt\/g in shelf\/Garden\.md \(showing 1; raise limit= for more\)\. Nothing was written\./);
    expect(out).toContain('line 1: "alt" -> "" in "alt rose"');
    for (const w of written) expect(w).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    expect((plugin as unknown as { sessionInstance: { state: unknown } }).sessionInstance.state).toEqual({ phase: "idle" });
  });

  it("gives a multi-line pattern offsets instead of lines, and expands \\n in the replacement", async () => {
    const { call } = await loaded();
    const answer = await call("preview", { path: "shelf/Garden.md", regex: "rose\\nnothing", replacement: "a\\nb" });
    expect(answer.data.hits).toEqual([{ line: null, offset: 4, match: "rose\nnothing", replacement: "a\nb", lead: "alt ", lag: " here\nalt tulip, alt lily" }]);
  });

  it("answers no match as a success with none", async () => {
    const { call } = await loaded();
    const answer = await call("preview", { path: "Top.md", regex: "zzz" });
    expect(answer).toMatchObject({ ok: true, data: { count: 0, hits: [] } });
  });

  it("has an error for every way the call can be wrong", async () => {
    const { call } = await loaded();
    const usage: Record<string, string>[] = [
      { regex: "a" }, { path: "Top.md" }, { path: "Top.md", regex: "" }, { path: "Top.md", regex: "(" },
      { path: "Top.md", regex: "a", flags: "z" }, { path: "shelf/pic.png", regex: "a" }, { path: "Top.md", regex: "a", limit: "501" },
      { path: "Top.md", file: "Top", regex: "a" }, { folder: "shelf", regex: "a" }, { all: "true", regex: "a" },
    ];
    for (const params of usage) expect((await call("preview", params)).error.code, JSON.stringify(params)).toBe("usage");
    expect((await call("preview", { path: "nowhere.md", regex: "a" })).error.code).toBe("not-found");
    expect((await call("preview", { file: "Nowhere", regex: "a" })).error.code).toBe("not-found");
  });

  it("refuses a risky pattern without allow-risky and runs it with", async () => {
    const { call } = await loaded();
    const refused = await call("preview", { path: "shelf/Garden.md", regex: "(a+)+l" });
    expect(refused.error).toMatchObject({ code: "refused" });
    expect(refused.error.hint).toContain("allow-risky");
    const run = await call("preview", { path: "shelf/Garden.md", regex: "(a+)+l", "allow-risky": "true" });
    expect(run).toMatchObject({ ok: true, data: { count: 3 } });
  });

  it("refuses a risky pattern whose probe is too slow, also with allow-risky", async () => {
    const { call } = await loaded();
    jumpingClock(100);
    const answer = await call("preview", { path: "shelf/Garden.md", regex: "(a+)+l", "allow-risky": "true" });
    expect(answer.error.code).toBe("refused");
    expect(answer.error.message).toContain("probe");
  });

  it("refuses a pattern with more matches than the panel shows", async () => {
    const { call } = await loaded({}, { "Many.md": { body: "a".repeat(501) }, "shelf/Garden.md": NOTES["shelf/Garden.md"] });
    const answer = await call("preview", { path: "Many.md", regex: "a" });
    expect(answer.error.code).toBe("refused");
    expect(answer.error.message).toContain("500");
  });

  it("says when the time budget cut the list short", async () => {
    const { call } = await loaded({ budgetMs: 150 });
    jumpingClock(100);
    const answer = await call("preview", { path: "shelf/Garden.md", regex: "alt" });
    expect(answer.data).toMatchObject({ complete: false, stopped_at_line: 2, count: 1 });
    expect(answer.ok).toBe(true);
  });

  it("answers failed when the note cannot be read", async () => {
    const { call, app } = await loaded();
    app.vault.cachedRead = () => Promise.reject(new Error("gone"));
    expect((await call("preview", { path: "Top.md", regex: "a" })).error.code).toBe("failed");
  });
});

describe("preset-preview", () => {
  it("shows the matches of a saved rule and writes nothing", async () => {
    const { call, written, saved } = await loaded();
    const answer = await call("preset-preview", { id: "rule-old", path: "shelf/Garden.md" });
    expect(answer).toMatchObject({ ok: true, effect: "none", data: { id: "rule-old", name: "Old to new", count: 3, regex: "alt (\\w+)" } });
    expect(answer.data.hits[0].replacement).toBe("neu rose");
    for (const w of written) expect(w).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
  });

  it("has an error for every way the call can be wrong", async () => {
    const { call } = await loaded();
    expect((await call("preset-preview", { path: "Top.md" })).error.code).toBe("usage");
    expect((await call("preset-preview", { id: "rule-old" })).error.code).toBe("usage");
    expect((await call("preset-preview", { id: "rule-old", path: "Top.md", regex: "a" })).error.code).toBe("usage");
    expect((await call("preset-preview", { id: "nope", path: "Top.md" })).error.code).toBe("not-found");
    expect((await call("preset-preview", { id: "rule-old", path: "nowhere.md" })).error.code).toBe("not-found");
    expect((await call("preset-preview", { id: "rule-empty", path: "Top.md" })).error.code).toBe("refused");
    expect((await call("preset-preview", { id: "rule-risky", path: "Top.md" })).error.code).toBe("refused");
    expect((await call("preset-preview", { id: "rule-risky", path: "Top.md", "allow-risky": "true" })).ok).toBe(true);
  });
});
