// vendored from obsidian-kit@0.171.0, src/apps/transmute/core/llm/prompt.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { getLang, type Lang } from "../../../../kit/i18n";
import { isMultilinePattern } from "../../../../kit/regex-compile";
import type { ProbeFinding, ProbeKind } from "../../../../kit/regex-relax";
import type { ChatMessage, Hit, Round, RuleDraft } from "../types";
import { effectivePrompt, fillPromptPlaceholders } from "../../../../kit/prompt-override";
import { capText } from "../../../../kit/text-clip";

/** Sprachname, wie ein Modell ihn versteht — ein ISO-Code ist dafuer zu leise. */
export function languageName(lang: Lang): string {
  return lang === "de" ? "German" : "English";
}

/**
 * Die Zielsprache wird genannt, nicht erraten.
 *
 * „In the user's language" laesst das Modell aus der Anweisung schliessen — bei kurzen
 * oder gemischtsprachigen Eingaben raet es dann falsch, und die Erklaerung kommt englisch
 * in einer deutschen Oberflaeche an (beobachtet 2026-07-27). Die Sprache der Oberflaeche
 * ist bekannt; sie zu verschweigen ist eine Informationsluecke, kein Feature.
 */
/** Der mitgelieferte Systemprompt der Regel-Erzeugung. `{{language}}` ist die Sprache der Oberfläche. */
export const SYSTEM_PROMPT_TEMPLATE = [
  "You turn a plain-language editing instruction into a JavaScript regular expression.",
  "",
  "Answer with a single JSON object and nothing else. No prose, no code fence.",
  "Fields:",
  '  "regex"       — the pattern, WITHOUT delimiters, escaped for JSON.',
  '  "flags"       — any of gimsu. Use "i" for case-insensitive. "g" is added automatically.',
  '  "replacement" — the replacement string. Use $1, $2 for capture groups, $& for the whole match.',
  '  "explanation" — ONE short sentence describing what the pattern matches.',
  "",
  "Rules:",
  "- Write the explanation in {{language}}. Answer in {{language}}.",
  "- Prefer a pattern that works line by line. Only use multi-line constructs when asked for.",
  "- Never use nested quantifiers such as (a+)+ — they can hang the editor.",
  "- Match exactly what was asked for and nothing more. When in doubt, match less.",
].join("\n");

/** Die Form, die `SYSTEM_PROMPT_TEMPLATE` verlangt, als JSON-Schema für die Regel-Aufrufe. Die Diagnose geht ohne Schema raus: dort ist auch Prosa eine Antwort. */
export const RULE_RESPONSE_SCHEMA = {
  name: "regex_rule",
  schema: {
    type: "object",
    properties: { regex: { type: "string" }, flags: { type: "string" }, replacement: { type: "string" }, explanation: { type: "string" } },
    required: ["regex", "flags", "replacement", "explanation"],
    additionalProperties: false,
  },
} as const;

function systemPrompt(lang: Lang, own: string): string {
  return fillPromptPlaceholders(effectivePrompt(own, SYSTEM_PROMPT_TEMPLATE), { language: languageName(lang) });
}

export function sampleForPrompt(text: string, maxChars: number): string {
  return capText(text, maxChars, "\n…");
}

export function sampleHits(hits: Hit[], max: number, maxChars: number): string[] {
  return hits.slice(0, max).map((h) => {
    return `- ${capText(h.before, maxChars)}  →  ${capText(h.after, maxChars)}`;
  });
}

/** Optionales Ziel-Muster aus dem zweiten Eingabefeld (Setting showTargetField).
 *  Leer = weglassen, nicht als leere Zeile mitschicken. */
function targetLine(target: string): string[] {
  return target.trim().length === 0 ? [] : [`The replacement should produce: ${target.trim()}`, ""];
}

export function buildInitialPrompt(
  instruction: string,
  sample: string,
  target = "",
  lang: Lang = getLang(),
  own = "",
): ChatMessage[] {
  return [
    { role: "system", content: systemPrompt(lang, own) },
    {
      role: "user",
      content: [
        `Instruction: ${instruction}`,
        "",
        ...targetLine(target),
        "Here is a sample of the text it will run on:",
        "---",
        sample,
        "---",
      ].join("\n"),
    },
  ];
}

export function buildRefinePrompt(
  rounds: Round[],
  refinement: string,
  hits: Hit[],
  sample: string,
  target = "",
  lang: Lang = getLang(),
  own = "",
): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: "system", content: systemPrompt(lang, own) }];
  for (const round of rounds) {
    if (round.source === "fix") {
      // Die Wahrheit: der Vorschlag kam vom Modell und wurde uebernommen. „Von Hand
      // geaendert" waere hier falsch und wuerde die naechste Runde in die Irre fuehren.
      messages.push({ role: "user", content: `I accepted your suggested fix: ${JSON.stringify(round.draft)}` });
      continue;
    }
    if (round.source === "manual") {
      // Eine Handrunde hat keine Anweisung — sie IST das Ergebnis. Ein leerer
      // "Instruction:"-Zug wuerde das Modell zum Erfinden einladen.
      messages.push({ role: "user", content: `I edited the rule by hand to: ${JSON.stringify(round.draft)}` });
      continue;
    }
    messages.push({ role: "user", content: `Instruction: ${round.instruction}` });
    if (round.draft !== null) {
      messages.push({ role: "assistant", content: JSON.stringify(round.draft) });
    }
  }
  const samples = sampleHits(hits, 3, 120);
  messages.push({
    role: "user",
    content: [
      samples.length > 0 ? "Your pattern matched these lines:" : "Your pattern matched nothing.",
      ...samples,
      "",
      `Now refine it: ${refinement}`,
      "",
      ...targetLine(target),
      "Sample of the text:",
      "---",
      sample,
      "---",
    ].join("\n"),
  });
  return messages;
}

/** Der Schluss der Rueckfrage bei ungueltiger Antwort; Anfang, Problem und die kaputte Antwort baut `buildRetryMessages` des Kits. */
export const RETRY_INSTRUCTION = "Answer again with a single valid JSON object and nothing else.";

/**
 * Die gemessenen Befunde in Saetze, die das Modell lesen kann.
 *
 * Bewusst englisch und bewusst als Tatsachenbehauptung: Das ist kein UI-Text, sondern
 * Beweismaterial. Die Uebersetzung fuer die Anzeige liegt in den i18n-Strings.
 */
const FINDING_TEXT: Record<ProbeKind, string> = {
  "ignore-case": "the same pattern matches when upper- and lowercase are ignored",
  "no-anchors": "the same pattern matches once the ^ / $ anchors are removed",
  "no-boundaries": "the same pattern matches once the \\b word boundaries are removed",
  "loose-space": "the same pattern matches when a literal space may be several whitespace characters",
};

/** Steht bei den Befunden, nicht im Systemprompt: den darf man ersetzen, und ohne Messung waere der Satz falsch. */
const FINDINGS_ARE_FACTS = "These measurements are facts. Do not contradict them.";

function findingLines(findings: ProbeFinding[] | null): string[] {
  // `null`: nicht gemessen, also auch nichts darueber behaupten.
  if (findings === null) return [];
  if (findings.length === 0) {
    return [
      "I ran the pattern again with each of these conditions relaxed, one at a time,",
      "against the WHOLE text: ignore case, drop anchors, drop word boundaries,",
      "allow flexible whitespace. None of these relaxations produced a match either.",
      FINDINGS_ARE_FACTS,
    ];
  }
  return [
    "I measured this against the WHOLE text (not just the sample below):",
    ...findings.map((finding) => {
      const where = finding.line === null ? "many times" : `in line ${finding.line + 1}`;
      return `- ${FINDING_TEXT[finding.kind]} — ${where}.`;
    }),
    FINDINGS_ARE_FACTS,
  ];
}

/**
 * Wie das Muster wirklich laeuft — das Modell kann es nicht wissen.
 *
 * `runRule` geht zeilenweise vor; `^` und `$` verankern deshalb pro **Zeile**, nicht am
 * Dokument. Ohne diesen Satz erklaert ein Modell den Anker als Textanfang und begruendet
 * das Nicht-Treffen mit dem YAML-Frontmatter (beobachtet bei qwen3.6-35b, 2026-07-30) —
 * eine Erklaerung, die plausibel klingt und falsch ist. Wer an diesem Plugin Regex lernt,
 * lernt es dann falsch.
 *
 * Bei s-/m-Flag oder \n im Muster laeuft der Volltext-Pfad, und dann gilt das Gegenteil.
 */
function executionMode(rule: RuleDraft): string {
  return isMultilinePattern(rule)
    ? "This pattern runs against the whole text at once, so ^ and $ anchor to the whole text."
    : "The pattern is executed line by line, so ^ and $ anchor to the start and end of each line — never to the beginning of the document. Do not explain a failure by what stands at the top of the file.";
}

const DIAGNOSE_RULES = [
  "Answer with a single JSON object and nothing else. No code fence.",
  "Fields:",
  '  "diagnosis" — one to three short sentences saying why the pattern finds nothing.',
  '  "fix"       — a corrected rule as {"regex": "…", "flags": "…", "replacement": "…"},',
  "                or null.",
  "",
  "Rules:",
  '- Use null for "fix" when the text simply contains nothing of the kind. Do NOT invent',
  "  a pattern in that case — saying so plainly is the more useful answer.",
  "- Be concrete: name the character or condition that fails, not the concept.",
  "- Never use nested quantifiers such as (a+)+ — they can hang the editor.",
];

/** Der mitgelieferte Systemprompt der Diagnose. `{{language}}` ist die Sprache der Oberfläche, `{{mode}}` der Satz, wie das Muster läuft. */
export const DIAGNOSE_PROMPT_TEMPLATE = [
  "You explain why a JavaScript regular expression found no matches in a text,",
  "and suggest a correction when one is warranted.",
  "",
  "Answer in {{language}}.",
  "",
  "{{mode}}",
  "",
  ...DIAGNOSE_RULES,
].join("\n");

/**
 * Warum ein Muster nichts trifft — mit dem Gemessenen als Grundlage.
 *
 * Das Modell sieht den Text nur als Probe. Die Sonden-Befunde stammen dagegen vom ganzen
 * Text; sie stehen deshalb VOR der Probe im Prompt und sind ausdruecklich als Tatsachen
 * ausgewiesen. Ohne sie koennte das Modell behaupten, im Text stehe nichts dergleichen,
 * waehrend in Zeile 400 etwas steht.
 */
export function buildDiagnosePrompt(
  rule: RuleDraft,
  findings: ProbeFinding[] | null,
  sample: string,
  instruction: string,
  lang: Lang = getLang(),
  own = "",
): ChatMessage[] {
  const system = fillPromptPlaceholders(effectivePrompt(own, DIAGNOSE_PROMPT_TEMPLATE), { language: languageName(lang), mode: executionMode(rule) });

  const intent = instruction.trim().length === 0 ? [] : [`The user asked for: ${instruction.trim()}`, ""];

  return [
    { role: "system", content: system },
    {
      role: "user",
      content: [
        `Pattern: /${rule.regex}/${rule.flags}`,
        `Replacement: ${rule.replacement}`,
        "It found nothing.",
        "",
        ...intent,
        ...findingLines(findings),
        "",
        "Sample of the text:",
        "---",
        sample,
        "---",
      ].join("\n"),
    },
  ];
}
