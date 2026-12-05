// vendored from obsidian-kit@0.130.0, src/apps/transmute/obsidian/apply-note.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Anwenden in der offenen Notiz (Welle 42, Design Runde A, F4/F5): erst „Änderungen prüfen“ (Kit `change-review`, Vorgabe angenommen), dann der Stand der ganzen Notiz (`file-snapshot`),
// dann das Schreiben in den Editor als ein Undo-Schritt. Die Notiz muss bei Prüfung, Sicherung und Schreiben dieselbe sein; sonst wird nichts geschrieben.
import type { App, Editor, MarkdownView } from "obsidian";
import { t } from "../../../kit/i18n";
import type { ChangeFeedback, ChangeReviewHook } from "../../../kit/change-review";
import { snapshotFile } from "../../../kit-obsidian/file-snapshot";
import { applyHitsToText } from "../core/vault/apply";
import type { Hit } from "../core/types";
import { applyHitsToEditor } from "./editor-io";
import { PLUGIN_ID } from "./snapshot-io";

export interface ApplyNoteRequest {
  path: string;
  /** Was in der Prüfung als Ziel steht (Name der Notiz). */
  label: string;
  /** Der Bereich, in dem die Treffer gelten, im jetzigen Dokument. */
  region: { text: string; offset: number };
  hits: Hit[];
  selected: boolean[];
  review: ChangeReviewHook;
}

export type ApplyNoteOutcome =
  /** `count`: Zahl der geschriebenen Treffer; `null`, wenn in der Prüfung etwas abgelehnt wurde. */
  | { status: "applied"; count: number | null }
  | { status: "nothing" }
  | { status: "cancelled" }
  | { status: "revise"; feedback: readonly ChangeFeedback[] }
  | { status: "changed" }
  | { status: "snapshot-failed"; message: string };

const highSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const lowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** Ersetzt den Bereich ab `offset` durch `next`, als eine Änderung auf das Stück zwischen gemeinsamem Anfang und Ende: Cursor und unberührter Text bleiben stehen. */
function writeRegion(editor: Editor, offset: number, old: string, next: string): void {
  const limit = Math.min(old.length, next.length);
  let head = 0;
  while (head < limit && old[head] === next[head]) head += 1;
  if (head > 0 && highSurrogate(old.charCodeAt(head - 1))) head -= 1;
  let tail = 0;
  while (tail < limit - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1;
  if (tail > 0 && lowSurrogate(old.charCodeAt(old.length - tail))) tail -= 1;
  editor.transaction({ changes: [{ from: editor.offsetToPos(offset + head), to: editor.offsetToPos(offset + old.length - tail), text: next.slice(head, next.length - tail) }] });
}

export async function applyToNote(app: App, view: MarkdownView, req: ApplyNoteRequest): Promise<ApplyNoteOutcome> {
  const { region, hits, selected, path } = req;
  const count = hits.filter((_, i) => selected[i] === true).length;
  if (count === 0) return { status: "nothing" };
  const editor = view.editor;
  const before = editor.getValue();
  const proposal = applyHitsToText(region.text, hits, selected);
  const same = (): boolean => view.file?.path === path && editor.getValue() === before;

  const verdict = await req.review({ path, label: req.label, before: region.text, after: proposal, check: () => (same() ? null : t("error.noteChanged")) });
  if (verdict.action !== "apply") return verdict.action === "revise" ? { status: "revise", feedback: verdict.feedback } : { status: "cancelled" };
  if (!same()) return { status: "changed" };
  if (verdict.text === region.text) return { status: "nothing" };

  const stand = await snapshotFile(app, { pluginId: PLUGIN_ID, path, content: before });
  if (!stand.ok) return { status: "snapshot-failed", message: stand.message };
  if (!same()) return { status: "changed" };

  if (verdict.text === proposal) {
    applyHitsToEditor(editor, hits, selected, region.offset);
    return { status: "applied", count };
  }
  writeRegion(editor, region.offset, region.text, verdict.text);
  return { status: "applied", count: null };
}
