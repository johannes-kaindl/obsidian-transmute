// vendored from obsidian-kit@0.158.0, src/apps/transmute/obsidian/view-render.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die eigenen Teile des Fensters „Suchen und Ersetzen“ als reine DOM-Funktionen (headless mit einem Fake-Element testbar): Bereichswahl, Regel-Felder, Regel-Auskunft, Problem, Trefferliste als
// Prüfliste des Kits, Diagnose und die Bibliothek. Ziel, Modellzeile, Auftragsfeld, Lauf, Gedankenblock, Runden und Übernehmen trägt der Rahmen (`buildPromptPanel`).
import { setIcon } from "obsidian";
import type { PresetDef, ScopeKind } from "../core/settings";
import { effectiveFlags } from "../../../kit/regex-compile";
import { CHEATSHEET } from "../core/cheatsheet";
import { clipContext } from "../../../kit/clip-context";
import type { Hit, RuleDraft, RuleProblem, Version } from "../core/types";
import { t } from "../../../kit/i18n";
import { canDiagnose } from "../core/steps";
import { buildReviewList, type ReviewChange, type ReviewListStrings } from "../../../kit-obsidian/review-list";
import type { VaultBodyModel, VaultScopeModel } from "./vault-render";

/** Der gespeicherte Zustand des Vault-Laufs: alles aus `VaultScopeModel` AUSSER dem abgeleiteten `hasRule` (das steht in der Sitzung; doppelt gehalten alterte es). */
export type VaultPanel = Omit<VaultScopeModel, "hasRule"> & VaultBodyModel;

type El = HTMLElement;

export function renderScopeSwitch(parent: El, scope: ScopeKind, onScope: (scope: ScopeKind) => void): void {
  const row = parent.createDiv({ cls: "transmute-scope" });
  const options: { kind: ScopeKind; key: string }[] = [
    { kind: "file", key: "view.scope.file" },
    { kind: "selection", key: "view.scope.selection" },
    { kind: "vault", key: "view.scope.vault" },
  ];
  for (const option of options) {
    const button = row.createEl("button", { text: t(option.key), cls: "transmute-scope-btn", attr: { type: "button" } });
    button.toggleClass("is-active", scope === option.kind);
    button.setAttribute("aria-pressed", scope === option.kind ? "true" : "false");
    button.addEventListener("click", () => onScope(option.kind));
  }
}

/** Das Flag, das `compileRule` erzwingt: es wird gezeigt, aber nicht angeboten. */
const FORCED_FLAG = "g";

/** Flags, die als Schalter angeboten werden. `g` fehlt bewusst: ein Schalter, der nichts schaltet, wäre eine Lüge. */
const TOGGLE_FLAGS = ["i", "m", "s", "u"];

export type RuleFieldHandlers = {
  /** Eine Handänderung. `now`: sofort übernehmen (Schalter); sonst nach einer Tipppause. */
  onPatch(patch: Partial<RuleDraft>, now: boolean): void;
  /** Das Feld ist verlassen oder bestätigt: Ausstehendes sofort übernehmen. */
  onFlush(): void;
  /** „In Bibliothek speichern“: die Regel, wie sie in den Feldern steht. */
  onSavePreset(rule: Pick<RuleDraft, "regex" | "flags" | "replacement">): void;
};

function flagButton(row: El, flag: string, current: { flags: string }, handlers: RuleFieldHandlers): void {
  const active = (): boolean => current.flags.includes(flag);
  // Der Buchstabe ist Regex-Syntax, kein UI-Text: deshalb <code> statt Beschriftung (und damit außerhalb der sentence-case-Regel des Stores).
  const button = row.createEl("button", { cls: `transmute-flag transmute-flag-${flag}`, attr: { type: "button" } });
  button.createEl("code", { text: flag });
  const paint = (): void => {
    button.setAttribute("aria-pressed", active() ? "true" : "false");
    button.toggleClass("is-active", active());
  };
  paint();
  button.addEventListener("click", () => {
    current.flags = active() ? current.flags.replace(flag, "") : `${current.flags}${flag}`;
    // Der Knopf zeichnet sich selbst: die Felder bleiben beim eigenen Ändern stehen.
    paint();
    handlers.onPatch({ flags: current.flags }, true);
  });
}

function renderCheatsheet(parent: El, state: { open: boolean }): void {
  const sheet = parent.createEl("details", { cls: "transmute-cheatsheet" });
  sheet.open = state.open;
  sheet.addEventListener("toggle", () => { state.open = sheet.open; });
  // Nur ein Dreieck davor war zu leise, um als Angebot gelesen zu werden: Icon + Akzentfarbe machen daraus eine sichtbare Tür.
  const summary = sheet.createEl("summary");
  setIcon(summary.createSpan({ cls: "transmute-cheat-icon" }), "book-open");
  summary.createSpan({ text: t("cheat.title") });
  for (const group of CHEATSHEET) {
    sheet.createDiv({ text: t(group.titleKey), cls: "transmute-cheat-group" });
    for (const row of group.rows) {
      const line = sheet.createDiv({ cls: "transmute-cheat-row" });
      line.createEl("code", { text: row.syntax });
      line.createSpan({ text: t(row.descKey) });
    }
  }
}

/** Muster, Ersetzung und Flags als Formular. Der Editor-Platz des Rahmens lässt es beim Tippen stehen; jede fremde Änderung zeichnet neu. */
export function renderRule(parent: El, version: Version, cheatsheet: { open: boolean }, handlers: RuleFieldHandlers): void {
  const form = parent.createDiv({ cls: "transmute-rule" });
  const regex = form.createEl("input", {
    attr: { type: "text", spellcheck: "false", placeholder: t("view.regexPlaceholder"), "aria-label": t("view.pattern") },
    cls: "transmute-regex",
  });
  regex.value = version.rule.regex;
  regex.addEventListener("input", () => handlers.onPatch({ regex: regex.value }, false));
  regex.addEventListener("change", () => handlers.onFlush());

  const replacement = form.createEl("input", {
    attr: { type: "text", spellcheck: "false", placeholder: t("view.replacementPlaceholder"), "aria-label": t("view.replacement") },
    cls: "transmute-replacement-input",
  });
  replacement.value = version.rule.replacement;
  replacement.addEventListener("input", () => handlers.onPatch({ replacement: replacement.value }, false));
  replacement.addEventListener("change", () => handlers.onFlush());

  const flagRow = form.createDiv({ cls: "transmute-flags" });
  const forced = flagRow.createEl("button", { cls: "transmute-flag transmute-flag-g is-active", attr: { type: "button" } });
  forced.createEl("code", { text: FORCED_FLAG });
  // aria-disabled statt disabled: der Grund bleibt so vorlesbar.
  forced.setAttribute("aria-disabled", "true");
  forced.setAttribute("aria-pressed", "true");
  forced.setAttribute("aria-label", t("view.flagAlways"));
  const current = { flags: version.rule.flags };
  for (const flag of TOGGLE_FLAGS) flagButton(flagRow, flag, current, handlers);

  const save = form.createEl("button", { text: t("view.savePreset"), cls: "transmute-save-preset transmute-link", attr: { type: "button" } });
  save.addEventListener("click", () => handlers.onSavePreset({ regex: regex.value, replacement: replacement.value, flags: current.flags }));

  renderCheatsheet(form, cheatsheet);
}

/** Die Meldung zu einem Problem, wie im Fehlerzustand eines Laufs. */
export function problemText(problem: RuleProblem): string {
  switch (problem.kind) {
    case "syntax":
      return t("error.syntax", problem.message);
    case "flags":
      return t("error.flags", problem.message);
    case "risky":
      return t(`risk.${problem.rule}`);
    case "too-many":
      return t("error.tooMany", String(problem.limit));
    case "too-slow":
      return t("error.tooSlow", String(problem.sampleChars), String(problem.ms), String(problem.longestLine));
  }
}

export function renderProblem(parent: El, version: Version, onAccept: () => void): void {
  if (version.problem === null) return;
  const box = parent.createDiv({ cls: "transmute-problem" });
  box.createDiv({ text: problemText(version.problem) });
  // Nur das Risiko ist ein Abwägen. Syntax, Flags und zu viele Treffer sind es nicht: dort gäbe es nichts freizugeben, sondern nur etwas zu reparieren.
  if (version.problem.kind !== "risky") return;
  const accept = box.createEl("button", { text: t("view.runAnyway"), cls: "transmute-accept-risk", attr: { type: "button" } });
  accept.addEventListener("click", () => onAccept());
}

/** Was WIRKLICH läuft (`effectiveFlags`, in kopierbarer Schreibweise), dazu Erklärung, Warnungen und, beim ganzen Vault, die Stichprobe, an der die Regel hängt. */
export function renderRuleInfo(parent: El, version: Version, sampleName: string | null): void {
  if (sampleName !== null) parent.createDiv({ text: t("view.pinned", sampleName), cls: "transmute-pinned" });
  if (version.rule.regex.length > 0) parent.createEl("code", { text: `/${version.rule.regex}/${effectiveFlags(version.rule.flags)}`, cls: "transmute-effective" });
  if (version.rule.explanation.length > 0) parent.createDiv({ text: version.rule.explanation, cls: "transmute-explanation" });
  // Ein abgeschnittener Teiltext bleibt verwertbar: der Hinweis warnt, blockiert aber nichts.
  if (version.truncated) parent.createDiv({ text: t("view.truncated"), cls: "transmute-warning" });
  if (version.timedOutAtLine !== null) parent.createDiv({ text: t("view.timedOut", version.timedOutAtLine + 1), cls: "transmute-warning" });
}

/** Eine Trefferzeile als Redline: alt durchgestrichen, neu unterstrichen, mit gekürztem Kontext (liegen mehrere Treffer in einer Zeile, stünde sie sonst je Treffer zweimal komplett da).
 *  Die Stelle kommt aus `start - lineStart`, nie aus einer `indexOf`-Suche, die bei gleichen Treffern die falsche markierte. */
export function hitCard(hit: Hit, index: number, total: number, selected: boolean): ReviewChange {
  const localStart = hit.start - hit.lineStart;
  const { lead, lag } = clipContext(hit.before, localStart, hit.end - hit.lineStart);
  return {
    kind: "change",
    id: String(index),
    author: t("view.line", hit.line + 1),
    when: t("view.hit.number", String(index + 1), String(total)),
    changeKind: "substitution",
    decision: selected ? "accepted" : "rejected",
    segments: [
      { kind: "same", text: lead },
      { kind: "del", text: hit.matched },
      { kind: "ins", text: hit.replacement },
      { kind: "same", text: lag },
    ],
  };
}

function hitStrings(): ReviewListStrings {
  const change = t("view.hit.change");
  return {
    accept: t("view.hit.accept"),
    reject: t("view.hit.reject"),
    comment: "",
    reply: "",
    resolve: "",
    reopen: "",
    acceptAll: t("view.selectAll"),
    rejectAll: t("view.selectNone"),
    openCount: (n) => t("view.matches", n),
    empty: t("view.noMatches"),
    stale: "",
    orphan: "",
    kind: { insertion: change, deletion: change, substitution: change },
    decided: { accepted: t("view.hit.selected"), rejected: t("view.hit.skipped") },
  };
}

export type HitHandlers = {
  onToggle(index: number): void;
  onSetAll(value: boolean): void;
  /** `mousedown` irgendwo in der Liste, vor Fokuswechsel und Klick. */
  onPress?(event: Event): void;
};

/** Welche Karte den Fokus zurückbekommt, wenn die Liste nach einer Entscheidung neu gezeichnet wird. */
export type HitFocus = { id: string; cls: string } | null;

export function renderHits(parent: El, version: Version, handlers: HitHandlers, focus: HitFocus = null): void {
  // Bei einem Problem steht der Grund schon oben: eine Trefferliste daneben wäre die zweite, widersprechende Aussage.
  if (version.problem !== null) return;
  if (version.hits.length === 0) {
    // Ein leeres Muster hat noch nichts gesucht; „findet nichts“ wäre eine Aussage über eine Suche, die nie stattfand.
    if (version.rule.regex.length > 0) parent.createDiv({ text: t("view.noMatches"), cls: "transmute-empty" });
    return;
  }
  const box = parent.createDiv({ cls: "transmute-hits" });
  box.addEventListener("mousedown", (event) => handlers.onPress?.(event));
  const root = buildReviewList(box, {
    items: version.hits.map((hit, i) => hitCard(hit, i, version.hits.length, version.selected[i] === true)),
    strings: hitStrings(),
    jumps: false,
    commentable: false,
    onAction: (action, id) => {
      if (action !== "accept" && action !== "reject") return;
      const index = Number(id);
      if (version.selected[index] !== (action === "accept")) handlers.onToggle(index);
    },
    onBulk: (action) => { handlers.onSetAll(action === "accept-all"); },
  });
  if (focus !== null) {
    const card = Array.from(root.querySelectorAll<HTMLElement>("[data-id]")).find((el) => el.getAttribute("data-id") === focus.id);
    card?.querySelector<HTMLElement>(`.${focus.cls}`)?.focus();
  }
}

export type DiagnosisHandlers = { onDiagnose(): void; onApplyFix(): void };

/** Der Diagnose-Block unter der Null-Treffer-Meldung. Das Gemessene steht VOR der Modell-Prosa: ein Befund aus dem ganzen Text trägt weiter als ein Satz, der auf einer Textprobe fußt. */
export function renderDiagnosis(parent: El, version: Version, handlers: DiagnosisHandlers): void {
  const diagnosis = version.diagnosis;
  // Genau die Lage, in der die Frage sinnvoll ist: ein leeres Muster hat noch nichts gesucht; bei einem Problem steht der Grund schon da.
  if (diagnosis === null && !canDiagnose(version)) return;
  const box = parent.createDiv({ cls: "transmute-diagnosis" });
  if (diagnosis === null) {
    const ask = box.createEl("button", { text: t("view.whyNoMatch"), cls: "transmute-link transmute-why", attr: { type: "button" } });
    ask.addEventListener("click", () => handlers.onDiagnose());
    return;
  }
  if (diagnosis.kind === "running") {
    box.createDiv({ text: t("view.diagnosing"), cls: "transmute-empty" });
    return;
  }
  if (diagnosis.kind === "failed") {
    box.createDiv({ text: t(diagnosis.messageKey, ...diagnosis.args), cls: "transmute-warning" });
    const again = box.createEl("button", { text: t("view.whyNoMatch"), cls: "transmute-link transmute-why", attr: { type: "button" } });
    again.addEventListener("click", () => handlers.onDiagnose());
    return;
  }
  for (const finding of diagnosis.findings) {
    const row = box.createDiv({ cls: "transmute-finding" });
    row.createSpan({ text: t(`probe.${finding.kind}`) });
    if (finding.line !== null) row.createSpan({ text: ` · ${t("view.line", finding.line + 1)}` });
  }
  box.createDiv({ text: diagnosis.text, cls: "transmute-explanation" });
  if (diagnosis.fix === null) {
    box.createDiv({ text: t("view.noFix"), cls: "transmute-empty" });
    return;
  }
  const use = box.createEl("button", { text: t("view.applyFix"), cls: "transmute-apply-fix", attr: { type: "button" } });
  use.addEventListener("click", () => handlers.onApplyFix());
}

/** Die Ersetzung eines Presets als lesbare Zeile: Leerraum sichtbar (␣ ⇥ ⏎), eine leere Ersetzung als „(delete)“, sonst sähe man sie nicht. */
export function replacementLabel(preset: PresetDef): string {
  const shown = preset.replacement.replace(/ /g, "␣").replace(/\t/g, "⇥").replace(/\r\n|\r|\n/g, "⏎");
  return `→ ${shown === "" ? t("view.replacementDelete") : shown}`;
}

/**
 * Tab „Bibliothek“: die gespeicherten Regeln als Liste, je Zeile ein Ausführen-Knopf. Ein Preset ERSETZT genau den Schritt, der sonst eine Regel erst entstehen lässt, nicht die Auswertung danach
 * (`onLoadPreset` hängt eine Handrunde mit befüllten Feldern an). Verwaltet wird in den Einstellungen; es gibt hier kein zweites Datenmodell. Listen-Zeile vertikal (UI-STANDARD §8).
 */
export function renderLibrary(root: El, presets: PresetDef[], handlers: { onLoadPreset(preset: PresetDef): void }): void {
  root.empty();
  root.addClass("transmute-library");
  if (presets.length === 0) {
    root.createDiv({ cls: "transmute-empty", text: t("view.libraryEmpty") });
    return;
  }
  const list = root.createDiv({ cls: "transmute-library-list" });
  for (const preset of presets) {
    const row = list.createDiv({ cls: "transmute-library-row" });
    const text = row.createDiv({ cls: "transmute-library-text" });
    text.createDiv({ cls: "transmute-library-name", text: preset.name });
    text.createEl("code", { cls: "transmute-library-pattern", text: `/${preset.regex}/${preset.flags}` });
    text.createEl("code", { cls: "transmute-library-replacement", text: replacementLabel(preset) });
    const btn = row.createEl("button", { cls: "transmute-preset-btn", text: t("view.libraryRun"), attr: { "aria-label": t("view.libraryRunAria", preset.name), type: "button" } });
    btn.addEventListener("click", () => handlers.onLoadPreset(preset));
  }
}
