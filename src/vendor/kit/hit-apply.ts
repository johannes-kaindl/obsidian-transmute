// vendored from code-kit@0.144.0, src/ts/pure/hit-apply.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Origin: obsidian-plugins `obsidian-kit/src/apps/transmute/core/vault/apply.ts`, moved for the second user (the pseudonymizer). The code is the
// original's, but for the refusal of overlapping hits.
import type { RegexHit } from "./regex-execute";

/**
 * Is this still the same set of hits?
 *
 * The RESULT is checked, not the text: a linter that writes `updated:` into the frontmatter on save shifts every offset without anything having changed
 * for the rule. (A shifted hit counts as different, because the offsets are what gets written.) A comparison of the text would turn that into "the note
 * has changed" (a regression once).
 */
export function sameHits(a: RegexHit[], b: RegexHit[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i];
    return y !== undefined && x.start === y.start && x.end === y.end
      && x.matched === y.matched && x.replacement === y.replacement;
  });
}

/**
 * Replaces the selected hits from the back to the front.
 *
 * Every replacement changes the length of the text; working from the front makes all later offsets invalid with the first cut.
 *
 * The selected hits must not overlap, and no two of them may start at the same offset (an insertion and a replacement there have no order): otherwise it
 * THROWS an `Error` (offsets only, no text) instead of writing a mangled text. Hits that touch are fine, and the hits of ONE `runRule` run with `g` never
 * collide; hits merged from several runs can.
 */
export function applyHitsToText(text: string, hits: RegexHit[], selected: boolean[]): string {
  const chosen = hits
    .filter((_, i) => selected[i] === true)
    .slice()
    .sort((a, b) => b.start - a.start || b.end - a.end);

  chosen.forEach((h, i) => {
    const later = chosen[i - 1];
    if (later !== undefined && (h.end > later.start || h.start === later.start)) {
      throw new Error(`applyHitsToText: selected hits overlap ([${h.start},${h.end}) and [${later.start},${later.end}))`);
    }
  });

  let out = text;
  for (const h of chosen) {
    out = out.slice(0, h.start) + h.replacement + out.slice(h.end);
  }
  return out;
}
