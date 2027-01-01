// vendored from obsidian-kit@0.178.0, src/obsidian/in-note-review.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Schreibweg „In der Notiz prüfen“ (Welle 42, K-C, F4 und F5) für `createChangeReviewHook({ mode, inNote: createInNoteReview(...) })`: der Vorschlag geht nicht als Ergebnis in die Notiz, sondern als
// CriticMarkup, und jede Änderung wird danach in der Notiz entschieden (`critic-review-panel`).
//
// - **Nur mit gesichertem Stand.** Ohne `savesBefore` (der Aufrufer von `acceptPanel` hat kein `beforeWrite`) wird nicht markiert, sondern vor dem Schreiben geprüft: Marken in eine Notiz ohne Rückweg gibt es nicht
//   (F5). Der Auftrags-Rahmen (`prompt-panel`) setzt `beforeWrite` immer.
// - **Nur was Marken tragen kann und nichts, das vor der Entscheidung lädt.** Das Urteil trifft code-kit `critic-proposal` (Dateikopf dort): Codeblock, Tabellenaufbau, Eigenschaften, offene Marken, Code, HTML,
//   selbst ladende Bilder. Dazu eine Änderung zwischen `<%` und `%>` (`changesInsideTag`). Jede Ablehnung wird ein `fallback` mit Grund; der Haken zeigt dann den Dialog „vor dem Schreiben“ mit diesem Hinweis.
// - **Der Aufrufer schreibt.** Geschrieben wird das Ergebnis von `acceptPanel` (offener Quell-Editor: ein Strg+Z; sonst `vault.process`), nach seinem Stand und seinen Prüfungen (`check`, auch über den markierten Text).
// - **Zweite Runde** (der Mensch hat kommentiert, das Modell überarbeitet): `markRevision` aus code-kit `critic-proposal` auf der ganzen Notiz, geschrieben über `acceptPanel` mit `beforeWrite` ohne `review`.

import { markProposal } from "../kit/critic-proposal";
import { changesInsideTag } from "../kit/quiet-decision";
import type { InNoteReview } from "./change-review";
import { resolveCriticReviewStrings, type CriticReviewStringsOverride } from "./critic-review-strings";

export interface InNoteReviewOptions {
  strings?: CriticReviewStringsOverride | (() => CriticReviewStringsOverride);
}

export function createInNoteReview(opts: InNoteReviewOptions = {}): InNoteReview {
  return (request) => {
    const s = resolveCriticReviewStrings(typeof opts.strings === "function" ? opts.strings() : opts.strings);
    const fallback = (reason: string): ReturnType<InNoteReview> => Promise.resolve({ action: "fallback", reason });
    if (request.savesBefore !== true) return fallback(s.proposalUnsaved);
    const marked = markProposal({ before: request.before, after: request.after, path: request.path, scope: request.scope });
    if (!marked.ok) return fallback(s.proposal[marked.reason]);
    // Gelesen wird die ganze Notiz: Das `<%` kann vor der Markierung stehen.
    const { scope } = request;
    const note = scope?.kind === "selection" ? scope.note.slice(0, scope.from) + marked.text + scope.note.slice(scope.to) : marked.text;
    if (changesInsideTag(note)) return fallback(s.proposal["active-content"]);
    const problem = request.check(marked.text);
    if (problem !== null) return fallback(problem);
    return Promise.resolve({ action: "apply", text: marked.text, feedback: [], message: s.writtenAsMarks(request.label) });
  };
}
