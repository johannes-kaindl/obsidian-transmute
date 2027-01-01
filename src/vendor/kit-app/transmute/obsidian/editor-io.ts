// vendored from obsidian-kit@0.178.0, src/apps/transmute/obsidian/editor-io.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { MarkdownView } from "obsidian";
import type { ScopeKind } from "../core/settings";

export type ScopeRead =
  /** baseOffset = Dokument-Offset, an dem der gelesene Ausschnitt beginnt. */
  | { kind: "ok"; text: string; baseOffset: number }
  | { kind: "reading-mode" }
  | { kind: "no-selection" };

/**
 * Liest den Arbeitsbereich aus der Notiz.
 *
 * Im **Lesemodus** gibt es keine Editor-Auswahl und kein sicher beschreibbares Dokument —
 * eine Markierung dort ist eine reine Browser-Auswahl, die der Editor nicht kennt. Das
 * wird als eigener Fall gemeldet statt als „nichts ausgewählt": die Meldung soll sagen,
 * was zu tun ist, nicht was fehlt.
 */
export function readScope(view: MarkdownView, scope: ScopeKind): ScopeRead {
  if (view.getMode() !== "source") return { kind: "reading-mode" };

  const editor = view.editor;
  if (scope === "selection") {
    const text = editor.getSelection();
    if (text.length === 0) return { kind: "no-selection" };
    return { kind: "ok", text, baseOffset: editor.posToOffset(editor.getCursor("from")) };
  }
  return { kind: "ok", text: editor.getValue(), baseOffset: 0 };
}
