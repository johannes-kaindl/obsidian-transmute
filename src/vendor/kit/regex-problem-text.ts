// vendored from obsidian-kit@0.171.0, src/pure/regex-problem-text.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Uebersetzt code-kit `RuleProblem` (warum ein Muster nicht laeuft) in einen Satz. Fachfreie Vorgaben en/de; ein Plugin ueberschreibt je Schluessel mit seinem eigenen `t`.
import type { RuleProblem } from "./regex-compile";
import type { RegexRiskRule } from "./user-regex";

export type RuleProblemKey = "error.syntax" | "error.flags" | "error.tooMany" | "error.tooSlow" | `risk.${RegexRiskRule}`;

const TEXTS: Record<"en" | "de", Record<RuleProblemKey, string>> = {
  en: {
    "error.syntax": "The pattern is not valid: {0}",
    "error.flags": "The pattern uses an unknown or contradicting flag: {0}",
    "error.tooMany": "More than {0} matches. The pattern is too broad.",
    "error.tooSlow": "The pattern was not run: the probe on {0} characters took {1} ms, and on the longest line ({2} characters) it might never finish.",
    "risk.nested-quantifier": "The pattern nests quantifiers, which can hang the app.",
    "risk.quantified-alternation": "The pattern repeats overlapping alternatives, which can hang the app.",
    "risk.unbounded-backreference": "The pattern repeats a backreference without a bound.",
    "risk.overlapping-alternation": "The pattern repeats alternatives of which one starts like another, which can hang the app.",
    "risk.adjacent-quantifiers": "The pattern repeats the same item twice in a row without a bound, which can hang the app.",
  },
  de: {
    "error.syntax": "Das Muster ist ungültig: {0}",
    "error.flags": "Das Muster hat ein unbekanntes oder widersprüchliches Flag: {0}",
    "error.tooMany": "Mehr als {0} Treffer. Das Muster ist zu allgemein.",
    "error.tooSlow": "Das Muster wurde nicht ausgeführt: Die Probe auf {0} Zeichen brauchte {1} ms, auf der längsten Zeile ({2} Zeichen) käme es womöglich nie zurück.",
    "risk.nested-quantifier": "Das Muster verschachtelt Quantoren, das kann die App blockieren.",
    "risk.quantified-alternation": "Das Muster wiederholt überlappende Alternativen, das kann die App blockieren.",
    "risk.unbounded-backreference": "Das Muster wiederholt eine Rückreferenz ohne Obergrenze.",
    "risk.overlapping-alternation": "Das Muster wiederholt Alternativen, von denen eine wie eine andere beginnt, das kann die App blockieren.",
    "risk.adjacent-quantifiers": "Das Muster wiederholt dasselbe Zeichen zweimal hintereinander ohne Obergrenze, das kann die App blockieren.",
  },
};

export function ruleProblemText(problem: RuleProblem, lang: "en" | "de", t?: (key: RuleProblemKey, ...args: string[]) => string | null): string {
  const [key, args]: [RuleProblemKey, string[]] =
    problem.kind === "syntax" ? ["error.syntax", [problem.message]]
    : problem.kind === "flags" ? ["error.flags", [problem.message]]
    : problem.kind === "risky" ? [`risk.${problem.rule}`, []]
    : problem.kind === "too-many" ? ["error.tooMany", [String(problem.limit)]]
    : ["error.tooSlow", [String(problem.sampleChars), String(Math.round(problem.ms)), String(problem.longestLine)]];
  return t?.(key, ...args) ?? TEXTS[lang][key].replace(/\{(\d)\}/g, (_, i: string) => args[Number(i)] ?? "");
}
