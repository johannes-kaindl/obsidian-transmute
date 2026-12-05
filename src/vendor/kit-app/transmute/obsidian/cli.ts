// vendored from obsidian-kit@0.127.0, src/apps/transmute/obsidian/cli.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// The plugin's actions at the Obsidian CLI (`transmute:<name>`), under the contract of the kit (`cli-actions`).
// Every action only reads. The plugin promises that you review every match before anything is written, so the command line has previews
// and no action that applies a rule: applying stays in the panel. Each action translates parameters into the call the panel makes and the
// result into an answer. The answers are English and do not go through the plugin's i18n.
import type { App, TFile } from "obsidian";
import { effectiveFlags, isMultilinePattern } from "../core/regex/compile";
import { TransmuteSession, type SessionOptions } from "../core/session";
import { MAX_HITS, type TransmuteSettings } from "../core/settings";
import type { Hit, RuleDraft, RuleProblem, Version } from "../core/types";
import { clipContext } from "../../../kit/clip-context";
import { CliActionError, cliNumberParam, cliStateText, type CliOutcome } from "../../../kit/cli-contract";
import { cliTargetLabel, type CliAction, type CliCall } from "../../../kit-obsidian/cli-actions";
import { listCandidates, makeReader } from "./vault-io";

/** What `transmute:status` shows: settings and counts. No endpoint address, no key, no model, nothing from a note or a saved rule. */
export function cliState(s: TransmuteSettings): Record<string, unknown> {
  return {
    saved_rules: s.presets.length,
    default_scope: cliStateText(String(s.defaultScope)),
    show_target_field: s.showTargetField === true,
    sample_chars: s.sampleChars,
    budget_ms: s.budgetMs,
    confirm_threshold: s.confirmThreshold,
    max_hits: MAX_HITS,
    local_endpoints: s.endpoints.length,
  };
}

const plural = (n: number, word: string, many = `${word}s`): string => `${n} ${n === 1 ? word : many}`;
const shownOf = (shown: number, total: number): string => (shown < total ? ` (showing ${shown}; raise limit= for more)` : "");

function listRules(settings: TransmuteSettings, call: CliCall): CliOutcome {
  const limit = cliNumberParam(call.values, "limit", { fallback: 100, min: 1, max: 1000, whole: true });
  const rules = settings.presets.slice(0, limit).map((p) => ({ id: p.id, name: p.name, regex: p.regex, flags: p.flags, replacement: p.replacement }));
  const total = settings.presets.length;
  return {
    summary: `${plural(total, "saved rule")}${shownOf(rules.length, total)}.`,
    details: rules.map((r) => `${r.id}: ${r.name === "" ? "(no name)" : r.name} /${r.regex}/${r.flags} -> ${JSON.stringify(r.replacement)}`),
    effect: "none",
    data: { count: total, rules },
  };
}

/** A value parameter that may be left out, but not given empty: an empty filter would silently be none. */
function filterValue(call: CliCall, name: string): string | null {
  const raw = call.values[name];
  if (raw === undefined) return null;
  const value = raw.trim();
  if (value === "") throw new CliActionError("usage", `parameter "${name}" is empty`, "Leave it out to not filter by it.");
  return value;
}

function candidates(app: App, call: CliCall): CliOutcome {
  const limit = cliNumberParam(call.values, "limit", { fallback: 100, min: 1, max: 10000, whole: true });
  const target = call.target;
  const recursive = call.flags["no-subfolders"] !== true;
  if (!recursive && target?.kind !== "folder") throw new CliActionError("usage", "no-subfolders needs a folder", "Give folder= as well.");
  const tag = filterValue(call, "tag");
  const key = filterValue(call, "field");
  const value = filterValue(call, "field-value");
  if ((key === null) !== (value === null)) throw new CliActionError("usage", "field= and field-value= only work together", "Give both, the property and the value it has.");
  const found = listCandidates(app, {
    folder: target?.kind === "folder" ? (target.folder.isRoot() ? "" : target.folder.path) : null,
    includeSubfolders: recursive,
    tag,
    field: key === null || value === null ? null : { key, value },
  });
  const notes = found.slice(0, limit);
  const total = app.vault.getMarkdownFiles().length;
  // The root folder without its subfolders is not the whole vault.
  const where = target === null ? "the whole vault" : !recursive && target.kind === "folder" && target.folder.isRoot() ? "the root folder" : cliTargetLabel(target);
  const filters = `${recursive ? "" : " without subfolders"}${tag === null ? "" : `, tag ${tag}`}${key === null ? "" : `, ${key} = ${value}`}`;
  return {
    summary: `${found.length} of ${plural(total, "note")} are in scope: ${where}${filters}${shownOf(notes.length, found.length)}.`,
    details: notes,
    effect: "none",
    data: { count: found.length, vault_notes: total, notes },
  };
}

function targetNote(call: CliCall): TFile {
  if (call.target?.kind !== "file") throw new CliActionError("usage", "this action needs one note", "Give path= or file=.");
  const file = call.target.file;
  if (file.extension !== "md") throw new CliActionError("usage", `${file.path} is not a Markdown note`, "Give a note (.md).");
  return file;
}

/**
 * The rule against one text, through the same steps as a rule typed or loaded in the panel: a session of its own (the panel's session is not
 * touched, no model is asked), and for `allow-risky` the "Run it anyway" step, which probes the pattern on a short sample first.
 */
function asInThePanel(rule: Omit<RuleDraft, "explanation">, text: string, allowRisky: boolean, options: SessionOptions): Version {
  const session = new TransmuteSession(
    {
      complete: () => Promise.reject(new Error("no model is asked at the command line")),
      now: () => performance.now(),
      newTurnId: () => "cli",
    },
    () => options,
  );
  session.startManual();
  session.editRule(rule, text);
  if (allowRisky && session.activeVersion?.problem?.kind === "risky") session.acceptRisk(text);
  const version = session.activeVersion;
  if (version === null) throw new CliActionError("failed", "the rule could not be evaluated");
  return version;
}

function problemError(problem: RuleProblem): CliActionError {
  switch (problem.kind) {
    case "syntax":
      return new CliActionError("usage", `the pattern is not valid: ${problem.message}`, "Correct regex=.");
    case "flags":
      return new CliActionError("usage", `unknown or contradicting flag: ${problem.message}`, "Correct flags= (d g i m s u v y).");
    case "risky":
      return new CliActionError("refused", `the pattern was not run, it can hang the app (${problem.rule})`, "Simplify it, or give allow-risky to run it after a short probe.");
    case "too-many":
      return new CliActionError("refused", `more than ${problem.limit} matches, the pattern is too broad`, "Narrow the pattern down.");
    case "too-slow":
      return new CliActionError("refused", `the pattern was not run, the probe on ${problem.sampleChars} characters took ${Math.round(problem.ms)} ms`, "Simplify the pattern.");
  }
}

/** One match as the panel shows it: the words around it, not the whole line. A multi-line pattern has no line of its own, only an offset. */
function shownHit(hit: Hit, multiline: boolean): { line: number | null; offset: number; match: string; replacement: string; lead: string; lag: string } {
  const { lead, lag } = clipContext(hit.before, hit.start - hit.lineStart, hit.end - hit.lineStart);
  return { line: multiline ? null : hit.line + 1, offset: hit.start, match: hit.matched, replacement: hit.replacement, lead, lag };
}

async function previewRule(
  settings: TransmuteSettings,
  call: CliCall,
  rule: Omit<RuleDraft, "explanation">,
  extra: Record<string, unknown> = {},
): Promise<CliOutcome> {
  const limit = cliNumberParam(call.values, "limit", { fallback: 50, min: 1, max: MAX_HITS, whole: true });
  const file = targetNote(call);
  const text = await makeReader(call.app)(file.path);
  if (text === null) throw new CliActionError("failed", `${file.path} cannot be read`);
  const version = asInThePanel(rule, text, call.flags["allow-risky"] === true, {
    sampleChars: settings.sampleChars, budgetMs: settings.budgetMs, maxHits: MAX_HITS,
  });
  if (version.problem !== null) throw problemError(version.problem);
  const multiline = isMultilinePattern(version.rule);
  const flags = effectiveFlags(version.rule.flags);
  const total = version.hits.length;
  const hits = version.hits.slice(0, limit).map((h) => shownHit(h, multiline));
  const stoppedAt = version.timedOutAtLine === null ? null : version.timedOutAtLine + 1;
  const incomplete = stoppedAt === null ? "" : `; the time budget ran out at line ${stoppedAt}, the list is incomplete`;
  return {
    summary: `${plural(total, "match", "matches")} of /${version.rule.regex}/${flags} in ${file.path}${shownOf(hits.length, total)}${incomplete}. Nothing was written.`,
    details: hits.map((h) => `${h.line === null ? `offset ${h.offset}` : `line ${h.line}`}: ${JSON.stringify(h.match)} -> ${JSON.stringify(h.replacement)}`
      + ` in ${JSON.stringify(`${h.lead}${h.match}${h.lag}`)}`),
    effect: "none",
    data: {
      ...extra, note: file.path, regex: version.rule.regex, flags, replacement: version.rule.replacement,
      count: total, complete: stoppedAt === null, stopped_at_line: stoppedAt, hits,
    },
  };
}

function previewSaved(settings: TransmuteSettings, call: CliCall): Promise<CliOutcome> {
  const id = call.values.id ?? "";
  const preset = settings.presets.find((p) => p.id === id);
  if (preset === undefined) throw new CliActionError("not-found", `no saved rule with the id "${cliStateText(id)}"`, "transmute:presets lists the ids.");
  if (preset.regex === "") throw new CliActionError("refused", `the saved rule "${cliStateText(id)}" has no pattern`, "Give it one in the settings of the plugin.");
  return previewRule(settings, call, { regex: preset.regex, flags: preset.flags, replacement: preset.replacement }, { id: preset.id, name: preset.name });
}

const ALLOW_RISKY = { name: "allow-risky", description: "Run a pattern that is flagged as risky (it can hang the app), after a short probe." };
const HIT_LIMIT = { name: "limit", value: "<n>", description: `How many matches to list, 1 to ${MAX_HITS} (default 50).` };
const REVIEW_STAYS = "Writes nothing; applying stays in the panel, where you review every match.";

/** The actions of this plugin, all of them reading. `current` is read once per call. */
export function transmuteCliActions(current: () => TransmuteSettings): CliAction[] {
  return [
    {
      name: "presets",
      description: "List the saved rules of the library (id, name, pattern, flags, replacement).",
      writes: false,
      params: [{ name: "limit", value: "<n>", description: "How many rules to list, 1 to 1000 (default 100)." }],
      run: (call) => listRules(current(), call),
    },
    {
      name: "candidates",
      description: "List the notes a run over a folder or the vault would look at, with the panel's filters; without folder= the whole vault. No rule is run.",
      writes: false,
      scope: ["folder", "all"],
      params: [
        { name: "tag", value: "<tag>", description: "Only notes with this tag or a tag below it." },
        { name: "field", value: "<property>", description: "Only notes whose property has the value of field-value=." },
        { name: "field-value", value: "<value>", description: "The value of the property named by field=." },
        { name: "limit", value: "<n>", description: "How many paths to list, 1 to 10000 (default 100)." },
        { name: "no-subfolders", description: "Only the notes directly in the folder of folder=." },
      ],
      run: (call) => candidates(call.app, call),
    },
    {
      name: "preview",
      description: `Show every match of a pattern in one saved note and what would replace it. ${REVIEW_STAYS}`,
      writes: false,
      scope: ["path", "file"],
      params: [
        { name: "regex", value: "<pattern>", description: "The JavaScript regular expression; the flag g is always on.", required: true },
        { name: "flags", value: "<flags>", description: "Further flags, for example i or m." },
        { name: "replacement", value: "<text>", description: "The replacement, with $1, $&, \\n and \\t; left out, a match is replaced by nothing." },
        HIT_LIMIT,
        ALLOW_RISKY,
      ],
      run: (call) => previewRule(current(), call, {
        regex: call.values.regex ?? "", flags: call.values.flags ?? "", replacement: call.values.replacement ?? "",
      }),
    },
    {
      name: "preset-preview",
      description: `Show every match of a saved rule in one saved note and what would replace it. ${REVIEW_STAYS}`,
      writes: false,
      scope: ["path", "file"],
      params: [{ name: "id", value: "<id>", description: "The id of the saved rule, as transmute:presets lists it.", required: true }, HIT_LIMIT, ALLOW_RISKY],
      run: (call) => previewSaved(current(), call),
    },
  ];
}
