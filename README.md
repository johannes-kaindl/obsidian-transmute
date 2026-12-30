# Transmute

> 🇬🇧 English · [🇩🇪 Deutsch](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/README.de.md)

**Describe what to replace in plain language — a local LLM writes the regular expression, and you review every match before anything is written.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/LICENSE-DOCS) [![Release](https://img.shields.io/github/v/release/johannes-kaindl/obsidian-transmute?label=release)](https://github.com/johannes-kaindl/obsidian-transmute/releases) ![Platform](https://img.shields.io/badge/platform-Obsidian%201.16.2%2B%20·%20desktop%20%26%20mobile-7c3aed)

<p align="center"><img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/hero-clip.webp" width="800" alt="The note Party guests next to the Transmute panel: the request “Put first names first” is sent with Preview, three matches appear with their replacements, and after Apply and Apply all the note lists Robin Lee, Sam Kaya and Alex Novak."></p>

<p align="center">Say what to change, check every match, then apply. The pattern comes from a local model (<code>qwen4-35b-a3b</code>); it took 1.2 seconds here, the clip pauses longer for reading and cuts the scrolling in the panel.</p>

## Features

- **Natural-language search & replace.** Describe the change in your own words; a local OpenAI-compatible LLM (or Claude, through the LLM Endpoint Manager) turns it into a regular expression, a replacement and a plain-language explanation.
- **Preview before anything is written.** Every match is shown before/after with "Replace" and "Keep" — only the matches you replace are written (across the vault, each match has a checkbox).
- **Review, then one undo step.** "Apply" shows each change once more; writing goes through the editor, so **Cmd+Z** reverts it in one step, and the note is saved as a version first.
- **Refine and go back.** Follow up with "but not inside code blocks"; every round is kept in a history you can return to.
- **Scope up to the whole vault**, with a snapshot before every vault-wide replacement and a restore dialog with a checkbox per file.
- **Safety by measurement.** Patterns are screened for runaway backtracking, and every pattern, typed ones included, is timed in a background worker before it runs in the window.
- **"Why doesn't this match?"** A button that measures relaxed variants of the pattern and explains the miss.
- **Review in the note.** With "Review changes" set to "In the note", "Apply" writes the changes into the note as marks and you decide on them there.
- **A library of saved rules.** Keep a rule with "Save to library"; the panel's "Library" tab lists your saved rules; one click on "Run" loads a rule for the current note or selection and shows the preview, without asking the model.
- **Past requests (kept by default).** Every request is saved with its rule as a file in your vault (`Transmute/History`), the newest 50; the history button next to "New" reuses a request, its rule, or adds it to the library. The files hold what you asked and what came back. Change the number in the settings, or set it to 0 to keep nothing.
- **Model-agnostic and bilingual.** No model name is hard-coded, endpoints can be local or hosted, reasoning models are handled, the interface is English and German.

All features in detail: [Features and usage](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/features-and-usage.md).

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/vault-scope.png" width="512" alt="Scope set to the whole vault, filtered by folder, with the matches grouped per file and one file expanded">

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/library.png" width="450" alt="The Library tab of the panel: three saved rules, each with its pattern, its replacement and a Run button">

## Requirements

- **Obsidian 1.16.2+** (desktop or mobile).
- **An OpenAI-compatible local server** (e.g. [LM Studio](https://lmstudio.ai) or [Ollama](https://ollama.com)) with a chat-capable model loaded. New to local LLMs? The **[local LLM setup guide](https://jkaindl.de/uplink/llm-setup/)** walks you through server, model and mobile access end to end. The endpoint and model are configured in the plugin settings — with a local server nothing leaves your machine.
- **Optional: Claude (Anthropic).** With the **LLM Endpoint Manager** plugin and a Claude entry in it, Transmute can use Claude instead of a local model; then the instruction, a text sample (the open note if it is in scope, otherwise up to the first three notes of the scope with their paths, capped by "Text sample sent to the model", 2000 characters by default), and when you refine, your earlier instructions and rules and up to three matching lines go to Anthropic. A vault-wide run sends the same kind of sample, not the whole vault, and so does **Why doesn't this match?**. Transmute sees a Claude entry only through the manager, and with the choice on "Automatic" the first reachable, enabled chat entry in the manager's list order wins, so a Claude entry above your local one is used first; pick your local endpoint explicitly in the settings, or move it up in the manager's list, to stay local. The fixed temperature 0 of a run is not sent to Claude (the API rejects it), so "same input, same rule" is not guaranteed there.
- **On model size, if your interface is not English.** Transmute names the target language in every prompt, but a very small model may still drop that instruction while it is busy hitting the JSON format. Measured against a local LM Studio: a 35B mixture-of-experts model answered in German 5 times out of 5, a 2B model 4 out of 5. Patterns are unaffected — this is about the plain-language explanation and diagnosis. If you want reliable explanations in your own language, give it a mid-size model.

## Install

### Community plugins (recommended)

Search for **Transmute** in **Settings → Community plugins → Browse**, then click **Install** and **Enable**.

### Manual

Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/johannes-kaindl/obsidian-transmute/releases) and place them in `<vault>/.obsidian/plugins/transmute/`, then enable the plugin under **Settings → Community plugins**. Or download `transmute.zip` from the release — it contains exactly these files — and unpack it into `.obsidian/plugins/`; `checksums.sha256` lets you verify the download.

### From source

```bash
git clone https://git.jkaindl.de/jkaindl/obsidian-transmute
cd obsidian-transmute
npm install
npm run build   # produces main.js
```

Then copy `main.js`, `manifest.json`, and `styles.css` into `<vault>/.obsidian/plugins/transmute/` and reload Obsidian.

## Usage

1. Point the plugin at your local server and make sure a model is loaded — the endpoint and model are set under **Settings → Community plugins → Transmute** (see the [settings table](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/features-and-usage.md#configuration)).
2. Open the panel with the ribbon icon **"Transmute"** or the command **"Open sidebar"**.
3. Pick a scope: **"Whole note"**, **"Selection"** or **"Whole vault"**.
4. Describe the change, e.g. *"turn dates like 26.09.2026 into 2026-09-26"*, and click **"Preview"**.
5. Review the matches, deselect what you don't want, refine if needed.
6. Click **"Apply"** and confirm **"Review changes"** — **Cmd+Z** reverts it in one step; a vault-wide run writes a snapshot first and offers **"Undo"**.

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/preview.png" width="600" alt="The Transmute panel next to a note: the pattern, the replacement, and every match shown before and after, each with buttons to replace or keep it">

The full walkthrough, the vault-scope differences and every setting: [Features and usage](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/features-and-usage.md).

## Command line

The plugin adds commands to Obsidian's command line interface (it has to be switched on in Obsidian's general settings; the plugin needs Obsidian 1.16.2 anyway). They run as `obsidian <command>`, work against the running desktop app and answer in English. **All of them only read.** There is no command that applies a rule: you review every match before anything is written, and that happens in the panel.

A command of a plugin in a vault that is not the default one is only reached with `vault=<name>` **in front of** the command; without it the CLI answers `Error: Command … not found`. Add `format=json` for scripts and read `ok` in that answer: the exit code of the CLI is 0 for errors too (`obsidian-shell run` turns such an answer into exit code 20).

| Command | Parameters | What it does |
|---|---|---|
| `transmute:status` | | Lists the commands and a few settings and counts; no endpoint address, no key |
| `transmute:presets` | `limit=` | Lists the saved rules: id, name, pattern, flags, replacement |
| `transmute:candidates` | `folder=` or `all` (neither means the whole vault); `no-subfolders`, `tag=`, `field=` with `field-value=`, `limit=` | Lists the notes in a scope, with the filters of the panel; runs no rule |
| `transmute:preview` | `path=` or `file=`; `regex=`; `flags=`, `replacement=`, `allow-risky`, `limit=` | Shows every match of a pattern in one note and what would replace it |
| `transmute:preset-preview` | `id=`; `path=` or `file=`; `allow-risky`, `limit=` | The same for a saved rule |
| `transmute:preview-vault` | `regex=`; `folder=` or `all` (neither means the whole vault); `flags=`, `replacement=`, `no-subfolders`, `tag=`, `field=` with `field-value=`, `allow-risky`, `limit=`, `files=` | Shows the matches of a pattern over a folder or the whole vault, with the filters of the panel |

`path=` is an exact path from the vault root, `file=` is resolved like a wikilink. Quote patterns and replacements for your shell; backslashes and `$1` arrive as typed. Matches are listed up to `limit=` (50 unless given), `count` is the number of all matches.

```text
$ obsidian transmute:preset-preview id=rule-old path=shelf/Garden.md
3 matches of /old (\w+)/g in shelf/Garden.md. Nothing was written.
line 6: "old rose" -> "new rose" in "old rose"
line 8: "old tulip" -> "new tulip" in "old tulip and old lily"
line 8: "old lily" -> "new lily" in "old tulip and old lily"
```

The same rule typed on the command line (answer shortened to the fields that carry the result):

```text
$ obsidian transmute:preview path=shelf/Garden.md 'regex=old (\w+)' 'replacement=new $1' format=json
{"ok":true,"effect":"none","data":{"note":"shelf/Garden.md","flags":"g","count":3,"complete":true,"hits":[{"line":6,"offset":36,"match":"old rose","replacement":"new rose", …}, …]}, …}

$ obsidian transmute:candidates folder=shelf format=json
{"ok":true,"effect":"none","data":{"count":2,"vault_notes":6,"notes":["shelf/parts/Seeds.md","shelf/Garden.md"]}, …}
```

A pattern the panel would warn about is refused, as is one with more than 500 matches:

```text
$ obsidian transmute:preset-preview id=rule-risky path=shelf/Garden.md format=json
{"ok":false,"error":{"code":"refused","message":"the pattern was not run, it can hang the app (nested-quantifier)","hint":"Simplify it, or give allow-risky to run it, checked in a background worker first."}, …}
```

- **`allow-risky`** is the "Run it anyway" of the panel: a flagged pattern is run only if it finishes on the text in a background worker within the time budget.
- **The saved note is read**, not the editor and not a selection. The panel and its history are not touched, and no model is asked.
- **A multi-line pattern** (flag `s` or `m`, or `\n` in the pattern) has one entry per match as well; `line` is the line the match starts in.

## Configuration

Open **Settings → Community plugins → Transmute**; the settings are grouped under **"Connection"** and **"Behaviour"**. The ones you will touch first:

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/settings.png" width="600" alt="The plugin settings: the endpoint list with a reachability status per row, model selection, and the behaviour options">


- **Endpoints** — an ordered list of OpenAI-compatible servers (local or hosted, each with an optional API key); the first reachable one is used. With the **LLM Endpoint Manager** plugin installed, endpoints and keys come from there, and a Claude entry of the manager can be used too (the note content then goes to Anthropic, see Requirements). Enter the base URL without a trailing `/v1`. A key belongs to the server it was entered for on this device (scheme, host and port): after the address changes to another server it is not sent there until you click **"Use it here too"** or enter a new one.
- **Model** (per endpoint row) — each row carries its own model; empty lets the server pick whatever is loaded. The model row at the top of the panel (dropdown, refresh button, thinking toggle) writes into the active row.
- **Request** — the sampling values and the thinking level that are sent (collapsible). With the LLM Endpoint Manager, the values of the model profile chosen there apply where you set none.
- **Default scope** — "Whole note", "Selection" or "Whole vault".
- **Thinking** (in the **Request** section, also a toggle in the panel) — off by default; faster and more reliable answers from reasoning-capable local models.

Every setting with its default and effect: [settings table](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/features-and-usage.md#configuration).

## How it works

Transmute sends your instruction, plus a sample of the scope text, to the configured endpoint's `/v1/chat/completions` and asks for a single JSON object — `regex`, `flags`, `replacement`, `explanation` — never prose. The answer is parsed leniently (code fences and any `<think>` block are stripped, the first balanced JSON object is extracted), and one retry with the concrete error is sent back to the model if the first answer doesn't parse or validate.

Before a pattern runs, a static heuristic screens it for constructs known to cause catastrophic backtracking — nested quantifiers, quantified alternation over identical or overlapping branches, the same item repeated twice in a row, unbounded backreferences — and rejects it with a plain-language reason if it looks dangerous (for a pattern you typed or saved, **"Run it anyway"** releases it to the next step; a pattern you typed that only the growth check refuses has the same button, and then the run on your text decides). Then every pattern — from the model, the library, the history or typed by you — is checked in a background worker: first for how its run time grows on long lines, then by a run on your text with the time budget as its deadline. Only a pattern that finishes both runs in the window; if no worker can be started, it is not run. Typing again discards the check in progress. Line-by-line patterns run line by line under the time budget, however long a line is; multi-line patterns (an `s`/`m` flag, or a literal `\n` in the pattern) run once against the full text.

Nothing is written to your note until you click **"Apply"**. At that point, only the checked matches are applied — in reverse order, so earlier replacements never shift the offsets of later ones — and the result is written through Obsidian's editor API (`editor.replaceRange`), which is what puts the change on the normal undo stack.

## Documentation

New here? Start with [Getting started](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/tutorial.md). Something not working? See [Troubleshooting](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/troubleshooting.md). The [documentation index](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/README.md) lists everything; it follows the [Diátaxis](https://diataxis.fr) framework:

- **Tutorial** — get from zero to your first applied replacement.
- **How-to guides** — task-focused recipes (multiple endpoints, refining a rule, undoing, handling an unsafe-pattern error).
- **Reference** — settings, commands, error messages, the JSON contract.
- **Explanation** — why preview-before-apply is the core of the design, why there are two ways back from an apply, and how the guard against runaway patterns works.

See the [changelog](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/CHANGELOG.md) for release notes.

## Related

**[ksawl/obsidian-alchemist](https://github.com/ksawl/obsidian-alchemist)** shares the alchemy/transmutation imagery but a different job: it is a general vault-hygiene toolkit. Transmute is narrowly about turning a plain-language instruction into a reviewed, applied regex replacement — it does not aim to cover vault hygiene more broadly.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/CONTRIBUTING.md) for the workflow (test-driven, `main` always green, feature work in `feat/<name>`, Conventional Commits) and [AGENTS.md](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/AGENTS.md) for the architecture and module conventions. The canonical repository lives on [Forgejo](https://git.jkaindl.de/jkaindl/obsidian-transmute); GitHub (`johannes-kaindl/obsidian-transmute`) is a mirror.

## License

- **Code:** [AGPL-3.0-or-later](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/LICENSE). A commercial dual-license is available on request if the AGPL copyleft does not fit your use case.
- **Documentation and text:** [CC BY-SA 4.0](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/LICENSE-DOCS).

Copyright © 2026 Johannes Kaindl.
