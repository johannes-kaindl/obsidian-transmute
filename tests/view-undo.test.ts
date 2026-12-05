import { beforeEach, describe, expect, it, vi } from "vitest";
import type { App, WorkspaceLeaf } from "obsidian";
import { Notice } from "./__mocks__/obsidian";
import { TransmuteSession } from "../src/core/session";
import { runFinished, runPhaseChanged, runStarted, type RunState } from "../src/core/vault/state";
import { TransmuteView, type TransmuteViewDeps } from "../src/obsidian/view";
import type { PanelHandlers } from "../src/obsidian/view-render";
import type { VaultOutcome } from "../src/obsidian/vault-render";
import "../src/core/i18n/strings";

const undoMock = vi.hoisted(() => vi.fn<(app: unknown, id: string) => Promise<{ restored: number; notRestored: number }>>());
vi.mock("../src/obsidian/snapshot-io", () => ({ undoVaultRun: undoMock, startVaultRun: vi.fn() }));

/** Was `undoVault` an der Ansicht liest und schreibt. */
type Innen = { lastSnapshot: string | null; vault: { run: RunState; outcome: VaultOutcome } };

const RUN_ID = "snapshots/by-run/2026-12-05T02-00-00-000Z";
const APPLIED: VaultOutcome = { applied: { files: 1, hits: 2, snapshotDir: "2026-12-05T02-00-00-000Z" }, skippedChanged: [], unreadable: [], incomplete: [] };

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

/** Eine Ansicht unmittelbar nach einem vault-weiten Lauf: Ergebnis steht, „Rückgängig“ ist möglich. */
async function nachDemLauf() {
  const app = {
    vault: { getMarkdownFiles: () => [], getFileByPath: () => null, cachedRead: () => Promise.resolve("") },
    metadataCache: { getFileCache: () => ({}) },
    workspace: { rootSplit: { id: "root" }, getActiveViewOfType: () => null, getMostRecentLeaf: () => null, iterateRootLeaves: () => undefined },
  } as unknown as App;
  const session = new TransmuteSession(
    { complete: () => Promise.resolve({ ok: true as const, content: "", reasoning: null, truncated: false }), now: () => 0, newTurnId: () => "t" },
    () => ({ sampleChars: 400, budgetMs: 2000, maxHits: 500 }),
  );
  const view = new TransmuteView({ app } as unknown as WorkspaceLeaf, deps(session));
  await (view as unknown as { onOpen(): Promise<void> }).onOpen();
  const innen = view as unknown as Innen;
  const fertig = runFinished(runPhaseChanged(runStarted(1), "writing"), 1, 2);
  innen.vault.run = fertig;
  innen.vault.outcome = { ...APPLIED };
  innen.lastSnapshot = RUN_ID;
  const handlers = (view as unknown as { handlers(): PanelHandlers }).handlers();
  return { innen, handlers, fertig };
}

describe("Rückgängig im Vault, wenn der Lauf nicht zurückgeholt werden kann", () => {
  beforeEach(() => {
    Notice.instances.length = 0;
    undoMock.mockReset();
  });

  // Kit 0.127.1: `restoreRun` wirft, wenn Manifest oder Vorabstand seit dem Schreiben verändert wurden.
  it("meldet den Wurf und verlässt den Zustand „Stellt her“; Ergebnis und Rückgängig bleiben stehen", async () => {
    undoMock.mockRejectedValue(new Error("pre-image files/a.md changed on disk since this session wrote it; nothing restored"));
    const { innen, handlers, fertig } = await nachDemLauf();

    handlers.onUndo();

    await vi.waitFor(() => expect(Notice.instances).toHaveLength(1));
    expect(String(Notice.instances[0].message)).toContain("nothing was changed");
    expect(String(Notice.instances[0].message)).toContain("pre-image files/a.md changed on disk");
    expect(innen.vault.run).toEqual(fertig);
    expect(innen.vault.outcome.applied).toEqual(APPLIED.applied);
    expect(innen.lastSnapshot).toBe(RUN_ID);
  });

  it("räumt nach einem gelungenen Rückgängig das Ergebnis wie bisher ab", async () => {
    undoMock.mockResolvedValue({ restored: 1, notRestored: 0 });
    const { innen, handlers } = await nachDemLauf();

    handlers.onUndo();

    await vi.waitFor(() => expect(innen.lastSnapshot).toBeNull());
    expect(innen.vault.outcome.applied).toBeNull();
    expect(Notice.instances.map((n) => String(n.message))).toEqual(["Restored 1 files."]);
  });
});
