// vendored from code-kit@0.124.0, src/ts/pure/regex-probe.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Origin: obsidian-plugins `obsidian-kit/src/apps/transmute/core/regex/probe.ts`, moved for the second user (the pseudonymizer). The code is the
// original's; the rule parameter is the structural minimum `RegexRule`.
import { effectiveFlags, type RegexRule } from "./regex-compile";

/**
 * Length of the excerpt that is probed.
 *
 * Small enough that the probe itself is not the bomb: the search space of a nested quantifier grows exponentially with the input, at 20 characters that
 * is about a million steps (milliseconds), at 40 it would be trillions.
 */
export const PROBE_CHARS = 20;

export type ProbeOptions = { now: () => number; budgetMs: number };

export type ProbeResult =
  | { ok: true }
  | { ok: false; ms: number; sampleChars: number; longestLine: number };

/**
 * Canary run before a risky pattern the user has released.
 *
 * Obsidian allows no web workers, so a running match can NOT be cancelled, and the time budget of `runRule` only takes effect between lines. One match
 * that runs away on ONE line never returns and freezes the window (seen for real).
 *
 * So it is measured first: the same pattern runs on a short excerpt of the longest line. The effort grows exponentially with the length, so a probe
 * that is already slow here is practically endless on the full line. The reverse does not hold: a pattern that passes can still run away on much longer
 * lines. The probe is a brake, not a guarantee.
 */
export function probeRisky(rule: RegexRule, text: string, opts: ProbeOptions): ProbeResult {
  let re: RegExp;
  try {
    re = new RegExp(rule.regex, effectiveFlags(rule.flags));
  } catch {
    // Broken syntax is no runtime risk; `evaluate` answers that.
    return { ok: true };
  }

  const lines = text.split("\n");
  let longestLine = 0;
  let longest = "";
  for (const line of lines) {
    if (line.length > longestLine) {
      longestLine = line.length;
      longest = line;
    }
  }

  const sample = longest.slice(0, PROBE_CHARS);
  const start = opts.now();
  re.lastIndex = 0;
  // One exec is enough: the expensive part is the first failing match attempt.
  re.exec(sample);
  const ms = opts.now() - start;

  if (ms >= opts.budgetMs) {
    return { ok: false, ms, sampleChars: sample.length, longestLine };
  }
  return { ok: true };
}
