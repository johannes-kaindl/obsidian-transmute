// vendored from code-kit@0.131.0, src/ts/pure/file-run.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Origin: obsidian-plugins `obsidian-kit/src/apps/transmute/core/vault/run.ts`, moved for the second user (the pseudonymizer). The code is the
// original's; `VaultRun` is `FileRun`, the rule parameter is the structural minimum `ReplacementRule`.
//
// A caller checks `complete` of a file FIRST and reads its `hits` only after that: an incomplete list is partial or empty, and empty does NOT mean "nothing
// found" (a file that tears the hit limit comes as `{ hits: [], complete: false }`).
import { createCooperativeYield } from "./cooperative-yield";
import type { ReplacementRule, RuleProblem } from "./regex-compile";
import { evaluate, type EvalOptions } from "./regex-evaluate";
import type { RegexHit } from "./regex-execute";

/** The hits of ONE file. `selected` is the only truth about the selection. Check `complete` before reading `hits`: with `false`, an empty list does NOT mean
 *  "nothing found". */
export type FileHits = {
  path: string;
  hits: RegexHit[];
  selected: boolean[];
  timedOutAtLine: number | null;
  /**
   * false = the list of hits is incomplete (time budget torn, a line over `maxLineChars` or hit limit reached). Such a file starts fully deselected:
   * what was not measured completely is not written.
   */
  complete: boolean;
};

export type FileRun = {
  files: FileHits[];
  totalHits: number;
  scanned: number;
  unreadable: string[];
  /** A problem of the RULE itself: it hits every file alike and stops the run. */
  problem: RuleProblem | null;
  aborted: boolean;
};

/** Gives the content, or null when the file is not (or no longer) readable. */
export type ReadFile = (path: string) => Promise<string | null>;

export type RunOptions = {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, path: string) => void;
  /**
   * A real macrotask break. Without it the click on "cancel" is never delivered: a cached read often resolves with a microtask only, which does not let
   * the renderer paint.
   */
  yieldToUi?: () => Promise<void>;
  yieldEveryMs?: number;
  now?: () => number;
};

/** Runs one rule over many files, one after the other, with cancelling, progress and pauses for the UI. Writes nothing. */
export async function runOverFiles(
  paths: string[],
  rule: ReplacementRule,
  allowRisky: boolean,
  readFile: ReadFile,
  evalOpts: EvalOptions,
  opts: RunOptions = {},
): Promise<FileRun> {
  const { signal, onProgress, yieldToUi, yieldEveryMs = 250, now = (): number => Date.now() } = opts;

  const files: FileHits[] = [];
  const unreadable: string[] = [];
  let totalHits = 0;
  let scanned = 0;
  let problem: RuleProblem | null = null;
  let aborted = false;

  // The time gate is `cooperative-yield`. onProgress and yieldToUi each have their own barrier there (a caller that only draws progress should not pay
  // macrotask pauses), but both start from ONE clock reading and so stay in step. `now` is a bare function here (public signature), the gate wants a
  // port, hence `{ now }`.
  const pacer = createCooperativeYield({ yieldToUi, everyMs: yieldEveryMs, clock: { now } });

  for (const path of paths) {
    if (signal?.aborted === true) { aborted = true; break; }

    const text = await readFile(path);
    scanned += 1;

    // Deliberately WITHOUT `continue`: progress and the UI pause stand at the end of this loop and must be reached on EVERY way out. When they stood
    // behind a `continue`, exactly the most expensive case (a file that tears the hit limit) skipped the pause, and the cancel button was decoration.
    if (text === null) {
      unreadable.push(path);
    } else {
      const res = evaluate(rule, text, allowRisky, evalOpts);
      if (res.kind === "too-many") {
        // Per file: its list of hits is incomplete, the run goes on.
        files.push({ path, hits: [], selected: [], timedOutAtLine: null, complete: false });
      } else if (res.kind !== "ok") {
        // syntax/flags/risky hit every file alike: report once instead of N times.
        problem = res;
        break;
      } else if (res.hits.length > 0 || res.timedOutAtLine !== null) {
        const complete = res.timedOutAtLine === null;
        files.push({
          path,
          hits: res.hits,
          selected: res.hits.map(() => complete),
          timedOutAtLine: res.timedOutAtLine,
          complete,
        });
        totalHits += res.hits.length;
      }
    }

    await pacer.tick(
      onProgress === undefined ? undefined : (): void => { onProgress(scanned, paths.length, path); },
    );
  }

  return { files, totalHits, scanned, unreadable, problem, aborted };
}
