// vendored from obsidian-kit@0.170.0, src/apps/transmute/obsidian/cli.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// The plugin's actions at the Obsidian CLI (`transmute:<name>`), under the contract of the kit (`cli-actions`).
// Every action only reads. The plugin promises that you review every match before anything is written, so the command line has previews
// and no action that applies a rule: applying stays in the panel. Each action translates parameters into the call the panel makes and the
// result into an answer. The answers are English and do not go through the plugin's i18n. `preview-vault` runs blocking, one file after the
// other with a pause for the UI in between; the command line has no way to cancel it.
import type { App } from "obsidian";
import { compileRule, effectiveFlags, isMultilinePattern } from "../../../kit/regex-compile";
import { TransmuteSession, type SessionOptions } from "../core/session";
import { growthCheck, problemText, provenReader, runsInTime, type RunCheck } from "../core/model-run";
import { buildSample, chooseSampleSource } from "../core/vault/sample";
import { MAX_HITS, type TransmuteSettings } from "../core/settings";
import type { Hit, RuleDraft, RuleProblem, Version } from "../core/types";
import { clipContext } from "../../../kit/clip-context";
import { runOverFiles, type FileHits } from "../../../kit/file-run";
import { machineReadText } from "../../../kit/machine-read";
import { createMacrotaskPause } from "../../../kit/macrotask-pause";
import { CliActionError, cliCount, cliNumberParam, cliStateText, cliTextParam, type CliOutcome } from "../../../kit/cli-contract";
import { cliTargetLabel, cliTargetNote, type CliAction, type CliCall } from "../../../kit-obsidian/cli-actions";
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

const shownOf = (shown: number, total: number): string => (shown < total ? ` (showing ${shown}; raise limit= for more)` : "");

function listRules(settings: TransmuteSettings, call: CliCall): CliOutcome {
  const limit = cliNumberParam(call.values, "limit", { fallback: 100, min: 1, max: 1000, whole: true });
  const rules = settings.presets.slice(0, limit).map((p) => ({ id: p.id, name: p.name, regex: p.regex, flags: p.flags, replacement: p.replacement }));
  const total = settings.presets.length;
  return {
    summary: `${cliCount(total, "saved rule")}${shownOf(rules.length, total)}.`,
    details: rules.map((r) => `${r.id}: ${r.name === "" ? "(no name)" : r.name} /${r.regex}/${r.flags} -> ${JSON.stringify(r.replacement)}`),
    effect: "none",
    data: { count: total, rules },
  };
}

type Scope = {
  /** The notes of the scope, chosen by the panel's filters. */
  paths: string[];
  vaultNotes: number;
  /** Scope and filters in words, for the summary. */
  words: string;
};

/** The notes of `folder=`/`all` (or the whole vault) with `tag=`, `field=` and `no-subfolders`, as the panel filters them. */
function scopeOf(app: App, call: CliCall): Scope {
  const target = call.target;
  const recursive = call.flags["no-subfolders"] !== true;
  if (!recursive && target?.kind !== "folder") throw new CliActionError("usage", "no-subfolders needs a folder", "Give folder= as well.");
  // An empty filter would silently be none, so the kit refuses it.
  const filterValue = (name: string): string | null => cliTextParam(call.values, name, { hint: "Leave it out to not filter by it." }) ?? null;
  const tag = filterValue("tag");
  const key = filterValue("field");
  const value = filterValue("field-value");
  if ((key === null) !== (value === null)) throw new CliActionError("usage", "field= and field-value= only work together", "Give both, the property and the value it has.");
  const paths = listCandidates(app, {
    folder: target?.kind === "folder" ? (target.folder.isRoot() ? "" : target.folder.path) : null,
    includeSubfolders: recursive,
    tag,
    field: key === null || value === null ? null : { key, value },
  });
  // The root folder without its subfolders is not the whole vault.
  const where = target === null ? "the whole vault" : !recursive && target.kind === "folder" && target.folder.isRoot() ? "the root folder" : cliTargetLabel(target);
  const filters = `${recursive ? "" : " without subfolders"}${tag === null ? "" : `, tag ${tag}`}${key === null ? "" : `, ${key} = ${value}`}`;
  return { paths, vaultNotes: app.vault.getMarkdownFiles().length, words: `${where}${filters}` };
}

function candidates(app: App, call: CliCall): CliOutcome {
  const limit = cliNumberParam(call.values, "limit", { fallback: 100, min: 1, max: 10000, whole: true });
  const found = scopeOf(app, call);
  const notes = found.paths.slice(0, limit);
  return {
    summary: `${found.paths.length} of ${cliCount(found.vaultNotes, "note")} are in scope: ${found.words}${shownOf(notes.length, found.paths.length)}.`,
    details: notes,
    effect: "none",
    data: { count: found.paths.length, vault_notes: found.vaultNotes, notes },
  };
}

/**
 * The rule against one text, through the same steps as a rule typed or loaded in the panel: a session of its own (the panel's session is not
 * touched, no model is asked), and for `allow-risky` the "Run it anyway" step; the caller ran the pattern in the worker before (`refuseSlowRun`).
 */
function asInThePanel(rule: Omit<RuleDraft, "explanation">, text: string, allowRisky: boolean, options: SessionOptions): Version {
  const session = new TransmuteSession(
    {
      complete: () => Promise.reject(new Error("no model is asked at the command line")),
      now: () => performance.now(),
      newTurnId: () => "cli",
    },
    // The caller ran the worker check on exactly this text (`refuseSlowRun`), so no line is cut off.
    () => ({ ...options, proven: () => true }),
  );
  session.startManual();
  session.editRule(rule, text);
  if (allowRisky && session.activeVersion?.problem?.kind === "risky") session.acceptRisk(text);
  const version = session.activeVersion;
  if (version === null) throw new CliActionError("failed", "the rule could not be evaluated");
  return version;
}

/** The pattern comes from the caller, not from the panel: a growth probe on long lines, on top of the guard of the panel. */
async function refuseSlowGrowth(rule: Omit<RuleDraft, "explanation">): Promise<void> {
  // A pattern the guard already calls risky goes its own way: refused, or run with allow-risky after `refuseSlowRun`.
  if (!compileRule(rule).ok) return;
  const growth = await growthCheck(rule);
  if (growth === "no-worker") throw problemError({ kind: "unchecked" });
  if (!growth.ok) throw problemError({ kind: "too-slow", growth: true, ms: growth.ms, sampleChars: growth.sampleChars, longestLine: growth.longestLine });
}

function problemError(problem: RuleProblem): CliActionError {
  const message = problemText(problem, "en");
  switch (problem.kind) {
    case "syntax":
      return new CliActionError("usage", message, "Correct regex=.");
    case "flags":
      return new CliActionError("usage", message, "Correct flags= (d g i m s u v y).");
    case "risky":
      return new CliActionError("refused", message, "Simplify it, or give allow-risky to run it, checked in a background worker first.");
    case "too-many":
      return new CliActionError("refused", message, "Narrow the pattern down.");
    case "too-slow":
      return new CliActionError("refused", message, "Simplify the pattern.");
    case "unchecked":
      return new CliActionError("refused", message, "Run it in the panel on a device that can start a background worker.");
  }
}

/** The worker check of one call: a pattern the worker did not finish on `text` is refused, and so is one for which no worker started. */
async function refuseSlowRun(rule: Omit<RuleDraft, "explanation">, text: string, timeoutMs: number): Promise<void> {
  let none = false;
  if (await runsInTime(rule, text, timeoutMs, {}, () => { none = true; })) return;
  if (none) throw problemError({ kind: "unchecked" });
  throw new CliActionError("refused", TOO_SLOW_ON_TEXT, "Simplify the pattern.");
}

const inTime: RunCheck = (rule, text, timeoutMs, maxHits) => runsInTime(rule, text, timeoutMs, {}, undefined, maxHits);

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
  const file = cliTargetNote(call);
  const text = await makeReader(call.app)(file.path);
  if (text === null) throw new CliActionError("failed", `${file.path} cannot be read`);
  const allowRisky = call.flags["allow-risky"] === true;
  await refuseSlowGrowth(rule);
  if (compileRule(rule, { allowRisky }).ok) await refuseSlowRun(rule, text, settings.budgetMs);
  const version = asInThePanel(rule, text, allowRisky, {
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
    summary: `${cliCount(total, "match", "matches")} of /${version.rule.regex}/${flags} in ${file.path}${shownOf(hits.length, total)}${incomplete}. Nothing was written.`,
    details: hits.map((h) => `${h.line === null ? `offset ${h.offset}` : `line ${h.line}`}: ${JSON.stringify(h.match)} -> ${JSON.stringify(h.replacement)}`
      + ` in ${JSON.stringify(`${h.lead}${h.match}${h.lag}`)}`),
    effect: "none",
    data: {
      ...extra, note: file.path, regex: version.rule.regex, flags, replacement: version.rule.replacement,
      count: total, complete: stoppedAt === null, stopped_at_line: stoppedAt, hits,
    },
  };
}

/** The sample the panel builds for a run over many notes (without an open note: the first notes of the scope). */
async function scopeSample(app: App, paths: string[], maxChars: number): Promise<string> {
  const source = chooseSampleSource(null, paths);
  if (source.kind !== "candidates") return "";
  const read = makeReader(app);
  const parts: { path: string; text: string }[] = [];
  for (const path of source.paths) {
    const text = await read(path);
    if (text !== null) parts.push({ path, text: machineReadText(text) });
  }
  return buildSample(parts, maxChars);
}

/** A file whose list of matches is not the whole truth. With too many matches there is no list at all, so no count either. */
const gapOf = (file: FileHits): { path: string; reason: "too-many" | "time-budget"; stopped_at_line: number | null } => ({
  path: file.path,
  reason: file.timedOutAtLine === null ? "too-many" : "time-budget",
  stopped_at_line: file.timedOutAtLine === null ? null : file.timedOutAtLine + 1,
});

async function previewVault(settings: TransmuteSettings, call: CliCall): Promise<CliOutcome> {
  const limit = cliNumberParam(call.values, "limit", { fallback: 50, min: 1, max: MAX_HITS, whole: true });
  const fileLimit = cliNumberParam(call.values, "files", { fallback: 100, min: 1, max: 10000, whole: true });
  const scope = scopeOf(call.app, call);
  const draft = { regex: call.values.regex ?? "", flags: call.values.flags ?? "", replacement: call.values.replacement ?? "" };
  const allowRisky = call.flags["allow-risky"] === true;
  const seconds = cliNumberParam(call.values, "seconds", { fallback: VAULT_SECONDS, min: 1, max: 600, whole: true });
  await refuseSlowGrowth(draft);
  const sample = allowRisky ? await scopeSample(call.app, scope.paths, settings.sampleChars) : "";
  // allow-risky runs the pattern on the sample below: not before the worker finished it.
  if (allowRisky && compileRule(draft, { allowRisky }).ok) await refuseSlowRun(draft, sample, settings.budgetMs);
  // The same gate as for one note and as in the panel: flags, risk, syntax and the probe, here on the sample of the scope. Without
  // allow-risky there is nothing to probe. Too many matches in the sample is no refusal: the run says it per file.
  const version = asInThePanel(draft, sample, allowRisky, {
    sampleChars: settings.sampleChars, budgetMs: settings.budgetMs, maxHits: MAX_HITS,
  });
  if (version.problem !== null && version.problem.kind !== "too-many") throw problemError(version.problem);
  // One budget for the whole call, there is no way to cancel it from the command line. It is checked between notes.
  const deadline = performance.now() + seconds * 1000;
  const overrun = new AbortController();
  const reader = makeReader(call.app);
  const read = (path: string): Promise<string | null> => {
    if (performance.now() > deadline) overrun.abort();
    return reader(path);
  };
  const { read: proven, seen, slow } = provenReader(version.rule, scope.paths, read, inTime, settings.budgetMs, overrun.signal);
  const pause = createMacrotaskPause();
  const run = await runOverFiles(
    scope.paths, version.rule, version.riskAccepted === version.rule.regex, proven,
    { budgetMs: settings.budgetMs, maxHits: MAX_HITS, now: () => performance.now() },
    { yieldToUi: () => pause.pause(), signal: overrun.signal },
  ).finally(() => pause.close());
  if (run.problem !== null) throw problemError(run.problem);
  // A note that was read but not searched (too slow, or the budget ran out before its turn) is not one that cannot be read.
  const unreadable = run.unreadable.filter((path) => !seen.has(path));
  const searched = run.scanned - (run.unreadable.length - unreadable.length);

  const multiline = isMultilinePattern(version.rule);
  const flags = effectiveFlags(version.rule.flags);
  let room = limit;
  const files = run.files.slice(0, fileLimit).map((f) => {
    const hits = f.hits.slice(0, room).map((h) => shownHit(h, multiline));
    room -= hits.length;
    return { path: f.path, count: !f.complete && f.timedOutAtLine === null ? null : f.hits.length, complete: f.complete, hits };
  });
  const gaps = run.files.filter((f) => !f.complete).map(gapOf);
  const shownHits = limit - room;
  const cut = [
    ...(files.length < run.files.length ? [`${files.length} of ${run.files.length} notes (raise files= for more)`] : []),
    ...(shownHits < run.totalHits ? [`${shownHits} of ${run.totalHits} matches (raise limit= for more)`] : []),
  ];
  const remarks = [
    cut.length === 0 ? "" : ` (showing ${cut.join(", ")})`,
    gaps.length === 0 ? "" : `; ${cliCount(gaps.length, "note")} could not be searched completely, the count is incomplete`,
    unreadable.length === 0 ? "" : `; ${cliCount(unreadable.length, "note")} could not be read`,
    slow.size === 0 ? "" : `; the pattern did not finish in time on ${cliCount(slow.size, "note")}, they were not searched`,
    overrun.signal.aborted ? `; stopped after ${seconds} s (raise seconds= or narrow folder=), the rest was not searched` : "",
  ].join("");
  return {
    summary: `${cliCount(run.totalHits, "match", "matches")} of /${version.rule.regex}/${flags} in ${cliCount(run.files.length, "note")}, `
      + `${searched} of ${cliCount(scope.vaultNotes, "note")} searched: ${scope.words}${remarks}. Nothing was written.`,
    details: [
      ...gaps.slice(0, fileLimit).map((g) => `${g.path}: incomplete, ${g.reason === "too-many" ? `more than ${MAX_HITS} matches` : `time budget ran out at line ${g.stopped_at_line}`}`),
      ...unreadable.slice(0, fileLimit).map((path) => `${path}: cannot be read`),
      ...files.flatMap((f) => f.hits.map((h) => `${f.path}, ${h.line === null ? `offset ${h.offset}` : `line ${h.line}`}: `
        + `${JSON.stringify(h.match)} -> ${JSON.stringify(h.replacement)} in ${JSON.stringify(`${h.lead}${h.match}${h.lag}`)}`)),
    ],
    effect: "none",
    data: {
      regex: version.rule.regex, flags, replacement: version.rule.replacement,
      count: run.totalHits, complete: gaps.length === 0 && unreadable.length === 0 && slow.size === 0 && !overrun.signal.aborted, timed_out: overrun.signal.aborted, too_slow_notes: [...slow].slice(0, fileLimit), vault_notes: scope.vaultNotes, searched,
      file_count: run.files.length, files,
      incomplete_count: gaps.length, incomplete: gaps.slice(0, fileLimit),
      unreadable_count: unreadable.length, unreadable: unreadable.slice(0, fileLimit),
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

const VAULT_SECONDS = 60;
const TOO_SLOW_ON_TEXT = "the pattern was not run, it did not finish in time on this text";
const ALLOW_RISKY = { name: "allow-risky", description: "Run a pattern that is flagged as risky, if it finishes on the text in a background worker within the time budget." };
const HIT_LIMIT = { name: "limit", value: "<n>", description: `How many matches to list, 1 to ${MAX_HITS} (default 50).` };
const REVIEW_STAYS = "Writes nothing; applying stays in the panel, where you review every match.";
const REGEX = { name: "regex", value: "<pattern>", description: "The JavaScript regular expression; the flag g is always on.", required: true };
const FLAGS = { name: "flags", value: "<flags>", description: "Further flags, for example i or m." };
const REPLACEMENT = { name: "replacement", value: "<text>", description: "The replacement, with $1, $&, \\n and \\t; left out, a match is replaced by nothing." };
const FILTERS = [
  { name: "tag", value: "<tag>", description: "Only notes with this tag or a tag below it." },
  { name: "field", value: "<property>", description: "Only notes whose property has the value of field-value=." },
  { name: "field-value", value: "<value>", description: "The value of the property named by field=." },
];
const NO_SUBFOLDERS = { name: "no-subfolders", description: "Only the notes directly in the folder of folder=." };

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
        ...FILTERS,
        { name: "limit", value: "<n>", description: "How many paths to list, 1 to 10000 (default 100)." },
        NO_SUBFOLDERS,
      ],
      run: (call) => candidates(call.app, call),
    },
    {
      name: "preview",
      description: `Show every match of a pattern in one saved note and what would replace it. ${REVIEW_STAYS}`,
      writes: false,
      scope: ["path", "file"],
      params: [
        REGEX,
        FLAGS,
        REPLACEMENT,
        HIT_LIMIT,
        ALLOW_RISKY,
      ],
      run: (call) => previewRule(current(), call, {
        regex: call.values.regex ?? "", flags: call.values.flags ?? "", replacement: call.values.replacement ?? "",
      }),
    },
    {
      name: "preview-vault",
      description: `Show the matches of a pattern in the notes of a folder or the vault (without folder= the whole vault), with the panel's filters. ${REVIEW_STAYS}`,
      writes: false,
      scope: ["folder", "all"],
      params: [
        REGEX,
        FLAGS,
        REPLACEMENT,
        ...FILTERS,
        { name: "limit", value: "<n>", description: `How many matches to list over all notes, 1 to ${MAX_HITS} (default 50).` },
        { name: "files", value: "<n>", description: "How many notes to list, 1 to 10000 (default 100)." },
        NO_SUBFOLDERS,
        ALLOW_RISKY,
        { name: "seconds", value: "<n>", description: `Time budget for the whole call, 1 to 600 (default ${VAULT_SECONDS}); what it did not reach is not searched.` },
      ],
      run: (call) => previewVault(current(), call),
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
