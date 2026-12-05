// vendored from obsidian-kit@0.130.0, src/apps/transmute/styles.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** TRANSMUTE_CSS — das Stylesheet der App (Welle 42, gehoben aus obsidian-transmute `styles.css`): eigene Regeln (Praefix transmute-) und dazwischen, an ihrer bisherigen Stelle, die Kit-Konstanten der Bausteine.
 *  Das Kit injiziert kein CSS: das Plugin erzeugt seine `styles.css` aus dieser Konstante (Skript `npm run styles`). Nur Theme-Variablen (UI-STANDARD Abschnitt 3). Bewusst nicht ueber den Index exportiert. */
import { CHANGE_REVIEW_CSS } from "../../kit-obsidian/change-review";
import { COLLAPSIBLE_CSS } from "../../kit-obsidian/collapsible";
import { ENDPOINT_LIST_CSS } from "../../kit-obsidian/endpoint-list";
import { HUB_CSS } from "../../kit-obsidian/hub";
import { MODEL_BAR_CSS } from "../../kit-obsidian/model-bar";
import { PROMPT_TEXT_CSS } from "../../kit-obsidian/prompt-text";
import { REDLINE_CSS } from "../../kit-obsidian/redline";
import { REQUEST_SECTION_CSS } from "../../kit-obsidian/request-section";
import { REVIEW_LIST_CSS } from "../../kit-obsidian/review-list";
import { SEGMENTED_CONTROL_CSS } from "../../kit-obsidian/segmented-control";
import { SETTING_BODY_HOST_CSS } from "../../kit-obsidian/setting-body-host";
import { SNAPSHOT_BROWSER_CSS } from "../../kit-obsidian/snapshot-browser";
import { STATUS_INDICATOR_CSS } from "../../kit-obsidian/status-indicator";
import { THINKING_CONTROL_CSS } from "../../kit-obsidian/thinking-control";
import { VERSION_LIST_CSS } from "../../kit-obsidian/version-list";

export const TRANSMUTE_CSS = [
  `/* Nur Theme-CSS-Variablen (UI-STANDARD). Kein Styling auf .setting-item*, kein !important. */

.transmute-panel {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
  padding: var(--size-4-3) var(--size-4-4) var(--size-4-6);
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
  flex: 1 1 auto;
  min-width: 0;
}

.transmute-scope-btn.is-active {
  background-color: var(--interactive-accent);
  color: var(--text-on-accent);
  font-weight: var(--font-semibold);
}

.transmute-instruction,
.transmute-refine textarea {
  width: 100%;
  resize: vertical;
  min-height: 4.5em;
  font-family: var(--font-text);
  font-size: var(--font-ui-small);
  line-height: var(--line-height-tight);
}

.transmute-refine {
  margin-top: var(--size-4-2);
}

.transmute-label {
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}

.transmute-target {
  width: 100%;
}

.transmute-body {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
}

.transmute-pinned {
  color: var(--text-muted);
  font-size: var(--font-smaller);
  margin-bottom: var(--size-4-2);
}

.transmute-pattern {
  padding: var(--size-4-2);
  border-radius: var(--radius-s);
  background-color: var(--background-secondary);
}

.transmute-pattern code {
  font-family: var(--font-monospace);
  font-size: var(--font-smaller);
  word-break: break-all;
}

.transmute-replacement {
  display: flex;
  gap: var(--size-4-2);
  align-items: baseline;
  margin-top: var(--size-4-1);
}

.transmute-replacement-label {
  color: var(--text-muted);
  font-size: var(--font-smaller);
  flex-shrink: 0;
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

.transmute-hits-head {
  display: flex;
  align-items: baseline;
  gap: var(--size-4-2);
  color: var(--text-muted);
  font-size: var(--font-smaller);
}

.transmute-link {
  background: none;
  border: none;
  box-shadow: none;
  padding: 0;
  color: var(--text-accent);
  cursor: pointer;
  font-size: var(--font-smaller);
}

.transmute-hits {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
  max-height: 50vh;
  overflow-y: auto;
}

.transmute-hit {
  display: flex;
  gap: var(--size-4-2);
  align-items: flex-start;
  padding-bottom: var(--size-4-2);
  border-bottom: 1px solid var(--background-modifier-border);
}

.transmute-hit-body {
  flex: 1;
  min-width: 0;
}

.transmute-lineno {
  color: var(--text-faint);
  font-size: var(--font-smallest);
}

.transmute-before,
.transmute-after {
  font-family: var(--font-monospace);
  font-size: var(--font-smaller);
  white-space: pre-wrap;
  word-break: break-word;
}

.transmute-before {
  color: var(--text-muted);
}

/* Kit-Redline (obsidian-kit src/obsidian/redline.ts, REDLINE_CSS, 0.89.0): Treffer und Ersetzung als Textton plus Form, ohne Hintergrundflaeche. */
`,
  REDLINE_CSS.trim(),
  `

.transmute-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--size-2-3);
}

.transmute-actions button {
  flex: 1 1 auto;
  min-width: fit-content;
}

.transmute-error {
  color: var(--text-error);
}

.transmute-error pre {
  white-space: pre-wrap;
  font-size: var(--font-smallest);
  color: var(--text-muted);
}

.transmute-busy {
  display: flex;
  align-items: baseline;
  gap: var(--size-4-2);
  color: var(--text-muted);
}

.transmute-busy .svg-icon {
  animation: transmute-spin 1s linear infinite;
  flex-shrink: 0;
}

/* Ohne Bewegung bleibt das Symbol stehen — die Meldung traegt die Information ohnehin. */
@media (prefers-reduced-motion: reduce) {
  .transmute-busy .svg-icon {
    animation: none;
  }
}

@keyframes transmute-spin {
  to {
    transform: rotate(360deg);
  }
}

.transmute-versions {
  display: flex;
  flex-direction: column;
  gap: var(--size-2-1);
  margin-bottom: var(--size-4-2);
}

.transmute-version {
  display: flex;
  align-items: baseline;
  gap: var(--size-4-1);
  width: 100%;
  text-align: left;
  padding: var(--size-2-2) var(--size-4-1);
  background-color: transparent;
  box-shadow: none;
  font-size: var(--font-smaller);
  color: var(--text-muted);
}

.transmute-version.is-active {
  background-color: var(--background-modifier-hover);
  color: var(--text-normal);
}

.transmute-version-no {
  color: var(--text-faint);
  flex-shrink: 0;
}

.transmute-version-label {
  flex-grow: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.transmute-version-count {
  color: var(--text-faint);
  flex-shrink: 0;
}

/* Behaelter der Modellzeile (Kit-Baustein, MODEL_BAR_CSS unten): steht ueber dem Arbeitsbereich und bekommt dieselben Seitenraender. */
.transmute-model-host {
  padding: var(--size-4-3) var(--size-4-4) 0;
}

/* Denk-Knopf: Kit-Baustein (THINKING_CONTROL_CSS, obsidian-kit 0.89.0, wortgleich kopiert — Kit-Vertrag). */
`,
  THINKING_CONTROL_CSS.trim(),
  `

.transmute-history-label {
  color: var(--text-faint);
  font-size: var(--font-smallest);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-bottom: var(--size-2-2);
}

/* --- 0.3.0: Regel-Formular --------------------------------------------- */

.transmute-regex-row {
  display: flex;
  gap: var(--size-4-1);
  align-items: center;
}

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
  gap: var(--size-4-1);
  margin-top: var(--size-2-2);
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

.transmute-manual-link {
  display: block;
  margin-top: var(--size-2-2);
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

.transmute-library-pattern {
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

.transmute-regex-row {
  display: flex;
  gap: var(--size-4-1);
  align-items: center;
}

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
  gap: var(--size-4-1);
  margin-top: var(--size-2-2);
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

.transmute-manual-link {
  display: block;
  margin-top: var(--size-2-2);
}

.transmute-presets {
  display: flex;
  flex-wrap: wrap;
  gap: var(--size-4-2);
  margin-top: var(--size-4-2);
}

.transmute-preset-btn {
  font-size: var(--font-smaller);
}

/* Einstellungen, Presets: vier Felder und der Papierkorb passen nicht neben den Namen — Name oben, Felder darunter und umbrechend (am Desktop liefen sie 103 px aus der Karte, der Papierkorb war nicht erreichbar). */
.transmute-preset-list .setting-item {
  flex-wrap: wrap;
}

.transmute-preset-list .setting-item-info {
  flex: 1 0 100%;
}

.transmute-preset-list .setting-item-control {
  flex: 1 1 100%;
  flex-wrap: wrap;
}

.transmute-preset-list .setting-item-control input[type="text"] {
  flex: 1 1 9em;
  min-width: 0;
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
  margin-top: var(--size-4-2);
  font-size: var(--font-ui-smaller);
}

/* Der Spickzettel ist ein Angebot — es muss auch wie eines aussehen. */
.transmute-cheatsheet > summary {
  display: flex;
  align-items: center;
  gap: var(--size-4-1);
  padding: var(--size-2-2) var(--size-4-1);
  border-radius: var(--radius-s);
  color: var(--text-accent);
  cursor: pointer;
}

.transmute-cheatsheet > summary:hover {
  background-color: var(--background-modifier-hover);
}

.transmute-cheat-icon {
  display: inline-flex;
  align-items: center;
}

.transmute-cheat-icon .svg-icon {
  width: var(--icon-s);
  height: var(--icon-s);
}

.transmute-cheat-group {
  margin-top: var(--size-4-2);
  color: var(--text-muted);
  font-weight: var(--font-semibold);
}

.transmute-cheat-row {
  display: flex;
  gap: var(--size-4-2);
  align-items: baseline;
}

.transmute-cheat-row code {
  min-width: 5em;
  flex-shrink: 0;
}

.transmute-reasoning {
  margin: var(--size-4-2) 0;
}

.transmute-reasoning pre {
  white-space: pre-wrap;
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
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

.transmute-file-row {
  display: flex;
  align-items: center;
  gap: var(--size-4-1);
  padding: var(--size-4-1) 0;
  border-bottom: 1px solid var(--background-modifier-border);
}

.transmute-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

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
.transmute-skipped-incomplete {
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
  margin-top: var(--size-4-1);
}

.transmute-confirm-row {
  display: flex;
  justify-content: flex-end;
  gap: var(--size-4-2);
  margin-top: var(--size-4-3);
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

/* Denktext des Modells: ein vom Wächter gekappter Link (ohne href) sieht aus wie Text. Die zwei Regeln von STREAM_AREA_CSS (obsidian-kit 0.72.0,
   dort unter .okit-stream-body) mit eigenem Vorfahren; ein Link mit href bleibt unverändert. */
.transmute-reasoning-body a:not([href]) { color: inherit; text-decoration: none; cursor: inherit; }
.transmute-reasoning-body a.external-link:not([href]) { background-image: none; padding-right: 0; }

/* Kit-Status-Indikator (obsidian-kit src/obsidian/status-indicator.ts, STATUS_INDICATOR_CSS, 0.95.0): von request-section mitgezogen. */
`,
  STATUS_INDICATOR_CSS.trim(),
  `/* Gezeichnet von Anwenden und Zurueckholen (Welle 42): Stand-Browser und Laeufe-Liste (Kit), Dialog Aenderungen pruefen samt Pruefliste. */`,
  VERSION_LIST_CSS.trim(),
  SNAPSHOT_BROWSER_CSS.trim(),
  SEGMENTED_CONTROL_CSS.trim(),
  REVIEW_LIST_CSS.trim(),
  CHANGE_REVIEW_CSS.trim(),
  PROMPT_TEXT_CSS.trim(),
  `.transmute-pinned-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--size-4-2); }`,
  `.transmute-runs-link { align-self: flex-start; }`,
  `
`,
  // Innenabstand und Trennlinie der Block-Wirte im Einstellungs-Tab (Kit 0.117.0; der Traeger hatte die Konstante noch nicht vendort).
  SETTING_BODY_HOST_CSS,
].join("");
