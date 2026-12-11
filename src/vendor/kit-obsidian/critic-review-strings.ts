// vendored from obsidian-kit@0.149.0, src/obsidian/critic-review-strings.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Texte (EN/DE) für „In der Notiz prüfen“: die Karten (`critic-review-panel`), der Schreibweg (`in-note-review`) und die Rückmeldung an die nächste Runde. Muster wie `change-review-strings`:
 *  `{ lang: "de", noNote: "…" }` ist ein Teil-Merge über dem Standard der Sprache; `list`, `refusal`, `proposal` und `feedback` werden je Eintrag zusammengeführt. */
import type { ProposalRefusal } from "../kit/critic-proposal";
import type { NoteFeedbackLabels, ReviewRefusal } from "../kit/critic-review";
import type { ReviewListStrings } from "./review-list";

export interface CriticReviewStrings {
  /** Titel der Ansicht und des Befehls. */
  title: string;
  command: string;
  list: ReviewListStrings;
  noNote: string;
  unknownAuthor: string;
  /** Der Name an eigenen Kommentaren, wenn das Plugin keinen reicht. */
  me: string;
  jumpNeedsEditing: string;
  /** Warum eine Entscheidung nicht geschrieben wurde. */
  refusal: Record<ReviewRefusal | "write-failed" | "snapshot-failed" | "bulk-stale", string>;
  commentTitle: string;
  replyTitle: string;
  commentPlaceholder: string;
  commentOk: string;
  cancel: string;
  bulkAcceptTitle: string;
  bulkRejectTitle: string;
  bulkMessage: string;
  bulkHint: string;
  /** Knopf über den Karten, solange offene Kommentare da sind und der Aufrufer überarbeiten kann. */
  revise: string;
  /** Hinweis beim ersten Tippen in eine Notiz mit offener Prüfung. */
  typingWarning: string;
  /** Erfolgsmeldung des Schreibwegs. */
  writtenAsMarks: (label: string) => string;
  /** Warum ein Vorschlag nicht als Markierungen in die Notiz geht (dann wird vor dem Schreiben geprüft). */
  proposal: Record<ProposalRefusal, string>;
  /** Grund, wenn der Aufrufer vor dem Schreiben keinen Stand sichert. */
  proposalUnsaved: string;
  feedback: NoteFeedbackLabels;
}

export type CriticReviewStringsOverride = Partial<Omit<CriticReviewStrings, "list" | "refusal" | "proposal" | "feedback">> & {
  lang?: "en" | "de";
  list?: Partial<ReviewListStrings>;
  refusal?: Partial<CriticReviewStrings["refusal"]>;
  proposal?: Partial<CriticReviewStrings["proposal"]>;
  feedback?: Partial<NoteFeedbackLabels>;
};

export const CRITIC_REVIEW_STRINGS_EN: CriticReviewStrings = {
  title: "Changes in the note",
  command: "Review the changes in this note",
  list: {
    accept: "Accept", reject: "Reject", comment: "Comment", reply: "Reply", resolve: "Resolve (removes it)", reopen: "Reopen", acceptAll: "Accept all", rejectAll: "Reject all",
    openCount: (n) => `${String(n)} open ${n === 1 ? "change" : "changes"}`,
    empty: "No changes to review in this note.", stale: "The text changed here; nothing is applied.", orphan: "Comment without a passage",
    kind: { insertion: "Insertion", deletion: "Deletion", substitution: "Replacement" },
  },
  noNote: "Open a note to review its changes.",
  unknownAuthor: "Unmarked",
  me: "Me",
  jumpNeedsEditing: "Switch the note to editing view to jump there.",
  refusal: {
    stale: "This passage changed in the meantime; nothing was written.",
    "not-found": "This entry is gone; nothing was written.",
    terminator: "This text contains a closing sign of the mark format; nothing was written.",
    "in-code": "Comments do not go into code; nothing was written.",
    "zone-broken": "The metadata block of this note is damaged; nothing was written.",
    "zone-unreadable": "The metadata block of this note cannot be read; nothing was written.",
    "write-failed": "Could not write the note.",
    "snapshot-failed": "Could not save a version first; nothing was written.",
    "bulk-stale": "The changes in this note are no longer the ones you saw; nothing was decided.",
  },
  commentTitle: "Comment",
  replyTitle: "Reply",
  commentPlaceholder: "Your comment",
  commentOk: "Save",
  cancel: "Cancel",
  bulkAcceptTitle: "Accept all changes?",
  bulkRejectTitle: "Reject all changes?",
  bulkMessage: "Every open change in this note is decided at once. Comments stay.",
  bulkHint: "A version of the note is saved first.",
  revise: "Revise with the comments",
  typingWarning: "This note still has changes to review. What you type stays unmarked.",
  writtenAsMarks: (label) => `Written to ${label} as marks. Decide each change in the note.`,
  proposal: {
    "not-markdown": "not a Markdown note",
    frontmatter: "the properties would change",
    "code-block": "a code block would change",
    "table-structure": "the structure of a table would change",
    "inside-existing-mark": "it touches a change that is still open",
    terminator: "the text contains a closing sign of the mark format",
    roundtrip: "the marks could not be built safely",
    "cuts-unit": "the selection cuts a link or code",
    "active-content": "it adds code, HTML or content that loads by itself",
    "hidden-text": "it changes hidden text (a %% comment)",
    stale: "the selection changed",
    "unknown-scope": "the place is unknown",
    "nothing-changed": "nothing differs",
    "open-marks": "the note still holds open changes; decide them first",
    "too-large": "the note is too long to mark each change",
    "mixed-eol": "the note mixes line ends",
  },
  proposalUnsaved: "no version is saved before writing",
  feedback: {
    heading: "Open comments in the note:",
    insertion: (t) => `on the new text “${t}”`,
    deletion: (t) => `on deleting “${t}”`,
    substitution: (a, b) => `on “${a}” → “${b}”`,
    highlight: (t) => `on “${t}”`,
    note: "general",
  },
};

export const CRITIC_REVIEW_STRINGS_DE: CriticReviewStrings = {
  title: "Änderungen in der Notiz",
  command: "Änderungen in dieser Notiz prüfen",
  list: {
    accept: "Annehmen", reject: "Ablehnen", comment: "Kommentar", reply: "Antworten", resolve: "Erledigt (entfernt)", reopen: "Wieder öffnen", acceptAll: "Alle annehmen", rejectAll: "Alle ablehnen",
    openCount: (n) => `${String(n)} offene ${n === 1 ? "Änderung" : "Änderungen"}`,
    empty: "In dieser Notiz ist nichts zu prüfen.", stale: "Der Text hat sich hier geändert; nichts wird angewandt.", orphan: "Kommentar ohne Stelle",
    kind: { insertion: "Einfügung", deletion: "Löschung", substitution: "Ersetzung" },
  },
  noNote: "Öffne eine Notiz, um ihre Änderungen zu prüfen.",
  unknownAuthor: "Ohne Angabe",
  me: "Ich",
  jumpNeedsEditing: "Zum Springen muss die Notiz im Bearbeitungsmodus sein.",
  refusal: {
    stale: "Die Stelle hat sich inzwischen geändert; nichts wurde geschrieben.",
    "not-found": "Diesen Eintrag gibt es nicht mehr; nichts wurde geschrieben.",
    terminator: "Der Text enthält ein Schlusszeichen des Markierungsformats; nichts wurde geschrieben.",
    "in-code": "Kommentare gehen nicht in Code; nichts wurde geschrieben.",
    "zone-broken": "Der Metadaten-Block der Notiz ist beschädigt; nichts wurde geschrieben.",
    "zone-unreadable": "Der Metadaten-Block der Notiz ist nicht lesbar; nichts wurde geschrieben.",
    "write-failed": "Die Notiz konnte nicht geschrieben werden.",
    "snapshot-failed": "Der Stand davor ließ sich nicht sichern; nichts wurde geschrieben.",
    "bulk-stale": "Die Änderungen der Notiz sind nicht mehr die, die du gesehen hast; nichts wurde entschieden.",
  },
  commentTitle: "Kommentar",
  replyTitle: "Antwort",
  commentPlaceholder: "Dein Kommentar",
  commentOk: "Speichern",
  cancel: "Abbrechen",
  bulkAcceptTitle: "Alle Änderungen annehmen?",
  bulkRejectTitle: "Alle Änderungen ablehnen?",
  bulkMessage: "Jede offene Änderung dieser Notiz wird auf einmal entschieden. Kommentare bleiben.",
  bulkHint: "Vorher wird ein Stand der Notiz gesichert.",
  revise: "Mit den Kommentaren überarbeiten",
  typingWarning: "Diese Notiz hat noch offene Änderungen. Was du tippst, bleibt unmarkiert.",
  writtenAsMarks: (label) => `Als Markierungen in ${label} geschrieben. Entscheide jede Änderung in der Notiz.`,
  proposal: {
    "not-markdown": "keine Markdown-Notiz",
    frontmatter: "die Eigenschaften würden sich ändern",
    "code-block": "ein Codeblock würde sich ändern",
    "table-structure": "der Aufbau einer Tabelle würde sich ändern",
    "inside-existing-mark": "es berührt eine noch offene Änderung",
    terminator: "der Text enthält ein Schlusszeichen des Markierungsformats",
    roundtrip: "die Markierungen ließen sich nicht sicher bauen",
    "cuts-unit": "die Markierung schneidet einen Link oder Code an",
    "active-content": "es kämen Code, HTML oder selbst ladende Inhalte dazu",
    "hidden-text": "es ändert unsichtbaren Text (einen %%-Kommentar)",
    stale: "die markierte Stelle hat sich geändert",
    "unknown-scope": "die Stelle ist unbekannt",
    "nothing-changed": "nichts weicht ab",
    "open-marks": "die Notiz hat noch offene Änderungen; entscheide sie zuerst",
    "too-large": "die Notiz ist zu lang, um jede Änderung einzeln zu markieren",
    "mixed-eol": "die Notiz mischt Zeilenenden",
  },
  proposalUnsaved: "vor dem Schreiben wird kein Stand gesichert",
  feedback: {
    heading: "Offene Kommentare in der Notiz:",
    insertion: (t) => `zum neuen Text „${t}“`,
    deletion: (t) => `zum Löschen von „${t}“`,
    substitution: (a, b) => `zu „${a}“ → „${b}“`,
    highlight: (t) => `zu „${t}“`,
    note: "allgemein",
  },
};

export function resolveCriticReviewStrings(override?: CriticReviewStringsOverride): CriticReviewStrings {
  const base = override?.lang === "de" ? CRITIC_REVIEW_STRINGS_DE : CRITIC_REVIEW_STRINGS_EN;
  if (!override) return base;
  const { lang: _lang, list, refusal, proposal, feedback, ...rest } = override;
  return { ...base, ...rest, list: { ...base.list, ...list }, refusal: { ...base.refusal, ...refusal }, proposal: { ...base.proposal, ...proposal }, feedback: { ...base.feedback, ...feedback } };
}
