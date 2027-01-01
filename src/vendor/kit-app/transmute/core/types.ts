// vendored from obsidian-kit@0.178.0, src/apps/transmute/core/types.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { Listed } from "./anchor";
import type { Written } from "./rule-origin";
import type { RuleProblem as PatternProblem } from "../../../kit/regex-compile";
import type { RegexHit } from "../../../kit/regex-execute";
import type { ProbeFinding } from "../../../kit/regex-relax";

/**
 * Warum eine Regel nicht ausgefuehrt werden konnte (code-kit `regex-compile`).
 *
 * Im Modell-Pfad wird daraus ein Fehlerzustand — dort gibt es nichts zu tippen, an dem
 * man es reparieren koennte. Im Handpfad lebt es dagegen IM Stand, weil das Panel beim
 * Tippen nicht aus der Vorschau fliegen darf.
 */
/** `unchecked`: es liess sich kein Worker starten, das Muster wurde nicht geprueft und gilt als abgelehnt. */
/** `growth`: allein die Wachstumsprobe hat abgelehnt. */
export type RuleProblem = Exclude<PatternProblem, { kind: "too-slow" }> | (Extract<PatternProblem, { kind: "too-slow" }> & { growth?: boolean }) | { kind: "unchecked" };

/** Die vom Modell gelieferte Regel, nach dem JSON-Vertrag. */
export type RuleDraft = {
  regex: string;
  flags: string;
  replacement: string;
  explanation: string;
};

/** Ein einzelner Treffer im Scope-Text (code-kit `regex-execute`). */
export type Hit = RegexHit;

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/**
 * Warum ein Muster nichts trifft — auf Anforderung, nicht von selbst.
 *
 * Sie gehoert zu genau dem Muster, das sie erklaert: Beim naechsten Tastendruck faellt
 * sie weg, wie die Modell-Erklaerung seit 0.3.0. Eine Diagnose fuer \d{4}-\d{2} sagt
 * nichts ueber \d{4}\.\d{2}.
 */
export type Diagnosis =
  | { kind: "running" }
  | { kind: "done"; findings: ProbeFinding[]; text: string; fix: RuleDraft | null }
  | { kind: "failed"; messageKey: string; args: string[] };

/**
 * Woher eine Regel stammt.
 *
 * "fix" ist ein vom Modell vorgeschlagener und von der Nutzer:in uebernommener
 * Reparaturvorschlag — weder Modellzug noch Handarbeit. Der Unterschied ist nicht
 * kosmetisch: `buildRefinePrompt` erzaehlte dem Modell sonst, die Regel sei von Hand
 * geaendert worden, und das waere schlicht unwahr.
 */
export type RuleSource = "model" | "manual" | "fix";

/** Eine Runde im Nachschaerf-Verlauf. */
export type Round = { instruction: string; draft: RuleDraft | null; source: RuleSource };

/**
 * Ein Stand im Verlauf: was eingegeben wurde und was dabei herauskam.
 *
 * Datenmodell uebernommen aus image-to-markdown (`refine: { base, rounds, selected }`,
 * `src/img_to_md_state.ts`). Dort haelt eine Runde den Ergebnistext, hier die Regel samt
 * ihrer Treffer — die Auswahl-Haekchen gehoeren zum Stand, nicht zur Sitzung, sonst
 * verliert ein Rueckwechsel sie.
 */
export type Version = {
  instruction: string;
  rule: RuleDraft;
  hits: Hit[];
  selected: boolean[];
  timedOutAtLine: number | null;
  /** Woher die Regel stammt — steuert die Beschriftung im Verlauf und ob eine
   *  Handbearbeitung diesen Stand aendert oder einen neuen anhaengt. */
  source: RuleSource;
  /** Wer die Ersetzungen dieser Runde und ihrer Vorgänger geschrieben hat (`core/rule-origin`). */
  written?: readonly Written[];
  /** Der Probelauf im Worker laeuft noch: nichts gerechnet, nichts anwendbar. */
  pending?: boolean;
  /** Das Muster, fuer das die Risiko-Warnung quittiert wurde. Null = keine Quittung.
   *  Bewusst der Pattern-String und kein Ja/Nein: eine Freigabe fuer (a+)+b sagt nichts
   *  ueber (a+)+bc. */
  riskAccepted: string | null;
  /** Das Muster wurde von Hand getippt (nicht nur geladen oder vom Modell): nur dann gibt es nach der Wachstumsprobe „Trotzdem ausfuehren“. */
  typed?: boolean;
  /** Das getippte Muster, fuer das die Wachstumsprobe abgewaehlt wurde; der Probelauf am Text bleibt. */
  growthAccepted?: string | null;
  /** Die letzte Liste, in der die Person etwas abgewaehlt hat, solange nicht jede ihrer Stellen in `hits` wiedergefunden ist (`carryLayers`). Mehrere, die juengste zuerst, wenn sie danach in einem
   *  Ausschnitt derselben Notiz gewaehlt hat. */
  carried?: readonly Listed[];
  /** Seit `carried` hat die Person in der gezeigten Liste selbst gewaehlt: Die gilt vor den uebernommenen (`evaluateVersion`). `part`: Gezeigt war nur ein Ausschnitt
   *  der Notiz (Bereich „Auswahl“). */
  picked?: "all" | "part";
  /** Warum dieser Stand keine Treffer hat. Nur im Handpfad besetzt. */
  problem: RuleProblem | null;
  /** Gedankengang des Modells, falls es einen geliefert hat. */
  reasoning: string | null;
  /** finish_reason war "length" — der Text ist verwertbar, aber am Token-Limit
   *  abgeschnitten. Nur im Modellpfad je true; Hand- und Fix-Staende laufen nie ans Limit. */
  truncated: boolean;
  /** Die angeforderte Diagnose zu diesem Muster, oder null. */
  diagnosis: Diagnosis | null;
  /** Klammert diesen Stand mit einer spaeteren Diagnose zu EINEM llm-lab-Turn — die
   *  Diagnose gehoert fachlich zum vorangehenden Aufruf, der diesen Stand erzeugt hat
   *  (Entscheidung Johannes 2026-09-17, Task „llm-lab als Konsument anschliessen"). */
  turnId: string;
};
