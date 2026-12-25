---
plugin: transmute
bereich: reference
summary: "Every feature of Transmute in full, and the whole way through the panel from the first instruction to \"Apply\", with every setting."
---

# Features and usage

Every feature of Transmute in full, and the whole way through the panel from the first instruction to **"Apply"**, with every setting. This page was moved here from the README, word for word; the README keeps a short version. For a guided first run, use the [Getting started](tutorial.md) tutorial; for lookups, the [Reference](reference.md).

## Features

- **Natural-language search & replace.** Type what should change (e.g. "turn dates like 26.09.2026 into 2026-09-26") and a local OpenAI-compatible LLM turns it into a JavaScript regular expression, a replacement pattern, and a one-sentence plain-language explanation of what the pattern matches.
- **Preview before anything is written.** Every match is shown before/after, line by line, with "Replace" and "Keep". Nothing changes in your note until you click **"Apply"** — and only the matches you replace are written.
- **Review, then one undo step.** "Apply" shows every change once more in a "Review changes" dialog. Writing goes through the editor, so **Cmd+Z reverts it in one step**, and the whole note is saved as a version first ("Versions of this file").
- **Iterative refinement.** Not quite right? Type a follow-up such as "but not inside code blocks" and click **"Refine"** — the plugin sends the conversation history *and* the actual matches found so far back to the model, so it can see what it got wrong.
- **Scope control, up to the whole vault.** Run on the current note, on your selection, or across every note — filtered by folder, tag and a frontmatter property. The preview does not change with the scope: every affected file and every match is shown before anything is written, grouped by file and collapsed, so a rule touching 340 files is still 340 lines you can go through.

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/vault-scope.png" width="512" alt="Scope set to the whole vault, filtered by folder, with the matches grouped per file and one file expanded">

- **A snapshot before every vault-wide replacement.** The affected files are copied before the first change, and one button puts them back. If the snapshot cannot be written, nothing is written. A file you edited after the replacement is left alone and named, rather than silently overwritten. Old snapshots are thinned by day, week and month (the newest six of today, the oldest of each of the last 7 days, 4 weeks and 6 months); the newest one always stays, so "Undo" for the last replacement keeps working.
- **A history you can go back through.** Refining is trial and error, and the third attempt can be worse than the first. Every round is kept: from the second one on, the panel lists them with their instruction and match count, and one click returns to any earlier version — the later ones stay. Refining from an earlier version continues *that* one.
- **The rule sticks to its note.** The note is pinned when the preview is generated, and the panel names it. Refining and applying go to that note no matter which tab has focus — and applying re-runs the rule first, so an edit elsewhere in the note (or a linter plugin rewriting your frontmatter on save) doesn't matter, while an edit to a matched span stops the write instead of silently replacing the wrong text.
- **Model and thinking switchable from the panel.** Both also live in settings, but noticing mid-try that another model fits better shouldn't cost two dialogs. A model the endpoint no longer lists stays selected and is marked *saved* rather than silently swapped, and a model that cannot switch thinking off (gpt-oss, gemma 4 on LM Studio, Claude) gets a thinking-level dropdown without *off* (its list starts at the lowest level the model has, for gpt-oss *minimal*) instead of pretending it can be turned off.
- **Edit the pattern yourself.** Regex, replacement and flags are editable right in the panel, and the preview recomputes after a short typing pause. An edited rule becomes its own history entry ("Edited by hand"), so the model's version stays and remains one click away. `g` is shown but not offered — it is always on, and a switch that switches nothing would be a lie.

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/rule-editor.png" width="512" alt="Pattern, replacement and flags as editable fields, with the built-in regex cheat sheet open below them">

- **A way in without the model at all.** "or write the pattern yourself" opens the same preview with an empty pattern, for when you already know what you want and don't feel like waiting for a model. No separate mode, no second tab.
- **A cheat sheet where you're typing.** A regex reference has its own tab, "Cheat sheet" — no model, no network.
- **You decide about risky patterns you wrote yourself — and it is still measured.** A hand-written pattern that trips the backtracking heuristic is a warning with a reason, not a refusal: "Run it anyway" releases it for exactly that pattern. Change one character and the warning is back — a release for `(a+)+b` says nothing about `(a+)+bc`. A released pattern is checked in the background worker like every other one; if it is too slow there, it is refused with the measurement shown. If only the growth check on long test lines refuses a pattern you typed, the same button skips that check: the pattern then has to finish on your own text in the worker, within the time budget.
- **"Why doesn't this match?"** When a pattern finds nothing, a button explains why — and offers a correction you can accept with one click. Before the model is asked anything, Transmute re-runs the pattern against the **whole** note with one condition relaxed at a time (ignore case, drop the anchors, drop word boundaries, allow flexible whitespace) and reports what it measured, with line numbers. Each variant runs in the background worker within the time budget; one that does not finish is left out. So the answer stands on a measurement, not on the excerpt the model gets to see. The model is explicitly allowed to suggest nothing — a tool that always produces a fix is a tool that invents one.
- **An optional "replace with" field.** Off by default — many instructions have no target pattern at all — but switchable on in settings if you think in classic find/replace terms.
- **Model-agnostic by design.** No model name is ever hard-coded. The model list is read live from the endpoint's `GET /v1/models`; leaving the setting empty lets the server pick whichever model is loaded.
- **Ordered endpoint fallback list, local or hosted.** Configure several OpenAI-compatible servers; the plugin tries them in order and uses the first one that answers. Each row carries its own optional API key, so a local LM Studio/Ollama server and a hosted provider can sit in the same list (with the LLM Endpoint Manager, Claude too: then the text sample goes to Anthropic, and in "Automatic" a Claude entry above your local one is used first) — one-click presets for LM Studio and Ollama, a per-row reachability status, and a reorder button.
- **Reasoning models handled correctly.** `<think>` blocks are stripped before the JSON answer is parsed, and — where the server supports it — reasoning is actively suppressed so thinking models answer faster and don't leak their chain of thought into the note.
- **A runaway pattern is caught before it runs.** Every pattern is screened by a static heuristic (nested quantifiers, quantified alternation, repeated items in a row, unbounded backreferences); a generated pattern that trips it is rejected outright. Every pattern that may run, typed ones included, is then checked in a background worker (growth on long lines, then your text within the time budget); where no worker can be started, it is not run. A match running in the window cannot be cancelled, which is why this happens first.
- **Tolerant of imperfect model output.** The model's answer is parsed leniently — code fences are stripped, the first balanced JSON object is extracted — and a single retry with the concrete parse or validation error is sent back to the model before giving up with a clear message.
- **Bilingual interface.** English is canonical; the UI follows Obsidian's display language and ships a full German translation.

### In detail

Transmute solves a gap Obsidian leaves open: the built-in search is read-only, and the existing regex plugins (Regex Find/Replace, Search and Replace Regex, Apply Patterns) all assume you already know how to write a regular expression. Transmute lets you describe the edit in your own words instead. A ribbon icon (`replace`, label "Transmute") and the command **"Open sidebar"** open a sidebar panel: pick a scope, describe the change, click **"Preview"**, and the model's pattern is compiled, screened for catastrophic-backtracking risk, and run against your text — never blindly. The resulting hits are shown with highlighting; select or deselect individual matches (or use **"Select all"** / **"Select none"**), refine the instruction as many times as you like, and only write the note once you are satisfied.

## Usage

1. Point the plugin at your local server (see [Configuration](#configuration) below) and make sure a model is loaded.
2. Click the ribbon icon **"Transmute"** (or run the command **"Open sidebar"**) to open the panel in the sidebar.
3. Pick a scope: **"Whole note"**, **"Selection"** or **"Whole vault"**. For the vault, narrow it down with the folder, tag and property fields — the line underneath tells you how many notes are in scope ("412 of 2140 notes").
4. Describe the change in the instruction box, e.g. *"turn dates like 26.09.2026 into 2026-09-26"*, and click **"Preview"**.
5. Review the preview: the generated pattern, its plain-language explanation, and every match with a before/after line and the buttons **"Replace"** and **"Keep"**.
6. Not quite right? Type a follow-up in the refine box (e.g. *"but not inside code blocks"*) and click **"Refine"** — the model sees the previous rounds and the actual matches it produced.
7. Refined more than once? The panel now shows a **history** above the pattern — click any earlier step to go back to it. Refining from there continues that version; the later ones stay in the list.
8. Click **"Apply"** and confirm the **"Review changes"** dialog, where you can still reject single changes. The accepted changes are written in a single editor transaction — so **Cmd+Z** reverts the whole thing in one step, and your cursor and scroll position survive. **"Discard"** throws the result away and leaves your instruction standing.

   Prefer to decide in the note itself? Set **Settings → Transmute → "Review changes"** to **"In the note"**: "Apply" writes the changes as marks, and **"Review the changes in this note"** shows one card per change. A rule that worked can be kept with **"Save to library"** under it.

Known limits in a single note:

- In some cases a match you unticked is ticked again, and **"Apply"** then replaces it. Look at the ticks once more before you apply if you unticked something in one note, chose matches in **another note** and came back to the first, or if you **deleted a line** you had unticked, chose matches again and then brought the line back with undo.
- With the scope **"Selection"**, the wrong one of **two lines that read the same** can be replaced if the text above them changed after you selected. Select the line again before you apply.

**Cmd+Z** brings back what a run in an open note replaced.

**Across the vault**, two things differ. The preview is not recomputed while you type — reading a few hundred notes is not something to do between two keystrokes, so it sits behind **"Compute preview"**; while it runs you get a progress line and a **"Cancel"** button that really stops it. And applying writes to files that are not open in an editor, so Cmd+Z cannot help: a snapshot is written first, above 50 affected files a dialog asks once more, and afterwards an **"Undo"** button opens the restore dialog for the snapshot, with a checkbox per file; older runs are under **"Saved runs"**. Files that changed between preview and apply are skipped, and the panel says how many — they are never replaced against a text you did not see. Compute the preview again to include them: what you unticked stays unticked.

Known limit: in some cases a match you unticked is ticked again in the next preview, and **"Apply"** then replaces it. Look through the list again before you apply if, since the last preview, a note

- was **renamed** and also edited, renamed after a run had changed it, or renamed while another note took its old name;
- was **moved and then moved back**;
- now has **exactly the text** that it or another note had in an earlier preview. Notes made from the same template, such as daily notes, get there easily: after a run, one can read just as another did before;
- uses **Windows line breaks** without one at the very end, and lines were added, removed or reordered at the end.

A run that went wrong can be undone.

### Configuration

Open **Settings → Community plugins → Transmute**. Settings are grouped under **"Connection"** and **"Behaviour"**.

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/settings.png" width="600" alt="The plugin settings: the endpoint list with a reachability status per row, model selection, and the behaviour options">


| Setting | Default | Effect |
|---|---|---|
| **Endpoints** | `["http://127.0.0.1:1234"]` | With the **LLM Endpoint Manager** plugin installed, endpoints and keys come from there, and a Claude entry of the manager can be used (the text sample then goes to Anthropic; the temperature 0 of a run is not sent to Claude; with the choice on "Automatic" the first reachable, enabled chat entry in the manager's list order wins, so pick your local endpoint explicitly or move it up to stay local) (an endpoint picker, a model picker and an import button replace this list; the list below is the fallback without the manager). Otherwise: an ordered list of OpenAI-compatible servers, tried in order; the first reachable one is used. Each row can carry its own **API key** (kept in Obsidian's keychain, not in `data.json`) — leave it empty for a local server, set it to mix in a hosted provider (e.g. OpenRouter) alongside your local ones. One-click presets for LM Studio and Ollama, a "Try this endpoint first" reorder button, a per-row reachability status, and a "Test connection" button. |
| **Model** (per endpoint row) | `""` (empty) | Which model the row requests. Empty lets the server choose whichever is loaded. The model row at the top of the panel (dropdown filled from the active endpoint's `/v1/models`, refresh button, thinking toggle) writes into the active row. |
| **Model for diagnoses** | Same as the rule | Which model answers "Why doesn't this match?". The choice applies only at the endpoint where you made it. |
| **Request** | thinking off | Collapsible section with the sampling values and the thinking level that are sent, per mode. Transmute uses the **Structured** mode. The temperature is always sent as `0`, whatever this section shows. The first answer may take up to 15 minutes while a model loads; there is no timeout setting. |
| **Default scope** | `file` (Whole note) | Which scope a new rule starts with — "Whole note", "Selection" or "Whole vault". Switchable per run in the panel. |
| **Text sample sent to the model** | `2000` (characters) | How much of the scope text is sent along with the instruction, so the model can see what it is matching against. |
| **Time budget for running the pattern (ms)** | `2000` | A pattern that runs longer than this on a line-by-line scan is stopped, and the matches found so far are shown with a notice. |
| **Ask before this many files** | `50` | A vault-wide replacement affecting at least this many files asks once more before writing. |
| **Show a separate "replace with" field** | `false` | Adds a second, optional input for the target pattern. Off by default — many instructions ("strip trailing whitespace", "make headings one level deeper") have no target pattern at all. |
| **Thinking** (Request section, panel toggle) | off | Whether reasoning-capable local models think before they answer. Off sends the reasoning-suppression parameters for the model's family (and `<think>` blocks are stripped from the answer either way), so they answer faster and more reliably. Measured on this task: ~1.7 s and 5/5 correct with suppression, 26–56 s and 4/5 without. Also switchable from the panel. |

**Endpoint tip:** enter the base URL **without** a trailing `/v1` — the client appends `/v1` itself (a trailing `/v1` is stripped automatically either way, so both forms work).

---

Back to the [manual index](index.md) or the [project README](../../README.md).
