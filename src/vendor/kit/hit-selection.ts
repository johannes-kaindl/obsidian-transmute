// vendored from code-kit@0.138.1, src/ts/pure/hit-selection.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Origin: obsidian-plugins `obsidian-kit/src/apps/transmute/core/vault/selection.ts`, moved for the second user (the pseudonymizer). The code is the
// original's.
import type { FileHits } from "./file-run";

/**
 * The state of the file checkbox: DERIVED, never stored.
 *
 * Two levels of selection kept side by side drift apart as soon as single hits are unchecked in an expanded file. The truth is always `selected` per hit.
 */
export type FileCheck = "all" | "none" | "some";

export function fileCheckState(file: FileHits): FileCheck {
  if (file.selected.length === 0) return "none";
  if (file.selected.every((s) => s)) return "all";
  if (file.selected.every((s) => !s)) return "none";
  return "some";
}

function replace(files: FileHits[], path: string, next: (f: FileHits) => FileHits): FileHits[] {
  return files.map((f) => (f.path === path ? next(f) : f));
}

export function toggleHit(files: FileHits[], path: string, index: number): FileHits[] {
  return replace(files, path, (f) => {
    if (!f.complete) return f;
    const selected = f.selected.map((s, i) => (i === index ? !s : s));
    return { ...f, selected };
  });
}

/** Partly selected counts as "not quite all", so the click selects everything. */
export function toggleFile(files: FileHits[], path: string): FileHits[] {
  return replace(files, path, (f) => {
    if (!f.complete) return f;
    const value = fileCheckState(f) !== "all";
    return { ...f, selected: f.selected.map(() => value) };
  });
}

export function setAllFiles(files: FileHits[], value: boolean): FileHits[] {
  return files.map((f) => (f.complete ? { ...f, selected: f.selected.map(() => value) } : f));
}

export function countSelected(files: FileHits[]): { files: number; hits: number } {
  let hits = 0;
  let touched = 0;
  for (const f of files) {
    const n = f.selected.filter((s) => s).length;
    if (n > 0) { touched += 1; hits += n; }
  }
  return { files: touched, hits };
}
