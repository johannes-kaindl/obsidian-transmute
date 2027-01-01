// vendored from obsidian-kit@0.178.0, src/obsidian/critic-review-panel.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// „In der Notiz prüfen“ (Welle 42, K-C, Design Runde A, F4 und F6): eine Karte je CriticMarkup-Änderung und je Kommentarfaden der aktiven Notiz, jede einzeln annehmen, ablehnen, kommentieren.
//
// Herkunft: diachronic `src/obsidian/review-panel.ts` (ins Kit gezogen unter `src/apps/diachronic/`, in Welle 42 zum Baustein gehoben; die App benutzt ihn selbst). Der Kern (Marken lesen,
// entscheiden, kommentieren, antworten, erledigen) ist code-kit `critic-review`, die Karten sind `review-list`. Was Diachronic vom Aufrufer braucht, kommt als Option herein.
//
// - **Die Notiz gehört dem Aufrufer.** Gelesen und geschrieben wird über `CriticReviewSource`; `noteReviewSource` ist die Vorgabe für ein Plugin: geschrieben wird in einem Zug über `editAtomic`
//   (offener Quell-Editor: ein Strg+Z je Entscheidung; sonst `vault.process`). **Ohne Editor gibt es kein Strg+Z, deshalb sichert die Vorgabe vorher einen Stand** (`snapshotFile`).
// - **Vor „Alle annehmen/ablehnen“** wird gefragt und ein Stand gesichert (`beforeBulk`); scheitert er, wird nichts geschrieben.
// - **Veraltet wird abgelehnt:** jede Entscheidung trägt den Rohtext der Stelle, die der Nutzer gesehen hat (`critic-review`).
// - **Was aus eigenem und angenommenem Text neu zusammenkommt, bleibt Text** (`pure/quiet-decision`), im selben Schreibzug. „Alle ablehnen“ ergibt Zeichen für Zeichen die alte Notiz.
// - **Fremder Inhalt:** Notiztext und Kommentare erscheinen nur als Text (`review-list`, `redline` über `textContent`), nie als gerendertes Markdown.
// - **Neu zeichnen** ist Sache des Aufrufers (`refresh` bei Dateiwechsel und Änderung); `critic-review-view` verdrahtet das samt Editor-Marken und Warnung beim Tippen.

import { Notice, type App, type Editor, type TFile } from "obsidian";
import { criticReview, isForeignReviewId, reviewAuthorSlot, type CriticReview, type ReviewEdit, type ReviewModel, type ReviewPlace } from "../kit/critic-review";
import { editConfirmed } from "../kit/edit-confirmed";
import { NoteBusyError, NoteFieldRevertError, NoteNotUtf8Error, readNoteText, sameNoteText } from "../kit/note-edit";
import { quietDecisions } from "../kit/quiet-decision";
import { confirmAction } from "./confirm";
import { NoteNotSavedError } from "./edit-note";
import { resolveCriticReviewStrings, type CriticReviewStrings, type CriticReviewStringsOverride } from "./critic-review-strings";
import { snapshotFile } from "./file-snapshot";
import type { HubPanel } from "./hub";
import { mainMarkdownView } from "./main-markdown-view";
import { promptText } from "./prompt-text";
import { buildReviewList, type ReviewAction } from "./review-list";
import { obsidianWritePorts, sourceEditor } from "./write-ports";
import { errorMessage } from "../kit/error-message";

const DEFAULT_RADIUS = 40;

/** `ok: true` heißt: Die Änderung steht auf der Platte. `message` ist ein fertiger Satz in der Sprache des Plugins, mit dem Namen der Notiz; fehlt er, gehört der Text zu `reason` dem Aufrufer (`refusal`).
 *  `busy`: Obsidian lädt oder sichert die Notiz noch, nichts geschrieben. `unsaved`: Die Änderung ist geschrieben, aber nicht nachweislich gesichert; ein zweiter Versuch trüge sie womöglich doppelt ein. */
export type CriticWriteResult = { ok: true } | { ok: false; reason: string; message?: string };

/** Die Notiz, die geprüft wird. */
export interface CriticReviewSource {
  path: string;
  read(): Promise<string>;
  /** Schreibt das Ergebnis von `transform` in einem Zug; eine Ablehnung schreibt nichts und kommt als `reason` zurück. */
  write(transform: (text: string) => ReviewEdit): Promise<CriticWriteResult>;
  /** Markiert die Spanne im Editor; `false`, wenn das nicht geht (Leseansicht). */
  jump(from: number, to: number): boolean;
}

/** Die Vorgabe-Quelle für eine Notiz im Vault (Regeln im Dateikopf). */
export function noteReviewSource(app: App, file: TFile, opts: { pluginId: string }): CriticReviewSource {
  const ports = obsidianWritePorts(app);
  const path = file.path;
  return {
    path,
    read: () => readNoteText(ports, path),
    async write(transform) {
      let expected: string | null = null;
      for (;;) {
        // Erst warten, dann nach dem Editor fragen: Mitten im Notizwechsel steht er noch da und ist gleich darauf fort.
        let seen: string;
        try { seen = await readNoteText(ports, path); } catch (error) { if (error instanceof NoteBusyError) return { ok: false, reason: "busy", message: error.message }; throw error; }
        if (expected === null && ports.editorFor(path) === null) {
          // Kein Editor, kein Strg+Z: erst der Stand, und geschrieben wird nur über genau diesem Stand.
          const probe = transform(seen);
          if (!probe.ok) return probe;
          if (probe.text === seen) return { ok: true };
          const saved = await snapshotFile(app, { pluginId: opts.pluginId, path, content: seen });
          if (!saved.ok) return { ok: false, reason: "snapshot-failed" };
          expected = seen;
        }
        const r = await editConfirmed<string | null>(ports, path, (current) => {
          if (expected !== null && !sameNoteText(current, expected)) return { outcome: "stale", next: null };
          if (expected === null && ports.editorFor(path) === null) return { outcome: "unsecured", next: null };
          const edit = transform(current);
          return edit.ok ? { outcome: null, next: edit.text } : { outcome: edit.reason, next: null };
        });
        if (r.kind === "error") {
          const told = r.error instanceof NoteBusyError || r.error instanceof NoteNotUtf8Error || r.error instanceof NoteFieldRevertError;
          return { ok: false, reason: r.reason === "busy" ? "busy" : "write-failed", ...(told ? { message: errorMessage(r.error) } : {}) };
        }
        // Der Editor ging während des Wartens zu: noch einmal, diesmal mit Stand.
        if (r.outcome === "unsecured") continue;
        if (r.outcome !== null) return { ok: false, reason: r.outcome };
        return r.persisted ? { ok: true } : { ok: false, reason: "unsaved", message: new NoteNotSavedError(path).message };
      }
    },
    jump(from, to) {
      const editor = mainSourceEditor(app, path);
      if (editor === null) return false;
      const a = editor.offsetToPos(from);
      const b = editor.offsetToPos(to);
      editor.setSelection(a, b);
      editor.scrollIntoView({ from: a, to: b }, true);
      return true;
    },
  };
}

/** Der Quell-Editor der Notiz: erst die Ansicht, die der Nutzer meint, sonst irgendein Blatt im Quellmodus. */
function mainSourceEditor(app: App, path: string): Editor | null {
  const main = mainMarkdownView(app, { firstLeaf: true });
  if (main && main.file.path === path && main.editor) return main.editor;
  return sourceEditor(app, path);
}

/** Warum eine Notiz hier nicht geprüft werden kann, mit einem möglichen Ausweg. */
export interface CriticReviewGate { message: string; action?: { label: string; run: () => Promise<unknown> } }

export interface CriticReviewPanelOptions<Id extends string = string> {
  id: Id;
  icon?: string;
  label: () => string;
  /** Die Notiz, an der gearbeitet wird, oder `null`. */
  source: () => CriticReviewSource | null;
  /** Der Kern mit seiner Ablage; Vorgabe: nur Marken, kein Metadaten-Block, und jede Entscheidung geht durch `quietDecisions`. Wer einen eigenen Kern mitgibt, legt die Hülle
   *  selbst darum, wenn die Änderungen aus fremdem Text stammen (Modell, Dokument); Diachronic holt eigene Fassungen zurück und braucht sie nicht. */
  review?: CriticReview;
  /** Wird bei jedem Neuzeichnen gelesen (Sprachwechsel). */
  strings: () => CriticReviewStrings;
  /** Der Name für Kommentare; `null` bricht ab (der Aufrufer sagt, warum). */
  author: () => string | null;
  /** Fragt den Text eines Kommentars; `null` heißt Abbruch. */
  /** `initial`: der zuletzt getippte Text, wenn die Notiz das Schreiben abgelehnt hat (Welle 47); er gehört ins Feld, damit er nicht verloren geht. */
  askComment: (kind: "comment" | "reply", initial?: string) => Promise<string | null>;
  confirmBulk: (decision: "accept" | "reject") => Promise<boolean>;
  /** Sichert den Stand vor „Alle annehmen/ablehnen“; `false` oder ein Wurf schreibt nichts. */
  beforeBulk: (source: CriticReviewSource, text: string, author: string) => Promise<boolean>;
  gate?: (text: string, source: CriticReviewSource) => CriticReviewGate | null;
  /** Die Runde eines neuen Kommentars (Ablagen mit Metadaten). */
  round?: (text: string) => number;
  when?: (iso: string) => string;
  colorByAuthor?: () => boolean;
  /** Farbplätze je Autor für diese Notiz; Vorgabe: ein stabiler Wert aus dem Namen. */
  slots?: (text: string) => (author: string) => number;
  /** Zeichen Umfeld je Seite auf einer Karte. */
  radius?: number;
  now?: () => Date;
  newId?: () => string;
  /** Eigene Klassen; Vorgabe `okit-critic-review` und `okit-critic-review-empty`. */
  cls?: { root: string; empty: string };
  /** Ein Knopf über den Karten, solange offene Kommentare da sind: der Aufrufer überarbeitet die Notiz mit ihnen (`feedbackFromNote`, dann `markRevision`). */
  revise?: (source: CriticReviewSource, text: string) => void | Promise<void>;
}

/** Tab oder Ansicht „Änderungen in der Notiz“. */
export class CriticReviewPanel<Id extends string = string> implements HubPanel<Id> {
  readonly id: Id;
  readonly icon: string;
  get label(): string { return this.opts.label(); }

  private root: HTMLElement | null = null;
  private seq = 0;
  private places = new Map<string, ReviewPlace>();
  private bodyStart = 0;
  /** Die offenen Änderungen, wie sie zuletzt als Karten gezeichnet wurden (Rohtext in Textreihenfolge). */
  private shownChanges = "";
  private focusId: string | null = null;
  private readonly review: CriticReview;
  private ids = 0;

  constructor(protected readonly opts: CriticReviewPanelOptions<Id>) {
    this.id = opts.id;
    this.icon = opts.icon ?? "check-check";
    this.review = opts.review ?? quietDecisions(criticReview());
  }

  mount(container: HTMLElement): void {
    this.root = container.createDiv({ cls: this.opts.cls?.root ?? "okit-critic-review" });
  }

  onShow(): Promise<void> { return this.refresh(); }
  onFileOpen(): void { void this.refresh(); }
  destroy(): void { this.seq++; this.root = null; }

  /** Hebt die Karte hervor, etwa nach einem Klick auf eine Marke im Editor. */
  highlight(id: string): void {
    this.focusId = id;
    if (!this.root) return;
    const card = Array.from(this.root.querySelectorAll<HTMLElement>(".okit-review-card")).find((c) => c.getAttribute("data-id") === id);
    if (!card) return;
    this.root.querySelectorAll<HTMLElement>(".is-focused").forEach((c) => { c.removeClass("is-focused"); });
    card.addClass("is-focused");
    if (typeof card.scrollIntoView === "function") card.scrollIntoView({ block: "nearest" });
  }

  /** Die Karte, die zu einer Stelle (Offset im ganzen Text) gehört. */
  idAt(offset: number): string | null {
    const at = offset - this.bodyStart;
    for (const [id, p] of this.places) if (at >= p.start && at < p.end) return id;
    return null;
  }

  private empty(text: string, action?: { label: string; run: () => void }): void {
    if (!this.root) return;
    this.root.empty();
    this.places.clear();
    const box = this.root.createDiv({ cls: `${this.opts.cls?.empty ?? "okit-critic-review-empty"} pane-empty` });
    box.createDiv({ text });
    if (action) box.createEl("button", { cls: "mod-cta", text: action.label, attr: { type: "button" } }).addEventListener("click", action.run);
  }

  async refresh(): Promise<void> {
    const token = ++this.seq;
    if (!this.root) return;
    const strings = this.opts.strings();
    const source = this.opts.source();
    if (!source) { this.empty(strings.noNote); return; }
    let text: string;
    try { text = await source.read(); } catch (error) { if (token === this.seq) this.empty(errorMessage(error)); return; }
    if (token !== this.seq || !this.root) return;
    const gate = this.opts.gate?.(text, source) ?? null;
    if (gate) {
      const action = gate.action;
      this.empty(gate.message, action ? { label: action.label, run: () => { void action.run().then(() => this.refresh()); } } : undefined);
      return;
    }
    const model = this.review.readReview(text);
    if ("error" in model) { this.empty(strings.refusal[model.error]); return; }
    this.index(model, text);
    const colorByAuthor = this.opts.colorByAuthor?.() === true;
    const items = this.review.toReviewCards(model, text, {
      radius: this.opts.radius ?? DEFAULT_RADIUS,
      when: this.opts.when ?? ((iso) => iso.slice(0, 10)),
      colorByAuthor,
      slotOf: this.opts.slots?.(text) ?? ((a) => reviewAuthorSlot(a)),
      unknownAuthor: strings.unknownAuthor,
    });
    this.root.empty();
    this.buildRevise(this.root, strings, source, text);
    buildReviewList(this.root, {
      items, strings: strings.list, colorByAuthor,
      onAction: (action, id) => this.act(action, id, source),
      onBulk: (action) => this.bulk(action === "accept-all" ? "accept" : "reject", source),
      onError: (err) => { new Notice(errorMessage(err)); },
    });
    if (this.focusId) this.highlight(this.focusId);
  }

  private buildRevise(root: HTMLElement, strings: CriticReviewStrings, source: CriticReviewSource, text: string): void {
    const revise = this.opts.revise;
    if (!revise) return;
    const feedback = this.review.feedbackFromNote(text, { unknownAuthor: strings.unknownAuthor });
    if (!feedback.ok || feedback.items.length === 0) return;
    const btn = root.createEl("button", { cls: "okit-critic-review-revise", text: strings.revise, attr: { type: "button" } });
    btn.addEventListener("click", () => {
      btn.disabled = true;
      void Promise.resolve().then(() => revise(source, text)).catch((e: unknown) => { new Notice(errorMessage(e)); }).finally(() => { btn.disabled = false; void this.refresh(); });
    });
  }

  private index(model: ReviewModel, text: string): void {
    this.bodyStart = model.bodyStart;
    this.places = this.review.places(model, text);
    this.shownChanges = this.changesOf(text);
  }

  private changesOf(text: string): string {
    const model = this.review.readReview(text);
    return "error" in model ? model.error : JSON.stringify(model.marks.map((m) => text.slice(model.bodyStart + m.mark.start, model.bodyStart + m.mark.end)));
  }

  /** `false`: nichts geschrieben, ein neuer Versuch ist sinnvoll. */
  private async apply(source: CriticReviewSource, edit: (text: string) => ReviewEdit): Promise<boolean> {
    const out = await source.write(edit);
    if (!out.ok) {
      const refusal = this.opts.strings().refusal as Record<string, string | undefined>;
      new Notice(out.message ?? refusal[out.reason] ?? out.reason);
    }
    await this.refresh();
    return out.ok || out.reason === "unsaved";
  }

  private commentInput(author: string, body: string, text: string): { author: string; time: string; round: number; body: string; newId: () => string } {
    return { author, time: this.now().toISOString(), round: this.opts.round?.(text) ?? 1, body, newId: this.newId };
  }

  private now(): Date { return this.opts.now?.() ?? new Date(); }
  private readonly newId = (): string => this.opts.newId?.() ?? `r${Date.now().toString(36)}-${String(++this.ids)}`;

  /** Die Stelle nach neuem Lesen; `null`: nicht eindeutig wiederzuerkennen, dann wird nicht geschrieben. `before` ist die Zahl der Stellen mit diesem Rohtext vor der Frage: ist sie eine andere, ist eine verschwunden oder dazugekommen
   *  und die verbliebene womöglich die falsche. Bei mehreren gleichen zählt nur die unverschobene. */
  private relocate(id: string, old: ReviewPlace | undefined, before: number): { id: string; place: ReviewPlace | undefined } | null {
    if (!old || old.entry) return { id, place: this.places.get(id) ?? old };
    const hits = [...this.places].filter(([, p]) => p.raw === old.raw);
    if (hits.length !== before) return null;
    if (before === 1) return hits[0] ? { id: hits[0][0], place: hits[0][1] } : null;
    const same = this.places.get(id);
    return same && same.raw === old.raw && same.start === old.start ? { id, place: same } : null;
  }

  private async act(action: ReviewAction, id: string, source: CriticReviewSource): Promise<void> {
    const place = this.places.get(id);
    const bodyStart = this.bodyStart;
    // Eine Position als Kennung altert: dann muss der Rohtext der Stelle noch stimmen.
    const expectOf = (): { expect?: string } => (isForeignReviewId(id) && place ? { expect: place.raw } : {});
    switch (action) {
      case "accept":
      case "reject": {
        if (!place) return;
        await this.apply(source, (text) => this.review.decide(text, id, place.raw, action));
        return;
      }
      case "jump": {
        if (!place) return;
        if (!source.jump(bodyStart + place.start, bodyStart + place.end)) new Notice(this.opts.strings().jumpNeedsEditing);
        return;
      }
      case "comment":
      case "reply": {
        const author = this.opts.author();
        if (author === null) return;
        // Lehnt die Notiz ab, kommt die Frage mit dem getippten Text wieder: er bleibt kopierbar und lässt sich erneut schicken; Abbrechen beendet.
        let draft = "";
        const before = [...this.places.values()].filter((p) => p.raw === place?.raw).length;
        for (;;) {
          const body = await this.opts.askComment(action, draft);
          if (body === null || body.trim() === "") return;
          draft = body;
          let current: string;
          try { current = await source.read(); } catch (error) { new Notice(errorMessage(error)); continue; }
          // Während der Frage kann sich die Notiz geändert haben: Stellen neu lesen, sonst zählt jede Runde die veraltete Position.
          await this.refresh();
          const now = this.relocate(id, place, before);
          if (!now) {
            new Notice((this.opts.strings().refusal as Record<string, string | undefined>).stale ?? "stale");
            continue;
          }
          const input = this.commentInput(author, body, current);
          const onSpan = now.place && !now.place.entry ? now.place : null;
          const at = onSpan ? { start: this.bodyStart + onSpan.start, end: this.bodyStart + onSpan.end } : { entryId: now.id };
          const expect = isForeignReviewId(now.id) && now.place ? { expect: now.place.raw } : {};
          const written = action === "reply"
            ? await this.apply(source, (text) => this.review.reply(text, now.id, { ...input, ...expect }))
            : await this.apply(source, (text) => this.review.addComment(text, at, onSpan ? { ...input, expect: onSpan.raw } : input));
          if (written) return;
        }
      }
      case "resolve":
      case "reopen": {
        // Ein fremder Faden hat keinen Eintrag: „Erledigt“ legt ihn an (Ablage mit Metadaten) und braucht dafür Zeit, Runde und Kennungen.
        const text = await source.read();
        const input = { time: this.now().toISOString(), round: this.opts.round?.(text) ?? 1, newId: this.newId, unknownAuthor: this.opts.strings().unknownAuthor, ...expectOf() };
        await this.apply(source, (t) => this.review.setResolved(t, id, action === "resolve", input));
        return;
      }
    }
  }

  private async bulk(decision: "accept" | "reject", source: CriticReviewSource): Promise<void> {
    // Entschieden wird nur, was beim Klick als Karte dastand; die Rückfrage dauert, und ein Neuzeichnen darunter ändert den Maßstab nicht (Review K-C, Befund 3).
    const seen = this.shownChanges;
    const author = this.opts.author();
    if (author === null) return;
    if (!(await this.opts.confirmBulk(decision))) return;
    // Erst der Stand, dann die Entscheidung: bricht das Schreiben ab, bleibt der Text im Stand.
    const current = await source.read();
    if (this.changesOf(current) !== seen) {
      new Notice(this.opts.strings().refusal["bulk-stale"]);
      await this.refresh();
      return;
    }
    if (!(await this.opts.beforeBulk(source, current, author))) return;
    await this.apply(source, (text) => (this.changesOf(text) !== seen ? { ok: false, reason: "stale" } : this.review.decideAll(text, decision)));
  }
}

export interface DefaultCriticReviewOptions {
  /** Kennung des Plugins für die Stände. */
  pluginId: string;
  strings?: CriticReviewStringsOverride | (() => CriticReviewStringsOverride);
  /** Name an Kommentaren; Vorgabe „Ich“ bzw. „Me“. */
  author?: () => string | null;
  colorByAuthor?: () => boolean;
  review?: CriticReview;
  revise?: CriticReviewPanelOptions["revise"];
}

/** Die Optionen eines Plugins ohne eigene Wünsche: aktive Notiz, Kit-Dialoge, Stände über `file-snapshot`. */
export function criticReviewDefaults(app: App, o: DefaultCriticReviewOptions): CriticReviewPanelOptions<"critic-review"> {
  const strings = (): CriticReviewStrings => resolveCriticReviewStrings(typeof o.strings === "function" ? o.strings() : o.strings);
  return {
    id: "critic-review",
    label: () => strings().title,
    source: () => {
      const main = mainMarkdownView(app);
      return main ? noteReviewSource(app, main.file, { pluginId: o.pluginId }) : null;
    },
    strings,
    author: o.author ?? (() => strings().me),
    askComment: (kind, initial) => {
      const s = strings();
      return promptText(app, { initial, title: kind === "reply" ? s.replyTitle : s.commentTitle, placeholder: s.commentPlaceholder, okLabel: s.commentOk, cancelLabel: s.cancel, multiline: true });
    },
    confirmBulk: (decision) => {
      const s = strings();
      return confirmAction(app, {
        title: decision === "accept" ? s.bulkAcceptTitle : s.bulkRejectTitle, message: [s.bulkMessage, s.bulkHint],
        confirmLabel: decision === "accept" ? s.list.acceptAll : s.list.rejectAll, cancelLabel: s.cancel, warning: true,
      });
    },
    beforeBulk: async (source, text) => {
      const saved = await snapshotFile(app, { pluginId: o.pluginId, path: source.path, content: text });
      if (!saved.ok) new Notice(strings().refusal["snapshot-failed"]);
      return saved.ok;
    },
    ...(o.colorByAuthor ? { colorByAuthor: o.colorByAuthor } : {}),
    ...(o.review ? { review: o.review } : {}),
    ...(o.revise ? { revise: o.revise } : {}),
  };
}

/** Gehört in die `styles.css` des Consumers, zusammen mit `REVIEW_LIST_CSS` und `REDLINE_CSS`. Nur Theme-Variablen. */
export const CRITIC_REVIEW_CSS = `
.okit-critic-review {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
}

.okit-critic-review-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--size-4-2);
  padding: var(--size-4-4);
  text-align: center;
  color: var(--text-muted);
}

.okit-critic-review-revise {
  min-height: var(--input-height);
}

.okit-critic-review .okit-review-card.is-focused {
  box-shadow: 0 0 0 2px var(--interactive-accent);
}
`;
