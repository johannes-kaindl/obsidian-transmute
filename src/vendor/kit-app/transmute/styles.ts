// vendored from obsidian-kit@0.165.0, src/apps/transmute/styles.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** TRANSMUTE_CSS — das Stylesheet der App (Welle 42, gehoben aus obsidian-transmute `styles.css`): eigene Regeln (Praefix transmute-) und dazwischen, an ihrer bisherigen Stelle, die Kit-Konstanten der Bausteine.
 *  Das Kit injiziert kein CSS: das Plugin erzeugt seine `styles.css` aus dieser Konstante (Skript `npm run styles`). Nur Theme-Variablen (UI-STANDARD Abschnitt 3). Bewusst nicht ueber den Index exportiert. */
import { MODAL_TITLE_CSS } from "../../kit-obsidian/confirm";
import { CHANGE_REVIEW_CSS } from "../../kit-obsidian/change-review";
import { CHAT_ARCHIVE_CSS } from "../../kit-obsidian/chat-archive-css";
import { CHAT_HOST_CSS } from "../../kit-obsidian/chat-host";
import { COLLAPSIBLE_CSS } from "../../kit-obsidian/collapsible";
import { COPY_BUTTON_CSS } from "../../kit-obsidian/copy-button";
import { CRITIC_EDITOR_CSS } from "../../kit-obsidian/critic-editor";
import { CRITIC_REVIEW_CSS } from "../../kit-obsidian/critic-review-panel";
import { ENDPOINT_LIST_CSS } from "../../kit-obsidian/endpoint-list";
import { HUB_CSS } from "../../kit-obsidian/hub";
import { NAMED_LIST_SETTINGS_CSS } from "../../kit-obsidian/named-list-settings";
import { MODEL_BAR_CSS } from "../../kit-obsidian/model-bar";
import { PROMPT_HISTORY_CSS } from "../../kit-obsidian/prompt-history";
import { PROMPT_PANEL_CSS } from "../../kit-obsidian/prompt-panel";
import { PROMPT_TEXT_CSS } from "../../kit-obsidian/prompt-text";
import { REDLINE_CSS } from "../../kit-obsidian/redline";
import { REQUEST_SECTION_CSS } from "../../kit-obsidian/request-section";
import { REVIEW_LIST_CSS } from "../../kit-obsidian/review-list";
import { SEGMENTED_CONTROL_CSS } from "../../kit-obsidian/segmented-control";
import { SETTINGS_OVERVIEW_CSS } from "../../kit-obsidian/settings-overview";
import { SETTING_STATUS_CSS } from "../../kit-obsidian/setting-status";
import { SETTING_BODY_HOST_CSS } from "../../kit-obsidian/setting-body-host";
import { SNAPSHOT_BROWSER_CSS } from "../../kit-obsidian/snapshot-browser";
import { STATUS_INDICATOR_CSS } from "../../kit-obsidian/status-indicator";
import { SYSTEM_PROMPT_SETTING_CSS } from "../../kit-obsidian/system-prompt-setting";
import { STREAM_AREA_CSS } from "../../kit-obsidian/stream-area";
import { THINKING_CONTROL_CSS } from "../../kit-obsidian/thinking-control";
import { VERSION_LIST_CSS } from "../../kit-obsidian/version-list";

export const TRANSMUTE_CSS = [
  MODAL_TITLE_CSS,
  `/* Nur Theme-CSS-Variablen (UI-STANDARD). Kein Styling auf .setting-item*, kein !important. */

.transmute-panel {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
  padding: var(--size-4-3) var(--size-4-4) var(--size-4-6);
}

/* Eingabeteil eingeklappt: es bleiben Ziel, Meldungen, Treffer, Runden und Übernehmen. */
.transmute-panel.is-input-collapsed > .okit-prompt-panel > :not(.okit-prompt-panel-top, .okit-prompt-panel-notices, .okit-prompt-panel-changes, .okit-prompt-panel-rounds, .okit-prompt-panel-end) {
  display: none;
}

/* Bereichs-Umschalter: zwei gleich breite Segmente, das aktive in Akzentfarbe UND
   mit staerkerem Gewicht — die Unterscheidung haengt nicht allein an der Farbe. */
.transmute-scope {
  display: flex;
  flex-wrap: wrap;
  gap: var(--size-2-2);
}

/* min-width: 0 + Umbruch: in einer schmalen Sidebar (280 px) bricht die Leiste um, statt rechts abgeschnitten zu werden (UI-STANDARD §4). */
.transmute-scope-btn {
  flex: 1 1 0;
  min-width: 0;
  padding-inline: var(--size-2-2);
}

.transmute-scope-btn.is-active {
  background-color: var(--interactive-accent);
  color: var(--text-on-accent);
  font-weight: var(--font-semibold);
}

.transmute-label {
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}

.transmute-target {
  width: 100%;
}

.transmute-pinned {
  color: var(--text-muted);
  font-size: var(--font-smaller);
  margin-bottom: var(--size-4-2);
}

.transmute-explanation {
  color: var(--text-muted);
  font-size: var(--font-smaller);
  margin-top: var(--size-4-1);
}

.transmute-warning {
  color: var(--text-warning);
  font-size: var(--font-smaller);
}

.transmute-empty {
  color: var(--text-muted);
}

/* button. davor: Obsidians button-Stil (Hintergrund, Rahmen, Höhe) schlägt die reine Klasse in der Seitenleiste und im Einstellungs-Tab. */
button.transmute-link {
  background: none;
  border: none;
  box-shadow: none;
  padding: 0;
  height: auto;
  color: var(--text-accent);
  cursor: pointer;
  font-size: var(--font-smaller);
}

/* Die Trefferliste rollt mit der Seitenleiste, nicht in sich: ein eigener Rollbereich liess sie als schmalen Streifen stehen. */
.transmute-hits {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
}

/* Kit-Redline (obsidian-kit src/obsidian/redline.ts, REDLINE_CSS, 0.89.0): Treffer und Ersetzung als Textton plus Form, ohne Hintergrundflaeche. */
`,
  REDLINE_CSS.trim(),
  `

/* Ohne Bewegung bleibt das Symbol stehen — die Meldung traegt die Information ohnehin. */
/* Behaelter der Modellzeile (Kit-Baustein, MODEL_BAR_CSS unten): steht ueber dem Arbeitsbereich und bekommt dieselben Seitenraender. */
/* Denk-Knopf: Kit-Baustein (THINKING_CONTROL_CSS, obsidian-kit 0.89.0, wortgleich kopiert — Kit-Vertrag). */
`,
  THINKING_CONTROL_CSS.trim(),
  `

/* --- 0.3.0: Regel-Formular --------------------------------------------- */

.transmute-regex,
.transmute-replacement-input {
  width: 100%;
  font-family: var(--font-monospace);
}

.transmute-replacement-input {
  margin-top: var(--size-2-2);
}

.transmute-flags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--size-4-1);
  margin-top: var(--size-2-2);
}

.transmute-flags .transmute-save-preset {
  margin-left: auto;
}

.transmute-flag {
  padding: 0 var(--size-4-2);
}

.transmute-flag.is-active {
  background-color: var(--interactive-accent);
  color: var(--text-on-accent);
}

.transmute-flag[aria-disabled="true"] {
  opacity: 0.6;
  cursor: default;
}

/* Was wirklich laeuft — zum Ablesen und Kopieren. */
.transmute-effective {
  display: block;
  margin-top: var(--size-2-2);
  color: var(--text-muted);
  font-size: var(--font-smaller);
}

button.transmute-manual-link {
  display: block;
  margin-top: var(--size-4-2);
}

/* Tab „Bibliothek": Listen-Zeile vertikal (UI-STANDARD §8) — Name und Muster links, Knopf rechts. */
.transmute-library {
  padding: var(--size-4-3) var(--size-4-4) var(--size-4-6);
}

.transmute-library-list {
  display: flex;
  flex-direction: column;
}

.transmute-library-row {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  padding: var(--size-4-2) 0;
  border-bottom: 1px solid var(--background-modifier-border);
}

.transmute-library-text {
  flex: 1 1 auto;
  min-width: 0;
}

.transmute-library-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.transmute-library-pattern,
.transmute-library-replacement {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-muted);
  font-size: var(--font-ui-smaller);
}

.transmute-preset-btn {
  flex: 0 0 auto;
  font-size: var(--font-smaller);
}

.transmute-empty {
  color: var(--text-muted);
  font-size: var(--font-ui-small);
}

/* --- 0.3.0: Regel-Formular --------------------------------------------- */

.transmute-regex,
.transmute-replacement-input {
  width: 100%;
  font-family: var(--font-monospace);
}

.transmute-replacement-input {
  margin-top: var(--size-2-2);
}

.transmute-flags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--size-4-1);
  margin-top: var(--size-2-2);
}

.transmute-flags .transmute-save-preset {
  margin-left: auto;
}

.transmute-flag {
  padding: 0 var(--size-4-2);
}

.transmute-flag.is-active {
  background-color: var(--interactive-accent);
  color: var(--text-on-accent);
}

.transmute-flag[aria-disabled="true"] {
  opacity: 0.6;
  cursor: default;
}

/* Was wirklich laeuft — zum Ablesen und Kopieren. */
.transmute-effective {
  display: block;
  margin-top: var(--size-2-2);
  color: var(--text-muted);
  font-size: var(--font-smaller);
}

.transmute-preset-btn {
  font-size: var(--font-smaller);
}

/* --- 0.3.0: Problem, Spickzettel, Gedankengang -------------------------- */

.transmute-problem {
  border-left: 3px solid var(--text-warning);
  padding: var(--size-4-2);
  margin: var(--size-4-2) 0;
  background-color: var(--background-secondary);
}

.transmute-accept-risk {
  margin-top: var(--size-4-2);
}

.transmute-cheatsheet {
  padding: var(--size-4-2) var(--size-4-4) var(--size-4-6);
  font-size: var(--font-ui-small);
}

.transmute-cheat-group {
  margin: var(--size-4-3) 0 var(--size-4-1);
  color: var(--text-muted);
  font-size: var(--font-ui-small);
  font-weight: var(--font-semibold);
}

.transmute-cheat-row {
  display: grid;
  grid-template-columns: 6em 1fr;
  gap: var(--size-4-2);
  padding: var(--size-2-2) 0;
  border-bottom: 1px solid var(--background-modifier-border);
}

.transmute-diagnosis {
  margin-top: var(--size-4-2);
}

.transmute-finding {
  color: var(--text-muted);
  font-size: var(--font-ui-smaller);
  margin-bottom: var(--size-4-1);
}

.transmute-apply-fix {
  margin-top: var(--size-4-2);
}

/* --- Vault-Scope ------------------------------------------------------- */

.transmute-scope-block {
  margin: var(--size-4-2) 0;
  padding: var(--size-4-2);
  border: 1px solid var(--background-modifier-border);
  border-radius: var(--radius-s);
}

.transmute-filter-row {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  margin-bottom: var(--size-4-1);
}

.transmute-filter-row label {
  min-width: 5em;
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}

.transmute-filter-row input {
  flex: 1;
  min-width: 0;
}

.transmute-subfolders {
  display: flex;
  align-items: center;
  gap: var(--size-4-1);
  margin-bottom: var(--size-4-1);
}

.transmute-subfolders label {
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}

.transmute-candidates {
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
  margin: var(--size-4-1) 0;
}

.transmute-list-head {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  margin: var(--size-4-2) 0 var(--size-4-1);
}

.transmute-affected {
  flex: 1;
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}

/* content-visibility: Zeilen ausserhalb des Sichtfelds werden nicht gelegt. Gemessen an Obsidian 1.15.1 mit 6000 Zeilen: laengster Block des Hauptstrangs 5,3 bis 5,6 s ohne, 2,1 s mit. */
.transmute-file-row {
  display: flex;
  align-items: center;
  gap: var(--size-4-1);
  padding: var(--size-4-1) 0;
  border-bottom: 1px solid var(--background-modifier-border);
  content-visibility: auto;
  contain-intrinsic-size: auto 28px;
}

.transmute-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.transmute-file-name:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: -2px; }

.transmute-file-count {
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}

.transmute-file-hits {
  padding-left: var(--size-4-4);
  border-left: 2px solid var(--background-modifier-border);
  margin-bottom: var(--size-4-1);
}

.transmute-hit-line {
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}

.transmute-run {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  margin: var(--size-4-2) 0;
}

.transmute-run-line {
  flex: 1;
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}

.transmute-vault-outcome {
  margin: var(--size-4-2) 0;
}

.transmute-snapshot,
.transmute-skipped-changed,
.transmute-skipped-unreadable,
.transmute-skipped-incomplete,
.transmute-skipped-not-text,
.transmute-pending {
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
  margin-top: var(--size-4-1);
}

.transmute-hit-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--size-4-1) 0;
}

.transmute-hit-before,
.transmute-hit-after {
  font-family: var(--font-monospace);
  font-size: var(--font-smaller);
  white-space: pre-wrap;
  word-break: break-word;
}

.transmute-hit-before {
  color: var(--text-muted);
}

.transmute-file-list {
  max-height: 50vh;
  overflow-y: auto;
}

/* Kit-Baustein Endpunkt-Liste (ENDPOINT_LIST_CSS) — wortgleich aus dem Kit, nicht von Hand aendern; der Waechter tests/kit-css.test.ts prueft es. */
`,
  ENDPOINT_LIST_CSS.trim(),
  `

/* Kit-Baustein einklappbarer Abschnitt (COLLAPSIBLE_CSS) — wortgleich aus dem Kit, nicht von Hand aendern; der Waechter tests/kit-css.test.ts prueft es. */
`,
  COLLAPSIBLE_CSS,
  `

/* Kit-Baustein Anfrage-Abschnitt (REQUEST_SECTION_CSS) — wortgleich aus dem Kit, nicht von Hand aendern; der Waechter tests/kit-css.test.ts prueft es. */
`,
  REQUEST_SECTION_CSS.trim(),
  `

/* Kit-Baustein Hub-Tab-Leiste (HUB_CSS) — wortgleich aus dem Kit, nicht von Hand aendern; der Waechter tests/kit-css.test.ts prueft es. */
`,
  HUB_CSS,
  `

/* Modellzeile (buildModelBar) — wortgleich aus obsidian-kit 0.115.0 (MODEL_BAR_CSS); tests/kit-css.test.ts haelt die Kopie fest. */
`,
  MODEL_BAR_CSS.trim(),
  `
/* Kit-Status-Indikator (obsidian-kit src/obsidian/status-indicator.ts, STATUS_INDICATOR_CSS, 0.95.0): von request-section mitgezogen. */
`,
  STATUS_INDICATOR_CSS.trim(),
  `/* Gezeichnet von Anwenden und Zurueckholen (Welle 42): Stand-Browser und Laeufe-Liste (Kit), Dialog Aenderungen pruefen samt Pruefliste. */`,
  VERSION_LIST_CSS.trim(),
  SNAPSHOT_BROWSER_CSS.trim(),
  SEGMENTED_CONTROL_CSS.trim(),
  REVIEW_LIST_CSS.trim(),
  CHANGE_REVIEW_CSS.trim(),
  `/* „In der Notiz prüfen“: Karten in der Seitenleiste und Marken im Editor. */`,
  CRITIC_REVIEW_CSS.trim(),
  CRITIC_EDITOR_CSS.trim(),
  PROMPT_TEXT_CSS.trim(),
  `/* Auftrags-Fenster (buildPromptPanel) samt seinen Bausteinen; die eigenen Regeln dazu stehen darunter. */
`,
  PROMPT_PANEL_CSS.trim(),
  PROMPT_HISTORY_CSS,
  CHAT_ARCHIVE_CSS,
  SETTING_STATUS_CSS,
  CHAT_HOST_CSS.trim(),
  STREAM_AREA_CSS.trim(),
  COPY_BUTTON_CSS.trim(),
  `
/* Regel-Felder im Editor-Platz und Auskunft im Vorschau-Platz: untereinander mit dem Abstand des Fensters. */
.transmute-rule, .transmute-hits, .transmute-vault-body { display: flex; flex-direction: column; gap: var(--size-4-2); min-width: 0; }
.transmute-vault-apply { align-self: flex-start; }
`,
  `.transmute-runs-link { align-self: flex-start; }`,
  `
`,
  // Innenabstand und Trennlinie der Block-Wirte im Einstellungs-Tab (Kit 0.117.0; der Traeger hatte die Konstante noch nicht vendort).
  SETTING_BODY_HOST_CSS,
  SYSTEM_PROMPT_SETTING_CSS,
  // Einstellungs-Angleichung Runde 2 (Kit 0.133.0): Warnzeile der Uebersicht, Listen-Editor der gespeicherten Regeln.
  SETTINGS_OVERVIEW_CSS.trim(),
  NAMED_LIST_SETTINGS_CSS.trim(),
].join("");
