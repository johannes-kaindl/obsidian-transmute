---
plugin: transmute
bereich: reference
summary: "Dry, exhaustive reference for Transmute (plugin id transmute, minimum Obsidian 1.15.1, Desktop and Mobile)."
---

# Reference

Dry, exhaustive reference for **Transmute** (plugin id `transmute`, minimum Obsidian 1.15.1, Desktop and Mobile). For the source-level architecture and module layout, see [AGENTS.md](../../AGENTS.md).

The plugin's user-facing strings follow Obsidian's display language: **English is canonical**, with a **German** translation. This reference quotes the English strings verbatim. See [UI language](#ui-language) for how the language is detected.

## Commands

Registered under Obsidian's command palette (`Cmd/Ctrl-P`). The command id carries no plugin prefix and the display name is sentence-case, per Obsidian's command conventions; the palette itself prefixes it with the plugin name ("Transmute: Open sidebar"). Both names follow the UI language.

| Command id | Name (English / German) | Behaviour |
| --- | --- | --- |
| `open-panel` | "Open sidebar" / "Seitenleiste öffnen" | Opens the search and replace view in the right sidebar, or reveals it if already open. No default hotkey is assigned. |
| `reset-panel` | "Reset search and replace" / "Suchen und Ersetzen zurücksetzen" | Asks for confirmation, then clears the open view. Only available while the view is open. |
| `file-versions` | "Versions of this file" / "Stände dieser Datei anzeigen" | Opens the saved versions of the active file (see [Saved versions and runs](#saved-versions-and-runs)). Only available while a file is active. |
| `restore-run` | "Restore a run" / "Lauf zurückholen" | Opens the list "Saved runs" with the snapshots of vault-wide replacements. |

The ids stay `open-panel` and `reset-panel` so that hotkeys you bound earlier keep working.

## Ribbon

| Element | Value | Notes |
| --- | --- | --- |
| Ribbon icon | `replace` | Activates the panel. |
| Ribbon label | "Transmute" | Tooltip on the ribbon icon. |
| View type | `transmute-panel` | Internal Obsidian view-type identifier. |
| View title | "Search and replace" / "Suchen und Ersetzen" | Display text of the sidebar view (`view.title`). |

## Panel

The panel is opened via the ribbon icon or the **"Open sidebar"** command and appears as a view in the right sidebar. A tab bar at the top switches between **"Workspace"** (`view.tabWork`, everything below) and **"Library"** (`view.tabLibrary`, see [Library](#library)). Layout of the workspace, top to bottom:

1. **Target line** — what the next request works on ("Whole note", "Selection" or "Whole vault") and a **"New"** button that clears the rounds after asking.
2. **Model line** — endpoint, model and thinking level.
3. **Scope switch** — three buttons, **"Whole note"**, **"Selection"** and **"Whole vault"** (`view.scope.file` / `view.scope.selection` / `view.scope.vault`). The active one is highlighted. Starts at the configured [default scope](#settings).
4. **Instruction box** — a text area (placeholder: *"e.g. turn dates from DD.MM.YYYY into YYYY-MM-DD"*) with **"Preview"** (later **"Refine"**) and, during a run, **"Stop"**.
5. **Answer area** — the model's thinking and answer while they arrive. An unusable answer stays here, with a plain-language message (see [Error messages](#error-messages) and [Risk messages](#risk-messages)).
6. **Rule and matches** — see [Preview](#preview) below.
7. **Rounds** — every instruction or hand edit; click one to go back to it.
8. **Footer** — **"Apply"** (note and selection), **"Copy pattern"**, **"Versions of this file"** and **"Discard"**. A vault-wide replacement has its own **"Apply"** button under the file list.

A run keeps going when you close the panel; the status bar shows it (see [Settings](#settings)).

### Library

The **"Library"** tab lists the saved rules (the "Saved rules" group in the settings) as rows: the name, the pattern as `/regex/flags` underneath, and a **"Run"** button (`view.libraryRun`). **"Run"** takes the current note or selection like "or write the pattern yourself", fills in the saved pattern and replacement, and switches to the **"Workspace"** tab, where the [preview](#preview) appears. Nothing is sent to the model. If no note or selection is available, the tab stays open and Obsidian says why. Saved rules are created, changed and removed in the settings, not here; with none saved the tab shows a hint where to add them.

### Preview

Shown once a rule has been generated and executed against the scope text:

- The pattern, rendered as `/regex/flags`.
- The model's one-sentence plain-language explanation, if it provided one.
- A warning if execution was stopped by the [time budget](#settings) — *"Stopped after the time budget at line N. Showing what was found so far."*
- Either *"The pattern found nothing in this text. Check that the note still contains what you are looking for — or refine the instruction."*, or a match count (*"N matches"*) with **"Select all"** / **"Select none"** links, followed by one card per match with the 1-based line number, the change marked inline, and **"Replace"** / **"Keep"** (in the vault scope: one row with a checkbox per match, grouped by file).
- A refinement goes into the same instruction box (placeholder: *"e.g. but not inside code blocks"*) and is sent with **"Refine"**.
- **"Apply"** in the footer is blocked while no match is checked.

Clicking **"Apply"** opens the dialog **"Review changes"** with the checked matches, each accepted by default; you can reject or comment on single changes. Confirming saves the whole note as a version, then writes the accepted changes through the editor, which lands them on Obsidian's own undo stack. **"Don't write, revise"** writes nothing and puts the comments into the instruction box, where you send them yourself; **"Cancel"** writes nothing. If the note changed in the meantime or the version cannot be saved, nothing is written.

### Saved versions and runs

**"Versions of this file"** (command, or the button in the footer) lists the saved versions of one file, shows the changes since each and restores one. **"Saved runs"** (command **"Restore a run"**, or the link in the vault scope) lists the snapshots of vault-wide replacements. Restoring a run, also through **"Undo"** right after it, opens a dialog with one checkbox per file; files edited since the replacement are not ticked and say why, and the current content is saved before it is overwritten.

## Settings

Settings tab heading in Obsidian: **Transmute**, with two groups: **"Connection"** and **"Behaviour"**.

### Connection

| Name (verbatim) | Description | Default |
| --- | --- | --- |
| "Endpoints" | Ordered list of OpenAI-compatible servers, each with an optional API key. The plugin pings them in order and uses the **first reachable** one. Each row shows a reachability status and, where applicable, a non-blocking input warning. API keys are stored in Obsidian's keychain, not in `data.json`. A key belongs to the server it was entered for on this device (scheme, host and port): after the address changes to another server, the row says "Key belongs to another server" and the key is not sent until you click "Use it here too" or enter a new one. The row also says when a key is missing on this device. Two one-click preset buttons add LM Studio or Ollama; "Test connection" re-probes every row. With the LLM Endpoint Manager installed, an endpoint picker replaces the list, and a Claude entry of the manager can be used: the text sample then goes to Anthropic, the temperature 0 of a run is not sent, and with the choice on "Automatic" a Claude entry above your local one is used first. | `["http://127.0.0.1:1234"]` |
| Model (per endpoint row) | Which model id the row requests. Each row has its own; the model row at the top of the panel writes into the active row, and *Automatic* empties it. An empty row sends an empty `model` field. | `""` (empty) |
| "Model for diagnoses" | Which model answers "Why doesn't this match?". It runs at the endpoint chosen above and applies only there; at another endpoint the model of the rule answers. | "Same as the rule" |
| "Request" | Collapsible section: the sampling values and the thinking level that are sent, per mode. With the LLM Endpoint Manager, the values of the model profile chosen there apply where you set none, and the section names the profile. Transmute asks in the **Structured** mode (the answer is a JSON contract). The temperature is always sent as `0` so that the same input gives the same rule, whatever this section shows. The first answer may take up to 15 minutes while a model loads; there is no timeout setting. | thinking off |

### Behaviour

| Name (verbatim) | Description | Default |
| --- | --- | --- |
| "Default scope" | Which scope ("Whole note" / "Selection") a freshly opened panel starts on. Switchable per session in the panel itself. | `file` (Whole note) |
| "Text sample sent to the model" | How many characters of the scope text are included with the instruction/refinement, so the model can see what it is matching against. Text longer than this is truncated with a trailing `…`. Minimum enforced value: `200`. | `2000` |
| "Time budget for running the pattern (ms)" | Wall-clock budget for a line-by-line pattern run. Execution is checked between lines (via a supplied clock, `performance.now()` in the running plugin); exceeding the budget stops the scan and returns the matches found so far, plus the line index it stopped at. Does not apply to multi-line patterns (see [Multi-line execution](#multi-line-execution)). Minimum enforced value: `200`. | `2000` |
| "Review changes" | **Before writing** (default): the dialog with one card per change opens on "Apply". **In the note**: the changes are written into the note as marks and decided there, with the command "Review the changes in this note" or by clicking a mark. | before writing |
| "History" | Past requests are saved with their rule as files in the vault: how many are kept and in which folder. 0 keeps nothing. | 50, folder `Transmute/History` |
| "Status bar" | Shows a running request in the status bar; a click on it opens the panel. | on |

## The JSON contract

The system prompt asks the model to answer with **exactly one JSON object and nothing else** — no prose, no code fence:

| Field | Meaning |
| --- | --- |
| `regex` | The pattern, without delimiters, escaped for JSON. |
| `flags` | Any of `gimsuy`. `g` is added automatically if missing. |
| `replacement` | The replacement string. `$1`…`$9` for capture groups, `$&` for the whole match, `$$` for a literal `$`. |
| `explanation` | One short sentence, in the user's language, describing what the pattern matches. |

The raw answer is parsed leniently before the JSON is decoded: any `<think>…</think>` block is stripped, a fenced ```` ```json ... ``` ```` block is unwrapped if present, and the **first balanced JSON object** in what remains is extracted (string literals are tracked so a `}` inside a quoted string does not end the object early). If parsing or schema validation fails, **one retry** is sent: the previous messages, the bad answer, and the concrete problem, asking the model to answer again with valid JSON. A second failure surfaces one of the [error messages](#error-messages) below instead of retrying further — small local models can loop indefinitely on a bad prompt otherwise. Only an invalid answer is asked again: an endpoint error, a Shortcuts error or an answer cut off at the token limit with no usable text is shown at once, because a second call would meet the same state.

Allowed flags are `g`, `i`, `m`, `s`, `u`, `y`, `d`, `v`; any other flag character is rejected with the "unknown flag" error before the pattern is even compiled.

## Risk messages

Before a syntactically valid pattern is compiled and run, a static heuristic (`assessRegexRisk`) screens it for constructs known to cause catastrophic backtracking. A pattern that trips one of these rules is rejected outright — it is never executed, regardless of the time budget:

| Rule | Message shown | What it catches |
| --- | --- | --- |
| `nested-quantifier` | "The pattern nests quantifiers, which can hang the editor." | A quantified group with an unbounded quantifier anywhere in its body, e.g. `(a+)+`, `(\d+)+$`, `(\w+\s?)+$`. |
| `quantified-alternation` | "The pattern repeats overlapping alternatives, which can hang the editor." | A quantified group containing alternation with a duplicate branch, e.g. `(a|a)+`, `(x|x)*`. |
| `unbounded-backreference` | "The pattern repeats a backreference without a bound." | An unbounded quantifier directly on a backreference, e.g. `(a)\1+`. |
| `overlapping-alternation` | "The pattern repeats alternatives of which one starts like another, which can hang the editor." | A quantified group in which one plain branch is the start of another, e.g. `(a|aa)+`, `(a|b|ab)*c`. |
| `adjacent-quantifiers` | "The pattern repeats the same item twice in a row without a bound, which can hang the editor." | The same item twice in a row, each with an unbounded quantifier, e.g. `.*.*=`, `\d*\d*x`. |

Patterns that merely *look* similar but aren't actually risky pass through unchanged — for example `(foo|bar)+` (distinct branches), `a+b+` (sibling quantifiers, not nested), or an escaped `\(a+\)+` (not a capturing group at all).

## Error messages

| Message key | Text (EN) | When it appears |
| --- | --- | --- |
| `error.noEditor` | "Open a note first." | "Preview"/"Refine"/"Apply" clicked with no active Markdown editor. |
| `error.noSelection` | "Nothing selected." | Scope is "Selection" but the editor selection is empty. |
| `error.noJson` | "The model did not answer with JSON." | The model's answer (after stripping `<think>` and code fences) contains no balanced JSON object, even after the one automatic retry. |
| `error.badSchema` | "The model's answer was missing the pattern." | The parsed JSON has no non-empty `regex` string field. |
| `error.syntax` | "The generated pattern is not valid: {0}" | The pattern failed the safety screen for an unrelated reason, or `new RegExp(...)` itself threw (e.g. unbalanced parentheses). |
| `error.flags` | "The model used an unknown flag: {0}" | The `flags` field contains a character outside `gimsuyd v`. |
| `error.endpoint` | "The endpoint did not answer: {0}" | The HTTP request failed, timed out, or returned a non-2xx status. |

## UI language

The plugin's interface is bilingual. **English is the canonical language; German is the translation.**

- The display language is read from Obsidian via `getLanguage()` (Obsidian 1.8+), wrapped defensively so a missing or renamed API never breaks plugin load.
- A locale starting with `de` selects German; every other value selects English.
- Detection happens **once, when the plugin loads.** Changing Obsidian's language afterwards does not retranslate a running session — reload the plugin (or restart Obsidian) to switch.
- Every user-facing string in the panel, the settings tab, and the notices goes through the shared i18n module (`src/vendor/kit-app/transmute/strings.ts`), keyed and interpolated with `{0}`, `{1}`, … placeholders.

## Multi-line execution

Most generated patterns run **line by line** against the scope text, which is what makes the [time budget](#settings) meaningful (execution is checked between lines). A pattern is instead run **once against the full text** — after the background check, with no time budget in the window, since there is no discrete step to check between — when either:

- its `flags` include `s` or `m`, or
- its `regex` source contains a literal `\n`.

The system prompt explicitly asks the model to prefer a line-by-line-compatible pattern and only use multi-line constructs when the instruction actually calls for them.

---

For the architecture, module layout, and contribution conventions, see [AGENTS.md](../../AGENTS.md). Licensing: code under [AGPL-3.0-or-later](../../LICENSE), documentation under [CC BY-SA 4.0](../../LICENSE-DOCS).
