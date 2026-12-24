// vendored from obsidian-kit@0.166.0, src/apps/transmute/obsidian/vault-io.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { TFile, type App } from "obsidian";
import { evaluate, type EvalOptions } from "../../../kit/regex-evaluate";
import { applyHitsToText, sameHits } from "../../../kit/hit-apply";
import { sameMatches } from "../core/anchor";
import type { FileHits, ReadFile } from "../../../kit/file-run";
import { selectCandidates, type FileCandidate, type FileFilter } from "../../../kit/file-filter";
import type { RuleDraft } from "../core/types";
import { errorMessage } from "../../../kit/error-message";

type FileCache = { frontmatter?: Record<string, unknown>; tags?: { tag: string }[] } | null;

/**
 * Tags stehen an zwei Stellen: im Frontmatter (`tags:`) und im Text (`#tag`).
 *
 * Der metadataCache fuehrt sie getrennt — wer nur eine Quelle liest, laesst die Haelfte
 * der Notizen aus dem Umfang fallen.
 */
function tagsOf(cache: FileCache): string[] {
  const out: string[] = [];
  const fm = cache?.frontmatter?.tags;
  if (Array.isArray(fm)) out.push(...fm.map((t) => String(t)));
  else if (typeof fm === "string") out.push(fm);
  for (const t of cache?.tags ?? []) out.push(t.tag);
  return out;
}

export function listCandidates(app: App, filter: FileFilter): string[] {
  // getMarkdownFiles() statt gefiltertem getFiles() — Scanner-Regel `vault/iterate`.
  const all: FileCandidate[] = app.vault.getMarkdownFiles().map((file) => {
    const cache = app.metadataCache.getFileCache(file);
    return {
      path: file.path,
      tags: tagsOf(cache),
      frontmatter: cache?.frontmatter ?? {},
    };
  });
  return selectCandidates(all, filter);
}

/**
 * Alle im Vault vergebenen Tags, fuer die Vervollstaendigung.
 *
 * Bewusst aus den Datei-Caches gesammelt und nicht ueber `metadataCache.getTags()`: das
 * ist eine undokumentierte API, die in den offiziellen Typen nicht existiert.
 */
export function allTags(app: App): string[] {
  const out = new Set<string>();
  for (const file of app.vault.getMarkdownFiles()) {
    for (const tag of tagsOf(app.metadataCache.getFileCache(file))) {
      out.add(tag.startsWith("#") ? tag : `#${tag}`);
    }
  }
  return [...out].sort();
}

function fileAt(app: App, path: string): TFile | null {
  const file = app.vault.getFileByPath(path);
  return file instanceof TFile ? file : null;
}

export function makeReader(app: App): ReadFile {
  return async (path) => {
    const file = fileAt(app, path);
    if (file === null) return null;
    try {
      // cachedRead statt read: derselbe Inhalt, aber ohne Platte, wenn Obsidian ihn hat.
      return await app.vault.cachedRead(file);
    } catch {
      return null;
    }
  };
}

export type WriteOutcome = {
  written: number;
  hits: number;
  skippedChanged: string[];
  failedAt: { path: string; message: string } | null;
};

/**
 * Schreibt die ausgewaehlten Treffer.
 *
 * Der Drift-Schutz sitzt IM `process`-Callback: dort liegt der frische Inhalt ohnehin
 * vor, und `process` macht read-modify-write atomar. Weicht die Treffermenge ab, bleibt
 * die Datei unveraendert — neu zu ersetzen hiesse, Treffer zu schreiben, die niemand
 * gesehen hat.
 *
 * Voraussetzung: der Snapshot der betroffenen Dateien liegt bereits. Diese Funktion
 * sichert nicht selbst.
 */
export async function writeSelected(
  app: App,
  files: FileHits[],
  rule: RuleDraft,
  allowRisky: boolean,
  evalOpts: EvalOptions,
  onProgress?: (done: number, total: number, path: string) => void,
  /** Der geschriebene Text je Datei, fuer den Schnappschuss des Laufs (`VaultRun.wrote`). */
  onWritten?: (path: string, text: string) => void,
  /** Fuer fremde Muster: wird es auf diesem Text im Worker fertig? Geschrieben wird dann nur, wenn die Datei noch genau diesen Text traegt. */
  probe?: (text: string) => Promise<boolean>,
  /** Entspricht der Inhalt noch dem Schnappschuss (`VaultRun.unchanged`)? */
  unchanged?: (path: string, text: string) => boolean,
): Promise<WriteOutcome> {
  const todo = files.filter((f) => f.selected.some((s) => s));
  const out: WriteOutcome = {
    written: 0, hits: 0, skippedChanged: [], failedAt: null,
  };

  let done = 0;
  for (const file of todo) {
    const target = fileAt(app, file.path);
    if (target === null) { out.skippedChanged.push(file.path); continue; }

    let drifted = false;
    let after: string | null = null;
    let probed: string | null = null;
    try {
      if (probe !== undefined) {
        probed = await app.vault.read(target);
        if (!(await probe(probed))) { out.skippedChanged.push(file.path); continue; }
      }
      await app.vault.process(target, (data) => {
        if ((probed !== null && data !== probed) || unchanged?.(file.path, data) === false) {
          drifted = true;
          return data;
        }
        const res = evaluate(rule, data, allowRisky, evalOpts);
        if (res.kind !== "ok" || !sameHits(res.hits, file.hits) || !sameMatches(file.hits, res.hits)) {
          drifted = true;
          return data;
        }
        after = applyHitsToText(data, file.hits, file.selected);
        return after;
      });
    } catch (err) {
      out.failedAt = { path: file.path, message: errorMessage(err) };
      break;
    }

    done += 1;
    onProgress?.(done, todo.length, file.path);

    if (drifted || after === null) { out.skippedChanged.push(file.path); continue; }
    const count = file.selected.filter((s) => s).length;
    out.written += 1;
    out.hits += count;
    onWritten?.(file.path, after);
  }

  return out;
}
