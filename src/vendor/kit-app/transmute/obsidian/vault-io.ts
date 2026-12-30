// vendored from obsidian-kit@0.172.0, src/apps/transmute/obsidian/vault-io.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { TFile, type App } from "obsidian";
import { applyHitsToText } from "../../../kit/hit-apply";
import type { FileHits, ReadFile } from "../../../kit/file-run";
import type { RegexHit } from "../../../kit/regex-execute";
import { selectCandidates, type FileCandidate, type FileFilter } from "../../../kit/file-filter";
import { errorMessage } from "../../../kit/error-message";
import { NoteNotSavedError } from "../../../kit-obsidian/edit-note";
import { flushNote } from "../../../kit-obsidian/note-flush";
import { obsidianWritePorts } from "../../../kit-obsidian/write-ports";
import { editConfirmed } from "../../../kit/edit-confirmed";
import { sameNoteText, swappedText } from "../../../kit/note-edit";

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
    // Eben Getipptes kommt vorher auf die Platte: Sonst zeigte die Vorschau einen aelteren Stand als der Schnappschuss, und das Schreiben uebersprange die Notiz.
    // Gelingt es nicht, gilt die Platte; vor dem Schreiben wird ohnehin neu geprueft.
    await flushNote(app, path).catch(() => false);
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
  /** Obsidian lud oder sicherte die Notiz noch, auch nach dem Warten: nichts geschrieben. */
  skippedBusy: string[];
  failedAt: { path: string; message: string } | null;
};

/**
 * Schreibt die ausgewaehlten Treffer.
 *
 * Der Drift-Schutz sitzt im Schreibzug selbst (`editConfirmed`): Pruefen und Schreiben sind
 * eins. Geschrieben wird nur, wenn die Notiz noch genau den Text der Vorschau traegt
 * (`previewed`): dieselben Treffer an denselben Positionen reichen nicht, wenn Abschnitte
 * getauscht wurden, eine andere Notiz am Pfad liegt oder der vorige Lauf dort schon
 * geschrieben hat. Deshalb laeuft hier auch kein Muster.
 *
 * Eine offene Notiz wird im Editor geaendert, sobald Obsidian sie geladen und gesichert hat,
 * und zaehlt erst als geschrieben, wenn der Text auf der Platte steht.
 *
 * Voraussetzung: der Snapshot der betroffenen Dateien liegt bereits. Diese Funktion
 * sichert nicht selbst.
 */
export async function writeSelected(
  app: App,
  files: FileHits[],
  /** Der Text, auf dem die Treffer einer Datei gerechnet wurden. */
  previewed: (path: string) => string | undefined,
  onProgress?: (done: number, total: number, path: string) => void,
  /** Der geschriebene Text je Datei, fuer den Schnappschuss des Laufs (`VaultRun.wrote`). */
  onWritten?: (path: string, text: string) => void,
  /** Entspricht der Inhalt noch dem Schnappschuss (`VaultRun.unchanged`)? */
  unchanged?: (path: string, text: string) => boolean,
  /** Wie aus Text und Treffern der neue Text wird: bei einer Regel vom Modell bleibt Text, was sie neu hineinschreibt (`ruleWriter` in `desk`). */
  apply: (text: string, hits: RegexHit[], selected: boolean[]) => string = applyHitsToText,
): Promise<WriteOutcome> {
  const todo = files.filter((f) => f.selected.some((s) => s));
  const out: WriteOutcome = {
    written: 0, hits: 0, skippedChanged: [], skippedBusy: [], failedAt: null,
  };

  const ports = obsidianWritePorts(app);
  let done = 0;
  for (const file of todo) {
    const target = fileAt(app, file.path);
    if (target === null) { out.skippedChanged.push(file.path); continue; }

    let after: string | null;
    let persisted: boolean;
    try {
      const seen = previewed(file.path);
      // Hat ein anderes Programm die Datei geaendert, traegt der offene Editor noch kurz den alten Text; sein Sichern legte ihn ueber die Aenderung.
      if (seen === undefined || !sameNoteText(await app.vault.read(target), seen)) { out.skippedChanged.push(file.path); continue; }
      const r = await editConfirmed<string | null>(ports, file.path, (current) => {
        // Bis hier kann am Pfad eine andere, gleich lautende Notiz liegen: `previewed` wird im Schreibzug noch einmal gefragt.
        // Verglichen wird ohne BOM und Zeilenenden: Der Editor fuehrt die Notiz mit `\n`, die Vorschau rechnete auf dem Text der Datei. Geschrieben wird in der Form der Notiz.
        if (previewed(file.path) !== seen || !sameNoteText(current, seen) || unchanged?.(file.path, current) === false) return { outcome: null, next: null };
        const next = swappedText(current, apply(seen, file.hits, file.selected));
        return { outcome: next, next };
      });
      if (r.kind === "error") {
        if (r.reason === "busy") { out.skippedBusy.push(file.path); continue; }
        throw r.error;
      }
      after = r.outcome;
      persisted = r.persisted;
    } catch (err) {
      out.failedAt = { path: file.path, message: errorMessage(err) };
      break;
    }

    done += 1;
    onProgress?.(done, todo.length, file.path);

    if (after === null) { out.skippedChanged.push(file.path); continue; }
    if (!persisted) {
      // Der Text steht im Editor und kommt vielleicht noch auf die Platte: Der Schnappschuss muss ihn kennen, gezaehlt wird er nicht.
      onWritten?.(file.path, after);
      out.failedAt = { path: file.path, message: new NoteNotSavedError(file.path).message };
      break;
    }
    const count = file.selected.filter((s) => s).length;
    out.written += 1;
    out.hits += count;
    onWritten?.(file.path, after);
  }

  return out;
}
