// vendored from obsidian-kit@0.173.0, src/apps/transmute/obsidian/vault-render.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { t, tn } from "../../../kit/i18n";
import { clipContext } from "../../../kit/clip-context";
import type { FileFilter } from "../../../kit/file-filter";
import type { FileHits } from "../../../kit/file-run";
import { countSelected, fileCheckState } from "../../../kit/hit-selection";
import { canAbort, type RunPhase, type RunState } from "../core/vault/state";
import { summarizeList } from "../../../kit/list-summary";
import { makeActivatable } from "../../../kit-obsidian/activatable";

type El = HTMLElement;

export type VaultScopeModel = {
  filter: FileFilter;
  candidates: number;
  total: number;
  /** Vorschlaege fuer die Vervollstaendigung — aus dem Vault, nicht geraten. */
  folders: string[];
  tags: string[];
  /**
   * Gibt es ueberhaupt eine Regel, die man anwenden koennte?
   *
   * Steht im Modell und nicht im Panel-Zustand, weil es **abgeleitet** ist: die Wahrheit
   * liegt in der Session (`activeVersion`), und genau die prueft `computeVaultPreview`.
   * Wer den Knopf an einer zweiten, eigenen Bedingung freigibt, baut die Divergenz ein,
   * die dieses Feld beseitigt.
   */
  hasRule: boolean;
};

export type VaultScopeHandlers = {
  onFilter(patch: Partial<FileFilter>): void;
  onComputePreview(): void;
};

function suggestions(row: El, options: string[]): void {
  if (options.length === 0) return;
  const list = row.createEl("datalist");
  for (const option of options) list.createEl("option", { value: option });
}

function textRow(
  parent: El, labelKey: string, cls: string, value: string, options: string[],
  onChange: (value: string) => void,
): void {
  const row = parent.createDiv({ cls: "transmute-filter-row" });
  row.createEl("label", { text: t(labelKey) });
  const input = row.createEl("input", { cls, type: "text", value });
  suggestions(row, options);
  input.onchange = (): void => onChange(input.value.trim());
}

export function renderScopeBlock(
  parent: El,
  model: VaultScopeModel,
  handlers: VaultScopeHandlers,
): void {
  const block = parent.createDiv({ cls: "transmute-scope-block" });

  textRow(block, "view.folder", "transmute-folder", model.filter.folder ?? "", model.folders,
    (value) => handlers.onFilter({ folder: value === "" ? null : value }));

  const sub = block.createDiv({ cls: "transmute-subfolders" });
  const box = sub.createEl("input", { type: "checkbox" });
  box.checked = model.filter.includeSubfolders;
  sub.createEl("label", { text: t("view.includeSubfolders") });
  box.onchange = (): void => handlers.onFilter({ includeSubfolders: box.checked });

  textRow(block, "view.tag", "transmute-tag", model.filter.tag ?? "", model.tags,
    (value) => handlers.onFilter({ tag: value === "" ? null : value }));

  const fieldRow = block.createDiv({ cls: "transmute-filter-row" });
  fieldRow.createEl("label", { text: t("view.field") });
  const key = fieldRow.createEl("input", {
    cls: "transmute-field-key", type: "text", value: model.filter.field?.key ?? "",
  });
  const val = fieldRow.createEl("input", {
    cls: "transmute-field-value", type: "text", value: model.filter.field?.value ?? "",
  });
  // Ohne Schluessel gibt es kein Feld — ein Wert allein ist keine Bedingung.
  const pushField = (): void => {
    const k = key.value.trim();
    handlers.onFilter({ field: k === "" ? null : { key: k, value: val.value.trim() } });
  };
  key.onchange = pushField;
  val.onchange = pushField;

  const count = block.createDiv({ cls: "transmute-candidates" });
  const btn = block.createEl("button", { cls: "transmute-compute", text: t("view.computePreview"), attr: { type: "button" } });
  paintScopeStatus(count, btn, model);
  btn.onclick = (): void => handlers.onComputePreview();
}

function paintScopeStatus(count: El, btn: HTMLButtonElement, model: VaultScopeModel): void {
  const empty = model.candidates === 0;
  count.setText(empty ? t("view.noCandidates") : t("view.candidates", String(model.candidates), String(model.total)));
  // Zwei Bedingungen, nicht eine. Bis zum 2026-09-02 sperrte nur `empty` — der Knopf war damit im ganzen Vault ohne Regel aktiv, und die Vorschau kehrte still zurueck:
  // kein Lauf, keine Zeile, keine Meldung, kein Konsolenfehler.
  btn.disabled = empty || !model.hasRule;
}

/** Zieht Kandidatenzahl und Vorschau-Knopf eines gezeichneten Blocks nach, ohne die Filterfelder anzufassen (ein Feld mit Fokus darf nicht ersetzt werden). */
export function updateScopeStatus(parent: El, model: VaultScopeModel): void {
  const count = parent.querySelector<HTMLElement>(".transmute-candidates");
  const btn = parent.querySelector<HTMLButtonElement>(".transmute-compute");
  if (count !== null && btn !== null) paintScopeStatus(count, btn, model);
}

export type VaultListModel = {
  files: FileHits[];
  /** Welche Dateien aufgeklappt sind. Gehoert ins Modell, nicht ins DOM — ein Teil-Draw
   *  wuerde den Zustand sonst bei jedem Haekchen verlieren. */
  expanded: Set<string>;
  totalHits: number;
};

export type VaultListHandlers = {
  onToggleFile(path: string): void;
  onToggleHit(path: string, index: number): void;
  onExpand(path: string): void;
  onSetAll(value: boolean): void;
};

export function renderVaultList(
  parent: El,
  model: VaultListModel,
  handlers: VaultListHandlers,
): void {
  const counted = countSelected(model.files);
  const head = parent.createDiv({ cls: "transmute-list-head" });
  head.createSpan({
    cls: "transmute-affected",
    text: t("view.affected", String(counted.files), String(counted.hits)),
  });
  const all = head.createEl("button", { text: t("view.selectAll") });
  all.onclick = (): void => handlers.onSetAll(true);
  const none = head.createEl("button", { text: t("view.selectNone") });
  none.onclick = (): void => handlers.onSetAll(false);

  const list = parent.createDiv({ cls: "transmute-file-list" });
  for (const file of model.files) {
    const row = list.createDiv({ cls: "transmute-file-row" });

    const box = row.createEl("input", { cls: "transmute-file-check", type: "checkbox" });
    const state = fileCheckState(file);
    box.checked = state === "all";
    box.indeterminate = state === "some";
    box.disabled = !file.complete;
    box.onchange = (): void => handlers.onToggleFile(file.path);

    const name = row.createSpan({ cls: "transmute-file-name", text: file.path });
    makeActivatable(name, (e) => {
      handlers.onExpand(file.path);
      // Der Aufrufer zeichnet synchron neu; per Tastatur gehört der Fokus auf den neuen Dateinamen, sonst fällt er auf den Body.
      if (e.type !== "keydown") return;
      Array.from(parent.querySelectorAll<HTMLElement>(".transmute-file-name")).find((n) => n.textContent === file.path)?.focus();
    });
    name.setAttribute("aria-expanded", String(model.expanded.has(file.path)));
    row.createSpan({ cls: "transmute-file-count", text: String(file.hits.length) });

    if (!model.expanded.has(file.path)) continue;

    const hits = list.createDiv({ cls: "transmute-file-hits" });
    file.hits.forEach((hit, index) => {
      const hitRow = hits.createDiv({ cls: "transmute-hit-row" });
      const hitBox = hitRow.createEl("input", { cls: "transmute-hit-check", type: "checkbox" });
      hitBox.checked = file.selected[index] === true;
      hitBox.disabled = !file.complete;
      hitBox.onchange = (): void => handlers.onToggleHit(file.path, index);
      hitRow.createSpan({ cls: "transmute-hit-line", text: t("view.line", String(hit.line + 1)) });
      // Gekürzt wie in der Notizliste: bei einem Muster über Zeilen ist `before` die ganze Notiz.
      const { lead, lag } = clipContext(hit.before, hit.start - hit.lineStart, hit.end - hit.lineStart);
      hitRow.createDiv({ cls: "transmute-hit-before", text: lead + hit.matched + lag });
      hitRow.createDiv({ cls: "transmute-hit-after", text: lead + hit.replacement + lag });
    });
  }
}

const PHASE_KEY: Record<RunPhase, string> = {
  reading: "view.scanning",
  matching: "view.scanning",
  writing: "view.writing",
};

/** `onAbort` fehlt im Auftrags-Fenster: dort bricht der Knopf des Rahmens ab. */
export function renderRunState(parent: El, state: RunState, onAbort?: () => void): void {
  if (state.status !== "running") return;
  const box = parent.createDiv({ cls: "transmute-run" });
  box.createSpan({
    cls: "transmute-run-line",
    text: t(PHASE_KEY[state.phase], String(state.done), String(state.total)),
  });
  if (onAbort === undefined || !canAbort(state)) return;
  const btn = box.createEl("button", { cls: "transmute-abort", text: t("view.cancel") });
  btn.onclick = (): void => onAbort();
}

export type VaultOutcome = {
  applied: { files: number; hits: number; snapshotDir: string } | null;
  skippedChanged: string[];
  /** Kein UTF-8-Text: nicht gesichert, nicht geschrieben. Die Zeile nennt die Dateien. */
  notText?: string[];
  unreadable: string[];
  /** Zu gross, um vollstaendig gemessen zu werden — bewusst nicht geschrieben. */
  incomplete: string[];
};

export function renderVaultOutcome(parent: El, outcome: VaultOutcome, onUndo: () => void): void {
  if (outcome.applied !== null) {
    const box = parent.createDiv({ cls: "transmute-vault-outcome" });
    box.createDiv({
      cls: "transmute-applied",
      text: t("view.appliedVault", String(outcome.applied.hits), String(outcome.applied.files)),
    });
    box.createDiv({ cls: "transmute-snapshot", text: t("view.snapshotAt", outcome.applied.snapshotDir) });
    const undo = box.createEl("button", { cls: "transmute-undo", text: t("view.undo") });
    undo.onclick = (): void => onUndo();
  }

  // Jeder Grund bekommt seine eigene Zeile: „uebersprungen" ohne Grund ist eine Meldung,
  // die den Nutzer ratlos zuruecklaesst.
  const notes: [readonly string[], string, SkippedKey][] = [
    [outcome.skippedChanged, "transmute-skipped-changed", "view.skippedChanged"],
    [outcome.unreadable, "transmute-skipped-unreadable", "view.skippedUnreadable"],
    [outcome.incomplete, "transmute-skipped-incomplete", "view.skippedIncomplete"],
    [outcome.notText ?? [], "transmute-skipped-not-text", "view.skippedNotText"],
  ];
  for (const [paths, cls, key] of notes) {
    if (paths.length > 0) parent.createDiv({ cls, text: skippedMessage(key, paths) });
  }
}

type SkippedKey = "view.skippedChanged" | "view.skippedUnreadable" | "view.skippedIncomplete" | "view.skippedNotText";

/** Übersprungene Notizen: die Zahl und die ersten fünf beim Namen. */
export function skippedMessage(key: SkippedKey, paths: readonly string[]): string {
  const { shown, rest } = summarizeList(paths, 5);
  return tn(key, paths.length, rest > 0 ? `${shown.join(", ")} … (+${rest})` : shown.join(", "));
}

/** Alles, was unterhalb der Regel gezeichnet wird: Fortschritt, Liste, Ergebnis. */
export type VaultBodyModel = VaultListModel & {
  /** Die Vorschau zur aktiven Regel ist noch nicht gerechnet: statt „0 Dateien · 0 Treffer“ steht der Hinweis da. */
  pending?: boolean;
  run: RunState;
  outcome: VaultOutcome;
};

export type VaultBodyHandlers = VaultListHandlers & {
  onAbort?: () => void;
  onUndo(): void;
};

/**
 * Der EINE Ort, an dem entschieden wird, was waehrend und was nach einem Lauf sichtbar
 * ist.
 *
 * **Waehrend des Laufs wird die Trefferliste NICHT gezeichnet.** Der Fortschritt feuert
 * im 250-ms-Takt, und jedes Zeichnen baute bisher die komplette Liste neu auf — bei
 * 11.770 Dateien kostet das mehr als der Lauf selbst und blockiert ausgerechnet die
 * Oberflaeche, die der Fortschritt informieren soll: der Abbrechen-Knopf wurde dadurch
 * nie erreichbar (gemessen im GUI-Smoke 2026-08-16). Inhaltlich ist es ohnehin richtig —
 * solange gesucht wird, gibt es kein vollstaendiges Ergebnis zu zeigen.
 */
export function renderVaultBody(
  parent: El,
  model: VaultBodyModel,
  handlers: VaultBodyHandlers,
): void {
  renderRunState(parent, model.run, handlers.onAbort);
  if (model.run.status === "running") return;
  if (model.pending === true) parent.createDiv({ cls: "transmute-pending", text: t("view.previewPending", t("view.computePreview")) });
  else renderVaultList(parent, model, handlers);
  renderVaultOutcome(parent, model.outcome, () => handlers.onUndo());
}
