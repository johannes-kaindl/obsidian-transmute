import { describe, expect, it, vi } from "vitest";
import type { App, Editor, WorkspaceLeaf } from "obsidian";
import { MarkdownView, TFile } from "./__mocks__/obsidian";
import { TransmuteSession } from "../src/core/session";
import { TransmuteView, type TransmuteViewDeps } from "../src/obsidian/view";
import type { PanelHandlers } from "../src/obsidian/view-render";
import "../src/core/i18n/strings";

const confirmMock = vi.hoisted(() => vi.fn<(app: unknown, opts: unknown) => Promise<boolean>>());
vi.mock("../src/vendor/kit-obsidian/confirm", () => ({ confirmAction: confirmMock }));

/**
 * Regression (Johannes' Quicktasks 2026-09-16): "Anwenden" leerte bisher die ganze
 * Runde (Muster, Flags, Ersetzung) — ein zweites Anwenden mit kleiner Korrektur
 * brauchte deshalb jedes Mal eine neue Anfrage von vorn. Dieser Test faehrt genau den
 * Fall "zweimal Anwenden mit Aenderung dazwischen", den auch der GUI-Smoke prueft.
 */
function fakeEditor(initial: string): Editor {
  let text = initial;
  return {
    getValue: () => text,
    getSelection: () => "",
    getCursor: () => ({ line: 0, ch: 0 }),
    posToOffset: (_pos: { line: number; ch: number }) => 0,
    offsetToPos: (offset: number) => ({ line: 0, ch: offset }),
    transaction: (tx: { changes: { from: { ch: number }; to: { ch: number }; text: string }[] }) => {
      // Rueckwaerts anwenden: die Offsets vor der jeweiligen Aenderung bleiben gueltig.
      const sorted = [...tx.changes].sort((a, b) => b.from.ch - a.from.ch);
      for (const change of sorted) {
        text = text.slice(0, change.from.ch) + change.text + text.slice(change.to.ch);
      }
    },
  } as unknown as Editor;
}

function fakeApp(editor: Editor, path: string): App {
  const file = new TFile(path, "md");
  const view = new MarkdownView() as unknown as { file: unknown; editor: Editor; getMode(): string };
  Object.assign(view, { file, editor, getMode: () => "source" });

  return {
    vault: {
      getMarkdownFiles: () => [file],
      getFileByPath: () => file,
      cachedRead: () => Promise.resolve(editor.getValue()),
    },
    metadataCache: { getFileCache: () => ({}) },
    workspace: {
      rootSplit: { id: "root" },
      // Das Seitenpanel hat den Fokus: keine aktive Markdown-Ansicht, die Notiz kommt über getMostRecentLeaf.
      getActiveViewOfType: () => null,
      getMostRecentLeaf: () => ({ view }),
      iterateRootLeaves: (cb: (leaf: { view: unknown }) => void) => cb({ view }),
    },
  } as unknown as App;
}

function deps(session: TransmuteSession): TransmuteViewDeps {
  return {
    session: () => session,
    defaultScope: () => "file",
    showTargetField: () => false,
    llm: {
      models: () => Promise.resolve({ models: [], reachable: true }),
      setModel: () => Promise.resolve(),
      modelInUse: () => "",
      source: () => ({ family: null, backend: "lmstudio" as const }),
      // Ein Adapter ohne Manager (ModelBarConnection ab Kit 0.87.0): keine Endpunkte, die Zeile zeigt eine Liste ohne Gruppen.
      endpoints: () => [],
      activeEndpointId: () => undefined,
      modelsOf: () => Promise.resolve({ models: [], reachable: false }),
      choice: () => ({}),
      setChoice: () => Promise.resolve(),
      subscribe: () => () => undefined,
    },
    thinking: { current: () => "off" as const, onLevel: () => "low" as const, setLevel: () => Promise.resolve() },
    runOptions: () => ({ sampleChars: 400, budgetMs: 2000, maxHits: 500 }),
    confirmThreshold: () => 50,
    getPresets: () => [],
  };
}

describe("Anwenden im Geltungsbereich Datei", () => {
  it("leert das Formular nicht — ein zweites Anwenden mit Aenderung dazwischen funktioniert", async () => {
    const editor = fakeEditor("alte Schreibweise und alte Schreibweise");
    const app = fakeApp(editor, "notiz.md");
    const session = new TransmuteSession(
      { complete: () => Promise.resolve({ ok: true as const, content: "", reasoning: null, truncated: false }), now: () => 0, newTurnId: () => "t" },
      () => ({ sampleChars: 400, budgetMs: 2000, maxHits: 500 }),
    );

    const view = new TransmuteView({ app } as unknown as WorkspaceLeaf, deps(session));
    await (view as unknown as { onOpen(): Promise<void> }).onOpen();
    const handlers = (view as unknown as { handlers(): PanelHandlers }).handlers();

    handlers.onStartManual();
    session.editRule({ regex: "alte", flags: "g", replacement: "neue" }, editor.getValue());

    handlers.onApply();
    expect(editor.getValue()).toBe("neue Schreibweise und neue Schreibweise");

    // Das Formular steht noch: derselbe Session-Zustand, nicht "idle".
    expect(session.state.phase).toBe("preview");
    expect(session.activeVersion?.rule.regex).toBe("alte");
    expect(session.activeVersion?.rule.replacement).toBe("neue");

    // Aenderung dazwischen — gegen den FRISCHEN (schon einmal angewendeten) Text.
    session.editRule({ regex: "und", replacement: "sowie" }, editor.getValue());
    handlers.onApply();

    expect(editor.getValue()).toBe("neue Schreibweise sowie neue Schreibweise");
  });

  it("Zuruecksetzen leert die Runde bewusst, danach tut ein weiteres Anwenden nichts", async () => {
    const editor = fakeEditor("alte Schreibweise");
    const app = fakeApp(editor, "notiz.md");
    const session = new TransmuteSession(
      { complete: () => Promise.resolve({ ok: true as const, content: "", reasoning: null, truncated: false }), now: () => 0, newTurnId: () => "t" },
      () => ({ sampleChars: 400, budgetMs: 2000, maxHits: 500 }),
    );

    const view = new TransmuteView({ app } as unknown as WorkspaceLeaf, deps(session));
    await (view as unknown as { onOpen(): Promise<void> }).onOpen();
    const handlers = (view as unknown as { handlers(): PanelHandlers }).handlers();

    handlers.onStartManual();
    session.editRule({ regex: "alte", flags: "g", replacement: "neue" }, editor.getValue());
    handlers.onApply();
    expect(editor.getValue()).toBe("neue Schreibweise");

    // Mit Vorschau fragt Zuruecksetzen nach: Abbrechen laesst die Runde stehen, Bestaetigen leert sie.
    confirmMock.mockResolvedValueOnce(false);
    await view.resetWithConfirm();
    expect(session.state.phase).toBe("preview");
    expect(confirmMock).toHaveBeenCalledOnce();

    confirmMock.mockResolvedValueOnce(true);
    handlers.onReset();
    await vi.waitFor(() => expect(session.state.phase).toBe("idle"));
    expect(confirmMock).toHaveBeenCalledTimes(2);

    // Ohne erneutes Pinnen tut ein weiteres Anwenden nichts mehr — die Runde ist leer.
    handlers.onApply();
    expect(editor.getValue()).toBe("neue Schreibweise");
  });
});

// Wiederfinden der gemerkten Auswahl (Kit `text-anchor` statt der Eigenfassung `locateRegion`, Welle 25): dieselben Antworten wie vorher.
describe("Wiederfinden der gemerkten Auswahl", () => {
  function regionOf(documentText: string, baseOffset: number, text: string): { text: string; offset: number } | null {
    const editor = fakeEditor(documentText);
    const view = new TransmuteView({ app: fakeApp(editor, "notiz.md") } as unknown as WorkspaceLeaf, deps(new TransmuteSession(
      { complete: () => Promise.resolve({ ok: true as const, content: "", reasoning: null, truncated: false }), now: () => 0, newTurnId: () => "t" },
      () => ({ sampleChars: 400, budgetMs: 2000, maxHits: 500 }),
    )));
    (view as unknown as { pinned: unknown }).pinned = { scope: "selection", baseOffset, text, path: "notiz.md", name: "notiz" };
    return (view as unknown as { currentRegion(t: string): { text: string; offset: number } | null }).currentRegion(documentText);
  }

  it("findet den Ausschnitt an seiner Stelle", () => {
    expect(regionOf("aaaZIELbbb", 3, "ZIEL")).toEqual({ text: "ZIEL", offset: 3 });
  });

  it("findet den verschobenen Ausschnitt (Linter schreibt Frontmatter davor)", () => {
    expect(regionOf("---\nx: 1\n---\naaaZIELbbb", 3, "ZIEL")).toEqual({ text: "ZIEL", offset: 16 });
  });

  it("gibt auf, wenn der Ausschnitt verschwunden ist", () => {
    expect(regionOf("nichts davon", 0, "ZIEL")).toBeNull();
  });

  it("gibt auf, wenn der Ausschnitt mehrdeutig ist", () => {
    expect(regionOf("ZIEL und nochmal ZIEL", 99, "ZIEL")).toBeNull();
  });
});
