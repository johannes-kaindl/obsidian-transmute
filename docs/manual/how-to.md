---
plugin: transmute
bereich: how-to
summary: "Task-focused recipes for getting things done with Transmute."
---

# How-to guides

Task-focused recipes for getting things done with **Transmute**. Each section is a self-contained recipe with steps. They assume the plugin is installed and a local endpoint is already configured — if not, start with the [Tutorial](tutorial.md) or the setup notes in the [README](../../README.md).

> The plugin's UI follows **Obsidian's display language** (English is canonical, German is the translation). This guide is written in English and quotes the English labels. The language is detected once when the plugin loads — reload the plugin to switch. See [Reference → UI language](reference.md#ui-language).

## Recipes

1. [Run on a selection instead of the whole note](#run-on-a-selection-instead-of-the-whole-note)
2. [Deselect individual matches before applying](#deselect-individual-matches-before-applying)
3. [Refine a rule that matched too much or too little](#refine-a-rule-that-matched-too-much-or-too-little)
4. [Undo (or redo) an applied replacement](#undo-or-redo-an-applied-replacement)
5. [Configure multiple endpoints (home + on the road)](#configure-multiple-endpoints-home--on-the-road)
6. [Point the plugin at Ollama instead of LM Studio](#point-the-plugin-at-ollama-instead-of-lm-studio)
7. [Pick or pin a specific model](#pick-or-pin-a-specific-model)
8. [Recover from an "unsafe pattern" error](#recover-from-an-unsafe-pattern-error)
9. [Recover from "the model did not answer with JSON"](#recover-from-the-model-did-not-answer-with-json)
10. [Raise the time budget for a large note](#raise-the-time-budget-for-a-large-note)
11. [Turn off reasoning suppression](#turn-off-reasoning-suppression)
12. [Use the Apple Intelligence endpoint](#use-the-apple-intelligence-endpoint)
13. [Run a saved rule without asking the model](#run-a-saved-rule-without-asking-the-model)

---

## Run on a selection instead of the whole note

Use this when you only want the rule applied to part of a note — a single section, a pasted block, a table — rather than the whole document.

1. Select the text you want to affect in the editor.
2. Open the Transmute panel (ribbon icon "Transmute").
3. Click the **"Selection"** button in the scope switch at the top of the panel.
4. Describe the change and click **"Preview"** as usual.

The instruction, the sample sent to the model, the preview, and the final "Apply" all operate on the selected text only — nothing outside the selection is touched. If you change your selection in the editor after generating a preview, re-run "Preview" (or "Refine") so the plugin reads the new selection; the preview does not follow editor changes automatically.

To make **"Selection"** the default every time you open the panel, set **"Default scope"** to **"Selection"** in settings (see [Reference](reference.md#settings)).

---

## Deselect individual matches before applying

Use this when the pattern is basically right but caught one or two matches you don't want to change.

1. Generate a rule as usual and look at the match list in the preview.
2. Click the checkbox next to any match you want to leave alone. Its row stays visible (so you can still see what it would have matched) but is excluded from "Apply".
3. Use **"Select none"** to start from nothing and tick only the matches you want, or **"Select all"** to go back to everything.
4. Click **"Apply"**. Only the ticked matches are written.

This is often faster than refining the instruction when only one or two matches are wrong and the rest are fine.

---

## Refine a rule that matched too much or too little

Use this when the generated pattern is close but not quite right — it caught something it shouldn't have, or missed something it should have.

1. After a rule is generated and you see the preview, look at what it actually matched.
2. In the refine box below the match list, describe the correction in plain language, for example:
   - `but not inside code blocks`
   - `also match single-digit days like 5.7.2026`
   - `only in headings`
3. Click **"Refine"**.

Transmute sends the model the full history of instructions and previous answers *plus* the real matches the current pattern produced — so refining is not a blind restart; the model sees exactly what its own pattern did. You can refine as many times as you like before applying; each round replaces the preview with a new one.

---

## Undo (or redo) an applied replacement

**Right after applying to a note or selection:**

1. Place the cursor in the note that was changed.
2. Press **Cmd+Z** (macOS) or **Ctrl+Z** (Windows/Linux) to revert the replacement in one step.
3. Press **Cmd+Shift+Z** / **Ctrl+Shift+Z** to redo it.

This works like any other manual edit, because Transmute writes through the editor.

**Later, for one note:** run the command **"Versions of this file"** (or click **"Versions"** next to **"Working on"**), pick the version saved before the apply and click **"Restore this version"**.

**After a vault-wide replacement:** click **"Undo"** on the result, or run the command **"Restore a run"** for an older one. Tick the files to restore and confirm.

---

## Configure multiple endpoints (home + on the road)

Use this when the machine running your local model isn't always the one you're editing on — for example a desktop running LM Studio, and a phone or laptop that reaches it over the LAN or a VPN.

**The idea:** put `http://127.0.0.1:1234` first (works on the machine running LM Studio itself) and a LAN address second (works from another device). Transmute tries them in order and uses the first one that answers, so the same settings work everywhere.

1. Open **Settings → Community plugins → Transmute**, under **"Connection" → "Endpoints"**.
2. You'll see one input field per endpoint, plus an empty field at the bottom that acts as "add new".
3. Click into the empty field and enter the LAN address of the machine running your server, e.g. `http://<address of the server>:1234`.
4. Press Tab or click away (the row commits on blur, not on every keystroke). A reachability icon appears next to the new row.
5. Click **"Test connection"** to re-check every row at once.

Notes:

- **Order = priority.** Transmute tries endpoints top to bottom and uses the first one that answers.
- **Removing an endpoint:** clear its field and click away. The empty row disappears.
- **Warnings, not blocks.** A row can show a warning icon (missing `http://`, missing port, a documentation-placeholder IP) without preventing you from saving it — these are hints, not validation errors.

---

## Point the plugin at Ollama instead of LM Studio

1. Start Ollama with a model pulled (`ollama pull <model>` if you haven't already) — it listens on port `11434` by default.
2. Open **Settings → Community plugins → Transmute**, under **"Connection" → "Endpoints"**.
3. Click the **"Ollama"** preset button — it adds `http://localhost:11434` to the endpoint list. (There's a matching **"LM Studio"** preset for `http://127.0.0.1:1234`.)
4. If you no longer want the LM Studio default tried first, clear its field to remove it, or leave both in place — Transmute falls through to whichever answers first.

---

## Pick or pin a specific model

Each endpoint row carries its own model. By default it is empty, which lets the server use whichever model is currently loaded.

1. Open the Transmute panel in the sidebar and use the model row at the top. Its dropdown is populated from the active endpoint's `/v1/models`; the choice is written into the active endpoint row (or, with the LLM Endpoint Manager, into the plugin's choice). A saved model the endpoint no longer lists stays selected and is marked *saved*.
2. If you've since loaded a different model on the server, click the reload icon (`refresh-cw`) in the row; it announces how many models it found.
3. To go back to "let the server choose", pick **Automatic** at the top of the dropdown (it names the endpoint's default model when it reports one). With the LLM Endpoint Manager installed, the last entry, **Other endpoint …**, opens the manager's settings. 3a. The row is locked while a rule is being generated.
4. You can also set the model per row under **Settings → Community plugins → Transmute → Connection**.

---

## Recover from an "unsafe pattern" error

Occasionally the model proposes a regular expression that Transmute's safety guard rejects before it is ever run — for example one containing a nested quantifier like `(a+)+`, which can hang on certain inputs. The panel shows a message such as *"The pattern nests quantifiers, which can hang the editor."*

This is not a bug to work around — the guard exists precisely to stop that pattern from running. To move forward:

1. Rephrase the instruction to be more specific about what should and shouldn't match — vague instructions are more likely to produce an unsafe generalization.
2. Click **"Preview"** again (or **"Refine"** if you already had a working rule and this happened during a refinement).
3. If it keeps happening for the same kind of instruction, try breaking it into two simpler rules applied one after another instead of one broad rule.

See [Reference → Risk messages](reference.md#risk-messages) for the full list of rejected constructs, and [Explanation](explanation.md#why-the-guard-has-no-web-worker) for why this check happens before execution rather than by cancelling a running match.

---

## Recover from "the model did not answer with JSON"

Small or heavily quantized local models occasionally answer with prose instead of the required JSON object, or wrap it in something the parser can't recover. Transmute already retries once automatically with the parse error sent back to the model before showing this message — so if you see it, the retry also failed.

1. Click **"Preview"** (or **"Refine"**) again; a second independent attempt often succeeds, especially with models that sample with some randomness.
2. If it fails consistently, try a larger or more instruction-following model — the JSON contract has no hard schema enforcement on the server side (deliberately, to stay usable with any OpenAI-compatible server), so the model's own instruction -following quality matters.
3. Simplify the instruction; very long or ambiguous instructions are more likely to derail smaller models before they get to the JSON.

---

## Raise the time budget for a large note

If a note is very large and a line-by-line pattern needs more than the default 2 seconds to scan it, the panel shows *"Stopped after the time budget at line N. Showing what was found so far."* rather than hanging indefinitely.

1. Open **Settings → Community plugins → Transmute**, under **"Behaviour" → "Time budget for running the pattern (ms)"**.
2. Raise the value (for example to `5000` for five seconds).
3. Re-run **"Preview"**.

Note that this setting only affects line-by-line execution. Multi-line patterns (using an `s`/`m` flag, or containing a literal `\n`) run once against the whole text and are not subject to the time budget — see [Explanation](explanation.md#why-the-guard-has-no-web-worker) for why.

---

## Turn off reasoning suppression

**"Ask reasoning models to skip thinking"** is on by default, which asks reasoning-capable local models (thinking-mode Qwen, DeepSeek-R1-style models, etc.) to skip their visible chain-of-thought for faster, more direct answers. `<think>` blocks are stripped from the answer either way before parsing, so turning this off does not change correctness — only response latency and, for some models, answer quality.

1. Open **Settings → Community plugins → Transmute**, under **"Behaviour" → "Ask reasoning models to skip thinking"**.
2. Toggle it off if you are using a non-reasoning model (where the setting has no effect) or if you specifically want a reasoning model to think before answering.

---

## Use the Apple Intelligence endpoint

Transmute can ask Apple's on-device model to write the pattern instead of a server. The request runs through an Apple Shortcut, so nothing leaves your device and no server has to run.

1. Install the **LLM Endpoint Manager** plugin, version 0.4.0 or newer, and set up its endpoint **Apple Intelligence (on-device)**. The endpoint and the shortcut it calls are created there; the setup is described at <https://jkaindl.de/uplink/apple-shortcuts/>.
2. Open **Settings → Community plugins → Transmute**.
3. In the **Endpoint** dropdown, pick **Apple Intelligence (on-device)**.
4. Leave the row's model empty. The shortcut decides which model answers.

A note below the dropdown repeats the limits. What to expect:

- The answer arrives **all at once**; there is no stream (Transmute never streamed the rule anyway).
- The answer is limited to about **4096 tokens**.
- The **Shortcuts app comes to the front** for a moment and then returns to Obsidian.
- Only **one request at a time** runs.
- The endpoint cannot call tools. Transmute does not need them.
- The wait is bounded by the timeout of the shortcut, set in the LLM Endpoint Manager. Transmute waits at least that long plus ten seconds, so the shortcut can report its own timeout first.

If the model's answer is not usable JSON, the usual recovery applies: [Recover from "the model did not answer with JSON"](#recover-from-the-model-did-not-answer-with-json). If the shortcut itself fails, see [Troubleshooting](../troubleshooting.md#the-apple-intelligence-shortcut-fails).

---

For the architecture and module layout behind all of this, see [AGENTS.md](../../AGENTS.md) in the repository root.

---

## Run a saved rule without asking the model

1. Save the rule once: after a rule ran in the panel, press **"Save to library"** under the rule. You can also add it by hand under **Settings → Transmute → Saved rules → "Add a preset…"** (name, pattern, flags, replacement).
2. Open a note, or select the text, and open the Transmute panel.
3. Switch to the **"Library"** tab and press **"Run"** on the row of the rule.
4. The panel returns to the **"Workspace"** tab and shows the [preview](reference.md#preview) as for any other rule. Edit the pattern there, deselect matches, then **"Apply"**.

---

## Decide on each change in the note instead of the dialog

1. Set **Settings → Transmute → Behaviour → "Review changes"** to **"In the note"**.
2. Click **"Apply"** in the panel. The changes are written into the note as marks (insertions underlined, deletions struck through) instead of opening the dialog.
3. Run **"Review the changes in this note"** (or click a mark) to see one card per change, and accept or reject each there.

If the note cannot take marks, you get the dialog and a short notice saying why. The setting applies to the current note and selection; a vault-wide run works as described under [vault scope](reference.md#preview).
