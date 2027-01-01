# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) (without a `v` prefix).

## [Unreleased]

## [0.33.1] — 2027-01-01

### Fixed

- Right after **Apply** has replaced every match, the panel says “All matches replaced.” and no longer offers “Why doesn't this match?”. Until now it said that the pattern found nothing.
- Closing the panel no longer asks about unapplied rounds after everything was applied.
- If LLM Endpoint Manager answers in an unexpected form, the plugin reports that there is no usable endpoint instead of failing.

## [0.33.0] — 2026-12-30
### Changed

- The history of past requests is on from the start and keeps 50 entries. This also applies after the update, unless your settings already hold a number (0 stays off). The files hold the requests and results, so this content is now written to the vault by default, in `Transmute/History`; set the number to 0 to keep nothing.
- “New” no longer asks when the history holds every round: the rounds are saved first, then the panel is emptied. It still asks when the history is off, keeps fewer entries than there are rounds, or saving fails.
- In the “Request” section, an empty field can be filled where the backend takes it, and each field says what it does. The reasoning effort is listed only while you have a value of your own; choosing a thinking level removes that value.

### Fixed

- A match inside an open change that you ticked in the whole note and then unticked in a selection starts unticked in the preview for the whole vault too.

## [0.32.0] — 2026-12-30

### Security

- An API key in the endpoint list now belongs to the server it was entered for on this device (scheme, host and port). If the address of an entry changes to another server, the key is not sent there: the row says “Key belongs to another server” and offers “Use it here too”. A newly entered key applies to the new server only; if you go back to the former address, its key applies again. Endpoints that are set up already keep working: on the first start with this version, a stored key counts for the address in the settings.
- A request with a key accepts `http` and `https` addresses only. Error messages no longer repeat a user name or password from a server address, and a failed request on mobile no longer quotes a header value.
- What a rule from the model writes into a note stays text: it does not turn into a query or script of another plugin. At rare places an invisible character (U+2060) is added. A passage of your own that such a rule renames stays as it is, and a replacement you typed yourself is written exactly as typed. A rule saved to the library remembers that it came from the model; rules saved by earlier versions count as yours.

### Added

- With the LLM Endpoint Manager, the values of the model profile chosen there (sampling values, thinking level, context window, answer length) are sent with your requests. Your own values in **Request** come first, and the section names the profile a value comes from. Without the manager, or with a version without profiles, nothing changes.

### Changed

- The endpoint list says when an entry uses a key that is not stored on this device, for example on a new one, so that you can enter it there.
- The answer and thinking text in the panel can be selected and copied.
- The notice about a damaged `data.json` says before you start over that your saved rules are stored in that file and would be gone.

### Fixed

- **Whole vault:** a note counts as written only when the change is in the file. If saving fails, for example on a full disk, the run stops and names the note. A note with unsaved text is written through its editor, so neither your text nor the replacement gets lost. A note that Obsidian is still loading or saving, or that another program changed since the preview, is skipped and named.
- A note that is being edited in a Canvas card or in the page preview is written through that editor. Until now the card could save its old text over the replacement although success had been reported.
- With the same note in the main window and in a window of its own, the view you are typing in is saved first. A table cell you are typing in stays open when the plugin changes text around it or in it, and a change in a table is no longer reported as not saved only because Obsidian lined up the columns.
- A change in several places of an open note is written piece by piece, still as one undo step, so a cursor between them stays where it is.
- Ticks in **Whole vault** now belong to the note, not to its path: a match you unticked stays unticked when you rename or move the note, cut the line into another note, try another pattern and return, or change ticks in the open note. Notes with the same text no longer take over each other's ticks.
- **Whole vault:** when you change the filter, the old list disappears at once, so a late preview can no longer make **Apply** write to notes outside the filter. Skipped notes are named (the first five).
- With **Review changes** set to **In the note**, matches inside open changes of a note start unticked in all scopes.
- **Selection:** if the selected text occurs more than once and its place is no longer certain, nothing is written and the panel asks you to select it again.
- A match of a pattern that spans lines shows the line it starts in, also on the command line (`line` was `null`).
- Cmd+Enter on the Mac sends the request again. Obsidian kept the key for itself.
- Rare losses in the settings file are prevented, for example a change made on a new device while a damaged `data.json` arrives from another one, or after the start of the plugin failed.
- A note cut in the middle of an emoji no longer makes a request fail.
- The text of a row in the list of versions sits in the middle of the row.

### Known limits

- If the same line stands in several notes and you move it back and forth between them, or if a sync or another program renames a note or exchanges the text of two notes, an unticked match can in rare cases come back ticked. Look at the ticks after such a change before you apply.

## [0.31.1] — 2026-12-25

### Changed

- If `data.json` is there but cannot be read (damaged or half synced), the plugin does not start. Until now it started with default settings. The file stays as it is. A notice names it and offers “Start over with default settings”, which keeps the damaged file under another name. As soon as a readable version arrives, for example from Obsidian Sync, the plugin starts by itself.

### Fixed

- Applying matches in an open note also works if they make its properties shorter, or if the cursor is in a property that changes. The same holds for restoring an earlier version. Until now Obsidian could bring the old text back although Transmute had reported success.
- When matches in an open note are replaced, the numbers of the lines in and right below them stay as they are. Until now Obsidian counted them again: “24. December” could become “5. December”.
- With the same note open in two panes, typing in the second pane while the plugin was still saving could bring back the old text. The change now reaches both panes before it is saved.
- An open note that is not stored as UTF-8 text, for example in Latin-1, is no longer changed, and the message says why. Until now applying matches replaced its umlauts and other special characters for good. **Whole vault** already skipped such notes.
- **Whole vault:** if a note cannot be saved while you undo a run, for example on a full disk, the notes restored before it are reported, and **Undo** stays for another try. Until now the whole undo counted as failed.
- **Whole vault:** what you typed into an open note right before a run is part of the version kept for undo. Until now it could be lost if you ticked that note by hand when undoing the run.
- A match that runs over several lines shows the line it starts in. Until now it always showed “Line 1”.
- While the LLM Endpoint Manager is turned on but cannot read its settings, nothing is sent to an older address stored in this plugin.
- If a settings change cannot be saved, for example on a full disk, a notice says so. Until now it was lost without a message when Obsidian closed.

### Known limits

These cases are not new, 0.31.0 has them too.

- In some cases a match you unticked is ticked again, and **Apply** then replaces it. Look at the ticks once more before you apply if
  - you unticked something in one note, chose matches in another note, and came back to the first;
  - you deleted a line you had unticked, chose matches again, for example with **Select all**, and then brought the line back with undo.
- With the scope **Selection**, the wrong one of two lines that read the same can be replaced if the text above them changed after you selected. Select the line again before you apply.
- For **Whole vault**, the cases listed under 0.31.0 still apply.

## [0.31.0] — 2026-12-25

### Added

- A pattern you typed that Transmute considers slow now offers **Run it anyway**. It then runs on your text in the background, within the time limit.
- After a result with matches, the request and pattern fields fold away so that the list gets the space. A button brings them back.
- “Model for diagnoses” in the connection settings: “Why doesn't this match?” can use a model of its own. Without a choice the model of the rule answers, as before. The choice applies only at the endpoint where you made it.

### Changed

- Patterns you type are now checked in the background before they run, like patterns from the model. A slow pattern no longer freezes the window. A pattern that has finished there runs without the limit of 4,000 characters per line.
- The list of the vault preview shows each match with a few words around it, and the preview shows its progress while the pattern is being checked.
- On phones and tablets, a model server that needs an API key must now allow requests from the app (CORS). Servers without a key work as before.

### Fixed

- What you unticked now stays unticked in far more cases: after applying, after changing only the replacement and after switching the scope. A match whose place in the text has changed is not ticked, and the status says how many. Before, the next click could replace what you had taken out. For **Whole vault**, some cases remain; they are listed below.
- **Whole vault:** a file is written only if it still holds the text of the preview. Files that were changed, moved or deleted since are skipped, and the message says how many.
- **Whole vault:** narrowing the filter clears the preview, so nothing outside the shown scope is written. The preview takes the notes that exist now, also those created or renamed after you opened the window.
- **Whole vault:** of several entries with the same line, deleting or moving one no longer passes its tick on to another.
- **Whole vault:** notes that start with a byte order mark (BOM) are no longer skipped. The mark stays in the file.
- **Whole vault:** a frequent pattern such as `[a-z]` no longer keeps the preview of several thousand notes from finishing.
- When a pattern does not finish on your text, the message says so and names the longest line.
- Loading a saved or past pattern no longer freezes the window while it is being checked.
- The settings page shows the stored system prompt when you open it again. Before, it could show an old text, and the next key you pressed replaced your prompt with it.
- Whole vault: if a note changed while the Transmute window was open, Transmute could replace text you did not mean to change. A note that no longer matched your filter was still changed. And if a note was edited between the preview and “Apply”, the next preview ticked everything in it again, also what you had unticked. A run that went wrong can be undone: run the command “Restore a run” and choose it.
- Still open: in some cases a match you unticked is ticked again in the next preview, and “Apply” then replaces it. Look through the list again before you apply if, since the last preview, a note
  - was renamed and also edited, renamed after a run had changed it, or renamed while another note took its old name;
  - was moved and then moved back;
  - now has exactly the text that it or another note had in an earlier preview. Notes made from the same template, such as daily notes, get there easily: after a run, one can read just as another did before;
  - uses Windows line breaks without one at the very end, and lines were added, removed or reordered at the end.

### Security

- With an API key, loading the model list and checking the server no longer follow a redirect to another server. Before, the key could be sent on to it.
- On phones and tablets, a request with an API key no longer follows a redirect.

## [0.30.0] — 2026-12-24

### Added

- Command "Open sidebar".
- The regex cheat sheet has its own tab.
- Optional history of past requests.

### Fixed

- Patterns from the model, the command line or the library that could hang the app are rejected or stopped.

### Changed

- Patterns you did not type (model, suggested fix, library, history) first run in a background worker; where none can be started, a growth test and a 4000-character line limit apply and Transmute says so.

## [0.29.1] — 2026-12-23

### Changed

- Requires Obsidian 1.16.2 or later.

### Fixed

- Docs: "Why doesn't this match?" also sends a text sample to the model, and configured endpoints are asked for their model list.

## [0.29.0] — 2026-12-22

### Added

- Warning mark in the settings when endpoint or model is missing; docs for reviewing in the note and saving rules.

### Changed

- The plugin is built with obsidian-kit 0.161.0 and code-kit 0.131.0.

## [0.28.1] — 2026-12-17

### Fixed

- The saved-rules explanation line now shows in settings; link-style buttons ("or write the pattern yourself", "save as preset") no longer render as grey buttons and have more spacing.

## [0.28.0] — 2026-12-13

### Added

- "Save to library" under a rule saves the current pattern, flags and replacement under a name.
- New CLI action transmute:preview-vault: read-only preview of a rule over a folder or the whole vault.

### Changed

- The library (sidebar and settings) shows each rule's replacement, with whitespace made visible and an empty one as "(delete)".

### Fixed

- After an "In the note" review, the notice says that marks were written instead of "Applied replacements".

## [0.27.0] — 2026-12-11

### Added

- Review changes can now be written into the note as marks (setting "Review changes" > "In the note"). You accept or reject each one in the note or in the new sidebar (command "Review the changes in this note"). The default stays "Before writing".
- The help row in the settings has a button to request a feature.

### Fixed

- The confirmation before a vault-wide replacement counts only the files that will be written, and nothing is written if the selection or the rule changes in the meantime.
- A long press on a match card right after typing is no longer lost.
- The vault preview over thousands of files freezes Obsidian for a much shorter time.
- Restoring an earlier version of a file that starts with a byte order mark keeps that mark, also while the note is open in the editor.
- The "Status bar" switch in the settings shows the saved choice again after the settings are closed and reopened.

### Security

- API keys still stored as plain text in the plugin's data file are moved to Obsidian's secret storage on load, also when LLM Endpoint Manager provides the connection. A key is only removed from the file once the secret storage returns exactly that value.
- More patterns that can freeze Obsidian are refused, such as `(a+){3}`.

## [0.26.1] — 2026-12-11

### Changed

- The confirmation before a large vault-wide replacement uses Obsidian's standard dialog.

### Fixed

- A vault-wide replacement no longer refuses to run because one note is not valid UTF-8. Such files are left unchanged and named in the result; the others are replaced.
- Changing the rule discards the vault preview, so you cannot apply a list computed for an earlier rule. Before the first preview a hint replaces "0 files · 0 matches", and a replacement that finds nothing to write no longer leaves an empty entry in "Saved runs".
- A diagnosis that gets no usable answer shows as an error in the status line instead of with a green check.
- Clicking a match card right after typing in a rule field is no longer lost.

## [0.26.0] — 2026-12-06

### Changed

- The settings page is now an overview with sections (Behaviour, Saved rules, Appearance, Connection, Advanced) and a help line on top. Your saved rules are a list you can add to, edit and remove from. Stored values keep working; no keys change.

## [0.25.0] — 2026-12-05

### Added

- A run can be stopped, and the model's answer and thinking appear while they arrive. One run at a time; a run keeps going when you close the panel.
- Every instruction or hand edit is kept as a round you can go back to. A saved pattern from the library adds a round instead of replacing what you had.
- The command "Toggle thinking" and a status bar item that shows a running request (can be switched off in the settings).

### Changed

- The panel uses the same request window as the sibling plugins: target and "New" at the top, model line, instruction field, and a footer with "Apply", "Copy pattern", the versions of the file and "Discard". The "Versions" button is now in that footer.
- Matches in a note or selection are shown as a checklist with "Replace" and "Keep".
- "Don't write, revise" in "Review changes" now puts your comments into the instruction field, from where you send them as the next refinement.
- The command "Reset search and replace" asks before it clears the rounds. After "Apply" the rule stays; "New" clears it.
- The model reads a note with open CriticMarkup suggestions as if they had been rejected; matching, review and writing use the note as it is.
- An unusable model answer stays visible in the answer area.

### Fixed

- Text you type into the rule fields survives when the panel redraws.

## [0.24.0] — 2026-12-05

### Added

- Review every change before it is applied to a note: "Apply" in a note or selection now opens "Review changes", where you accept, reject or comment on each change. "Don't write, revise" sends your comments to the model as the next refinement.
- "Versions of this file": the whole note is saved before every apply. The command "Versions of this file" or the "Versions" button next to "Working on" shows the saved versions, compares them and restores one.
- "Saved runs": the snapshots of vault-wide replacements, including those of earlier versions, are listed and can be restored, with the command "Restore a run" or the "Saved runs" link in the vault scope.

### Changed

- "Undo" after a vault-wide replacement opens the dialog "Restore a run" with a checkbox per file. A file you edited since the replacement is not ticked and says why; if you tick it, its current content is saved before it is overwritten.
- Internal: the code of the plugin now lives in the shared library obsidian-kit and is copied into this repository at a pinned version (obsidian-kit 0.130.0, code-kit 0.108.0). Settings and command line actions are unchanged.

### Fixed

- A vault-wide replacement no longer damages notes that are not valid UTF-8 (for example saved as Latin-1 by another program). Versions 0.5.0 to 0.23.0 are affected: if such a note had a match, the characters that could not be read (such as umlauts) were replaced by the replacement character U+FFFD, and the snapshot held the same damaged text, so "Undo" could not bring the original back. Now a run that includes such a note is refused before anything is written, and the message names the file; untick it to run on the others.

## [0.23.0] — 2026-12-05

### Security
- "Undo" of a vault-wide replacement is restricted to what the replacement itself wrote. Versions 0.21.0 and 0.22.0 are affected: if the stored snapshot had been altered after the replacement, "Undo" could overwrite other files, also outside your vault. An altered snapshot is now refused and nothing is changed; a snapshot from an earlier session only restores visible vault content. Updating is recommended.
- The guard that cleans model output before it is shown is hardened further.

### Added
- Commands at Obsidian's command line interface, all of them reading only: `transmute:status`, `transmute:presets`, `transmute:candidates`, `transmute:preview` and `transmute:preset-preview`. There is no command that applies a rule; you review every match in the panel. See "Command line" in the README.

### Changed
- Shared library updated (obsidian-kit 0.127.1, code-kit 0.106.1).

### Fixed
- When "Undo" is refused, a notice says why and the result stays on screen with its "Undo" button, instead of the panel staying at "Restoring".
- Settings: the connection and preset blocks have the same inner spacing as the rows around them.

## [0.22.0] — 2026-12-02

### Changed
- Obsidian 1.15.1 or newer is required (before: 1.11.4). The settings page is drawn only from Obsidian's declarative settings now; adding or deleting a preset redraws it.
- Shared library updated (obsidian-kit 0.116.0, code-kit 0.97.0).

### Fixed
- Settings: the preset rows no longer run out of the card on the desktop; the name stands above its fields and the delete button is reachable again.
- When Obsidian cannot provide a sidebar pane, "Open search and replace" now opens the view as a tab instead of doing nothing.

## [0.21.0] — 2026-12-01

### Changed
- Snapshots of a vault-wide replacement now use the shared run snapshot of the kit and live under `snapshots/by-run/<time>/`. Snapshots taken before stay where they are, can still be restored and are thinned out together with the new ones by the same rule as before. Undo still leaves alone every file that was edited after the replacement, now also a file edited while the replacement was running.
- The note the panel works on is found by the shared kit helper: the active note first, then the most recent note in the main area or in a pop-out window.
- The sidebar view is now titled "Search and replace" ("Suchen und Ersetzen"), and the commands follow it: "Open search and replace" and "Reset search and replace" (before: "Open panel", "Reset panel"). The command ids stay the same, so bound hotkeys keep working.
- Shared library updated (obsidian-kit 0.115.0, code-kit 0.96.0). When the chosen model is gone, the reason now stands as a hint line under the model bar instead of only in the tooltip of the warning sign.

## [0.20.1] — 2026-11-24

### Fixed
- **A snapshot before a vault-wide run now creates the whole folder chain**, including the top-level folder. Before, the topmost folder of the chain was never checked, so on a device whose file adapter does not create parents the snapshot (and with it the run) failed. The folder creation is the shared one of the kit now.

### Changed
- Shared library updated (obsidian-kit 0.108.0, code-kit 0.88.0); the hub tab bar styles gain the rules for the overflow menu (not used here yet).

## [0.20.0] — 2026-11-19

### Changed
- The check for patterns that can hang the editor is now the shared guard of the kit. It refuses everything it refused before and two more shapes, each with its own message: alternatives of which one starts like another inside a repeated group (`(a|aa)+`), and the same item twice in a row with unbounded repetition (`.*.*=`). A repeated group that holds an unbounded repetition anywhere in its body, not only at its end (`(\w+\s?)+$`), is refused as well. As before, a hand-written pattern can still be run anyway after you confirm.
- `u` together with `v` is reported as an unusable flag instead of an engine syntax error.

## [0.19.2] — 2026-11-18

### Fixed

- **A vault-wide run no longer crawls while Obsidian's window is hidden or in the background.** The short pauses that keep the app responsive during a long scan took about 130 ms each in a hidden window (against well under a millisecond now); the pause uses the shared library's macrotask pause (code-kit 0.75.0). Closing the panel also stops a running scan.

## [0.19.1] — 2026-11-15

### Changed

- **The model row follows the endpoint manager more closely** (shared library obsidian-kit 0.93.0): when the manager is switched off or comes back, the model row notices within about two seconds and redraws, without a restart.
- **A removed `iframe`, `frame`, `object` or `embed` in a model answer stays in the page for another 250 ms as a hidden, empty shell** (link guard of code-kit 0.73.0). The error box "A JavaScript error occurred in the main process" that Obsidian could show for an `iframe` with an `app:`, relative or `file:` target no longer appears.

## [0.19.0] — 2026-11-14

### Changed

- **The model dropdown in the panel lists the models of all your endpoints, grouped by endpoint** (shared model row of obsidian-kit 0.89.0). The first entry is "Automatic" (with the endpoint and its default model), every endpoint has its own group with "Default (…)" and its models, the last entry "Manage endpoints …" opens the settings of the endpoint manager and selects nothing. A choice fixes endpoint and model for this plugin only, never the model of another plugin; an endpoint that does not answer keeps its group with a disabled note ("not reachable", "no models reported"). If the chosen endpoint was switched off, deleted or lost its key, the row shows "Automatic" with a warning symbol and the reason in its tooltip, and your saved choice stays untouched. The row redraws itself when the endpoint or the choice changes elsewhere, and the open list is never redrawn while you are choosing. Without the endpoint manager the row stays a plain list as before.
- **The model row and the model choice now name and bind the endpoint the endpoint manager really uses** (before: the first switched-on one, even when it was not reachable). A model choice made while the chosen endpoint is switched off or deleted now applies to the automatically chosen endpoint.
- **The thinking level in the model row is a dropdown with the levels of the model** (instead of the on/off button), and the model row is one line. For gpt-oss models that cannot be turned off the lowest level is "minimal" again (code-kit 0.65.0; since 0.39.0 it was "low"): a stored "off" is sent as `reasoning_effort: "minimal"`. Measured only on a gpt-oss behind Open WebUI; LM Studio and direct Ollama are not measured.
- **The insertion colour of the diff view (redline) is a little stronger in the dark theme** (obsidian-kit 0.89.0: 75 instead of 80 percent of the accent colour mixed with the text colour; the kit measured the contrast at 4.5 : 1 or more in the default theme, light and dark).

## [0.18.1] — 2026-11-14

### Security

- **Links and forms in model answers are now cut harder.** The link guard of the shared library (obsidian-kit 0.88.0, code-kit 0.68.0) removes event-handler attributes (`on*`) from every element of an answer, and `form`, `formaction`, `ping`, `commandfor`/`popovertarget` and `label for` as well; a model answer can no longer submit a form or fire a script-like attribute. Only the four guard modules moved to the new version, the rest of the shared library stays where it was. The GUI smoke has new checks that measure this in the real window.

## [0.18.0] — 2026-11-11

### Changed

- **When the model's answer is not a usable rule, the follow-up question is now worded by the shared kit** (code-kit `answer-retry`): "Your previous answer was not valid: …" followed by "Answer again with a single valid JSON object and nothing else." (before: "That did not work: …"). The plugin still asks again once per round, and the bad answer goes back with the reason as before.
- **A failing endpoint is no longer asked a second time.** Before, a connection error, a Shortcuts error or an answer cut off at the token limit with no usable text started a second call that met the same state; now the error appears at once with the same message as before. Only an invalid answer (no JSON, wrong shape, unsafe pattern, bad flags, pattern that does not compile) is retried.

## [0.17.0] — 2026-11-08

### Changed

- **The hit list shows matches and replacements as a redline**: matched text is struck through, the replacement is underlined, both only as a text colour without a background fill (the kit's `renderRedline`, obsidian-kit 0.80.4). Before, the plugin set no text colour and the text was hard to read on a light background. Contrast measured in the default theme, Field Report and Kuro, light and dark: at least 5.1 to 1.

### Fixed

- **The preset "Remove line breaks within paragraphs" now loads on iOS before 16.4**: the pattern needs no lookbehind (`(?<…)` does not compile there; store lint 0.5.0 `regex-lookbehind`). On a corpus of about 4000 random texts and hand-written edge cases the result equals the old one; two edge cases differ on purpose (a bare marker directly before the line break, a `\r` or U+2028 in the middle of a line), and the preview now marks the whole line instead of only the line break.
- **A saved preset that still carries the old default pattern is moved to the new one when it loads** (only when pattern, flags and replacement are exactly the same; name and id stay, modified presets are left alone). Whoever had saved it on first start kept carrying the old pattern.

## [0.16.1] — 2026-10-26

### Fixed

- **A link the guard cut in the model's thinking text now looks like text.** The guard removes the target of a dangerous link (`javascript:…`, an Obsidian link) but kept its class, so it stayed violet, underlined, with a pointer and an arrow icon and did nothing. In the "Reasoning" block it now has the colour of the text around it, no underline, no pointer and no icon; links with a target stay as they are.

### Changed

- **Vendored `obsidian-kit` 0.72.0 (was 0.70.0) and `code-kit` 0.38.0 (was 0.37.5).** Two things you may notice in the model row: when the thinking button is locked because the model always thinks, it is readable now (before it looked disabled, contrast 1.8:1 light and 2.3:1 dark; now 4.4:1 and 5.5:1), and with a Claude model and thinking off the button's tooltip names the reason once ("Thinking: lowest level. Thinking can't be fully turned off here; …") instead of adding a second sentence. The other changes of these kit releases (a Live-Indexer fix and `detectEol` in code-kit, the new `onRefreshed` option of the model row, a quieter linear-time test probe, the Anthropic wire moving into code-kit) touch modules this plugin does not use or have no visible effect here; the copy of `link-guard` has new comments only.

## [0.16.0] — 2026-10-25

### Changed

- **Kit pin raised to obsidian-kit 0.70.0 and code-kit 0.37.5.** The chat-window changes of that release are not used here; the other effects are listed below.
- **The model row at the top of the panel is the kit's model row.** The dropdown lists the models of the active endpoint; *Automatic* names the endpoint's default model when it reports one; a saved model the endpoint no longer lists stays selected and is marked *saved* (the "no longer offers" notice is gone); the refresh button announces how many models it found; with the LLM Endpoint Manager installed, the last entry **Other endpoint …** opens the manager's settings (it never switches the endpoint by itself). The row is locked while a rule is being generated and is no longer redrawn with the panel, so it keeps its focus.
- **The family that decides whether thinking can be switched off comes from the endpoint source, not from the model name.** A Claude endpoint (or any family the manager reports) now reads "Thinking: lowest level" even when the model is called something the name guess does not know.
- **Links in rendered model answers lose dangerous targets.** The panel renders answers through the kit's guard, which now also strips link targets: `javascript:`, `data:`, `vbscript:`, `file:` and `app:` always, and `obsidian://` links unless allowed (off by default). A link that is stripped keeps its look but has no target. Pictures were never affected here (model Markdown images are already turned into text before rendering). `http`, `https`, `mailto` and note links stay.
- **For a model that cannot switch thinking off, the button reads "Thinking: lowest level"** instead of "Thinking: minimal", and its tooltip and screen-reader name give the reason ("Thinking can't be fully turned off here; the lowest available level is sent."). The text now comes from the shared kit, so it is the same in every plugin that has the button, in German as well ("Denken: niedrigste Stufe").

### Fixed

- **A secret restored into a JSON answer comes back unchanged.** A value that the redaction had hidden (a private key whose line breaks are written as `\n` in the source JSON) was escaped a second time when it was put back, so the key differed from the original. The kit now recognises an already escaped original and inserts it as it is.

## [0.15.0] — 2026-10-25

### Added

- Transmute can now use Claude (Anthropic) when the LLM Endpoint Manager lists a Claude entry. This is an opt-in in the plugin (`transports.anthropic`); without the manager nothing changes, and a Claude entry never appears in the plugin's own endpoint list. **The instruction, the text sample (the open note, or up to the first three notes of the scope with their paths) and, when refining, the earlier instructions, rules and up to three matching lines then go to Anthropic**, not to a local model. Choice trap: with the choice on "Automatic" the manager's list order decides, the first reachable, enabled chat entry wins, so a Claude entry above your local one is used first; pick your local endpoint explicitly in the settings, or move it up in the manager, to stay local. The README, `SECURITY.md` (which used to say that note content goes only to a local endpoint) and the manual say so.
- **Behaviour on Claude:** the fixed temperature 0 of a run is not sent (the API rejects it on Claude 4.7 and newer; "Last request" shows it as `override-dropped`). So the intent "same input, same rule" does not hold there: the same instruction can give a different rule. The preview before anything is written stays as it is.

### Changed

- Kit pins raised to obsidian-kit 0.69.1 / code-kit 0.36.0 (from 0.61.0 / 0.34.0); the four modules the newer connection needs (`anthropic-wire`, `override-guard`, `anthropic-transport`, `plugin-api`) are vendored, the bundle grows by about 16 KB.
- Settings, "Request" section: when a request would make LM Studio load a different model and push a loaded one out (JIT loading), the section warns about it. Next to the hint "model family detected" there is a button "Set family in the manager" that opens the LLM Endpoint Manager's settings. Where "off" is not possible (Gemma 4 on LM Studio, Claude), the thinking control reads "Thinking: lowest level" and the reason is in its tooltip; for Claude the field is called "Thinking effort (effort)". New styles for the section are in `styles.css` (`REQUEST_SECTION_CSS`).
- Code-kit 0.36.0 adds the endpoint role "used for search, does not write" and makes the folder filter fail closed on an unreadable path. Neither changes anything here: this plugin has no search-only endpoints, and the folder filter answers the same for every path checked (sibling folders, `..`, NUL).

## [0.14.2] — 2026-10-23

### Changed

- Kit update (code-kit 0.28.0 → 0.34.0). Whether a model on LM Studio thinks or sees images now comes from its metadata instead of only its name, so the thinking toggle can appear for more models. Claude models are recognised as models that take images and, from the Fable, Opus 4.7 and Sonnet 5 generations on, as models whose thinking cannot be switched off.
- The folder filter of a vault-wide run uses the shared kit module `folder-scope`: whole folder names only (`10_Not` no longer reaches into `10_Notizen`), names that differ only in Unicode normal form match, and a folder containing `..` holds nothing. With an empty folder and "include subfolders" switched off, only the notes in the top level of the vault are taken; before, every note in every folder was taken.
- The selection a rule was previewed on is found again by the shared kit module `text-anchor`, and the context around a hit is clipped by `clip-context`; both answer as the local versions did, nothing changes on screen.

## [0.14.1] — 2026-10-16

### Changed

- Vendored `obsidian-kit` 0.61.0 (was 0.60.1) and `code-kit` 0.28.0 (was 0.27.1). You will notice four things:
- Gemma 4 in LM Studio no longer breaks a rule. LM Studio ignores "thinking off" for this model and writes the thought into the answer text, in front of the rule; the plugin now cuts it off, so the rule it reads is the model's answer and not a draft from its thinking.
- With "thinking off" on Gemma 4 in LM Studio the plugin now sends the lowest thinking level, because LM Studio ignores "none" there. The model still thinks a little (a few more tokens and a bit more time). The thinking button says so ("cannot be fully turned off here"), and the "Request" section shows the same note.
- When no endpoint answers and you use the local endpoint list, the message is now the kit's: "No endpoint reachable. Check the endpoint list in the settings — the test button says which one answers." It adds the hint about the test button. With the LLM Endpoint Manager the message still names the actual reason.
- A backend or model family that this version does not know yet no longer makes a request fail; the "Request" section names it and sends only the standard fields.

## [0.14.0] — 2026-10-14

### Added

- **A "Reset panel" command**, and "Reset" in the panel now asks first when a preview is showing. The preview and its history are discarded; the note stays unchanged. Without a preview, Reset works without a question as before.

### Changed

- **Snapshots are kept by day, week and month instead of "the last 5".** After a vault-wide replacement the snapshot folders are thinned the way backups usually are: the newest six of today, the oldest of each of the last 7 days, 4 weeks and 6 months. The newest snapshot is always kept, so "Undo" for the last replacement keeps working. The setting "Snapshots to keep" is gone; older folders are read as before, and a folder whose name carries no time is never deleted. New snapshot folders carry milliseconds in their name (`2026-08-14T17-02-11-123Z`).
- **The model's reasoning is shown as formatted text** instead of a plain block (links and images in it are neutralised first).
- **The ribbon tooltip and the command "Open panel" follow the interface language.**
- **The thinking button is the kit's** (same label, icon and spacing as in the other plugins). For a model without an "off" (gpt-oss) the button reads "Thinking: minimal" instead of "Thinking off" and switches between minimal and the chosen level; before, it was disabled and said "Always thinks".
- **In a narrow sidebar the scope buttons and the model row wrap instead of being cut off.**

### Fixed

- **Error messages name the real reason when the LLM Endpoint Manager has no endpoint for you:** a missing API key, an endpoint switched off there, an endpoint that no longer exists, or a manager that does not answer — one text each, in English and German — instead of one generic "no usable endpoint" (obsidian-kit 0.60.0).
- **The warning about discarded request settings lists them sorted** instead of in the order they were stored (obsidian-kit 0.60.1, code-kit 0.27.1).
- **The Apple Intelligence hint under the endpoint choice now appears when you pick that endpoint**, not only after reopening the settings.

## [0.13.1] — 2026-10-14

### Changed

- **The model ID in the endpoint list stays visible.** At normal window width the model ID in an endpoint row is no longer cut off; a very long ID gets its own line, and in a narrow window the block of model field and buttons moves to a second row as a whole (obsidian-kit 0.59.1).

## [0.13.0] — 2026-10-12

### Added

- **A "Library" tab in the panel.** A tab bar (the kit's hub) now switches between "Workspace" (the panel as before) and "Library": your saved rules as a list with a "Run" button per row. "Run" fills in the saved pattern and replacement for the current note or selection and switches back to the workspace, where the preview appears — no model call. The row of preset buttons under "or write the pattern yourself" is gone; the rules live in the tab.

### Fixed

- **Running a saved rule now shows it in the pattern and replacement fields.** Before, the preview was computed from the rule but the two fields stayed empty.

### Changed

- **Kit pins raised to obsidian-kit 0.59.0 / code-kit 0.24.0** (from 0.57.0; the 0.58.0 release only adds test helpers, nothing visible). Visible effects:
  - **Settings, endpoint list:** the "move to top" and "remove endpoint" buttons stay together in one row instead of the trash can wrapping alone into a second line; the key and model fields are a little narrower and the address stays fully visible.
  - **Settings, "Request" section:** for an endpoint whose model family is not known yet it now reads "Family: not detected yet · Backend: not detected yet" with a note that this is normal for a freshly added endpoint (the LLM Endpoint Manager records family and backend), and the fields say "Not sent yet — waiting for the model family" instead of "Not sent — the model family is unknown".
- Kit pins raised to obsidian-kit 0.57.0 / code-kit 0.24.0. Classifying a failed Shortcuts call (timeout, busy, cancelled, unsupported) now uses the kit's shared `classifyShortcutFailure` instead of a local copy; it returns the same reason and message for every status and error body, so nothing changes for you.

## [0.12.0] — 2026-10-12

### Changed

- **The connection now comes from obsidian-kit 0.56.0 and code-kit 0.23.0.** Visible effects:
  - **Context length per endpoint row.** Below a reachable row with a model the settings show "Context: loaded N · max M tokens" (only "max M" while the model is not loaded; nothing when the server names no number), read from LM Studio or Ollama with a 5-second limit per attempt.
  - **The model dropdown of a row offers "— (server picks)" again** (the screenshot in the settings docs shows it). Choosing it removes the row's model, so the server decides.
  - **Long streamed answers render faster and leak less** (incremental guard against remote content in model output), and closing the panel while an answer is still rendering no longer cuts off the last guard pass.
  - **The `<think>` stripping that checks every answer is linear.** A degenerate answer with tens of thousands of `<think>` tags used to freeze for seconds.
  - The wording of the status icons and input hints in the endpoint list is now the kit's (English and German).
- **Reading the rule from a model answer comes from code-kit `llm-json`.** Of the existing cases nothing changes, but:
  - JSON behind prose that contains brackets (`see [1]: {…}`) is found now; before it was reported as "no JSON".
  - A bracket pair that is not JSON in front of the real object no longer hides it.
  - **An unclosed `<think>` now drops everything after it** (before, a JSON behind it was still read). This applies to the rule and to the diagnosis text.
  - With several stray `</think>` the text is cut up to the last one.
  - Reading is linear for degenerate answers (measured up to 50 000 repetitions: a few milliseconds).
- **The version history uses code-kit `rounds`** (selecting, appending and the "tune again builds on the active version" cut). Nothing changes for you: stepping back and tuning again still appends after the last version and builds on the one you selected, and nothing is cut off.

### Removed

- Internal: `extractChatContent`, `extractFinishReason` and `extractReasoning` (unused since 0.8.0).

## [0.11.0] — 2026-10-11

### Changed

- **The global *Model* setting is gone; each endpoint row carries its own model.** An existing value moves once into the rows that had none. The model dropdown in the panel now writes into the active row (with the LLM Endpoint Manager: into the choice), and "let the server choose" empties it. With the Manager, the panel now shows the model that is actually used, including the Manager's default, instead of only an explicit choice.
- The connection now comes from obsidian-kit 0.53.0 and code-kit 0.21.1. A fenced Mermaid diagram in a model answer that could load remote content is shown as plain text.
- The connection now masks `Bearer` tokens more broadly (code-kit 0.21.x: from 8 characters, case-insensitive, `=` allowed in the token). Prose such as "Bearer authentication" is sent to the model as `Bearer [redacted-token]` and comes back that way in the answer.

### Fixed

- A model answer with tens of thousands of unclosed `<think>` tags no longer freezes the panel: stripping thinking blocks is now linear (50,000 tags took 2.5 s, now under a millisecond). With two or more stray `</think>` the text is cut after the last one.

## [0.10.1] — 2026-10-10

### Documentation

- Re-captured the settings screenshot to show the shared endpoint list and request section.

## [0.10.0] — 2026-10-09

### Changed

- **The model connection now comes from obsidian-kit 0.51.2** (`createLlmConnection`) and code-kit 0.15.0 instead of a local resolver and client. The settings tab shows the kit's endpoint list and a new collapsible **Request** section (sampling values and thinking level per mode, with a note on what is actually sent).
- **Longer wait for the first answer.** The request now waits up to 15 minutes for an answer (was 2 minutes), so a model that is still loading no longer runs into a timeout. An Apple Shortcut keeps its own limit plus a margin.
- **One client per endpoint**, and the backend (LM Studio, Ollama, …) is detected once per endpoint and remembered for 30 seconds.
- **Secrets are redacted before sending, and restored in the answer.** Keys of well-known providers, `Bearer` tokens (16 characters or more) and private-key blocks in the text sample go to the model as placeholders (`[redacted-token-1]`); if the model repeats one in its rule, the rule you see and apply carries the original. The server never sees the secret.
- **The llm-lab log shows the text that was sent**, with the placeholders, not the originals. A secret in your text never reaches the lab log.
- **API keys move to Obsidian's keychain.** An existing key in `data.json` is moved on the first run; afterwards `data.json` holds only a reference. Needs Obsidian 1.11.4 or newer (`minAppVersion` was 1.8.7).
- **The endpoint's model choice only counts with the LLM Endpoint Manager.** Without it, an old manager choice can no longer override the model of the local list.

### Removed

- The setting **Request timeout (ms)**: the limits come from the connection now (see above).
- The setting **Ask reasoning models to skip thinking**: use the thinking level of the **Structured** mode in the **Request** section instead, or the **Thinking** toggle in the panel (off = off, on = the last level you chose, "low" at first). An existing "off" stays off; an existing "on" becomes the level "low".
- The separate **Model** row in the settings: the model is chosen per endpoint row ("global model") or, with the manager, in the endpoint section.

### Notes

- The temperature stays `0` for every request, so the same text and instruction give the same rule. The **Request** section shows the mode's profile temperature (0.1) for information; it does not apply here.

## [0.9.1] — 2026-10-03

### Changed

- The README now embeds all three screenshots (preview, vault scope, settings).
- Internal design notes moved out of the repository; the user documentation is unchanged.

## [0.9.0] — 2026-09-30

### Added

- The GitHub release now also carries a ready-to-unpack `transmute.zip` (the plugin folder with `main.js`, `manifest.json` and `styles.css`) and a `checksums.sha256` file. For a manual install, download the zip and unpack it into `.obsidian/plugins/` instead of creating the folder and saving three files by hand.
- **Apple Intelligence (on-device) as an endpoint.** With the LLM Endpoint Manager 0.4.0 the endpoint dropdown also offers "Apple Intelligence (on-device)"; the request then runs through an Apple Shortcut instead of HTTP. Limits: the answer arrives all at once, is capped at about 4096 tokens, Shortcuts briefly comes to the front, and only one request runs at a time. The Model field stays empty. Failures of the shortcut (timeout, busy, cancelled, error) show their own message. See the how-to "Use the Apple Intelligence endpoint".

### Changed

- obsidian-kit 0.46.0 and code-kit 0.9.0 (was 0.43.0 and 0.7.0, chat client 0.44.0, help row 0.43.0). Brings the shortcut bridge and transport choice; the endpoint dropdown, model picker and other kit parts are updated with it.

## [0.8.0] — 2026-09-26

### Changed
- **Chat client from obsidian-kit 0.43.0** (`createChatClient`, non-streaming over Obsidian's `requestUrl` as before), replacing the local client. Visible effects:
  - An error body inside an HTTP `200` answer (LM Studio answers a wrong path that way) is now reported with the server's own message instead of falling through as an empty answer.
  - A timeout is now reported as "no data for N s" (the wait limit from the settings) instead of the bare word "timeout".
  - Error messages from the server are cut to one line of at most 200 characters (before: 300).
  - A model's inline `<think>` block and its reasoning fields are separated by the client, as before; a rule is still sent with temperature 0.
- **Lab recording through `logToLab`** (kit `lab-client`): a Lab with another `apiVersion` is named once per session in the console instead of looking like "no Lab".
- Kit vendoring raised to 0.43.0 (adds `chat-client`, `chat-transport`, `clock`, `lab-client`, `sse`).
- The README is shorter: the **Features** and **Usage** sections (with the settings table) moved word for word to `docs/manual/features-and-usage.md` (German: `features-and-usage.de.md`); the README keeps a short version of each and a new short **Configuration** section, all linking there.

## [0.7.0] — 2026-09-26

### Added

- Help row at the top of the settings with links to the documentation and the issue tracker.
- Documentation index (`docs/README.md`) and a troubleshooting page that lists the plugin's messages with cause and fix.

### Fixed

- Documentation named the button "Generate" and listed two scopes; it is "Preview" and there are three (note, selection, vault).

## [0.6.1] — 2026-09-26

### Fixed

- README: the snapshot location no longer uses an angle-bracket placeholder (`<config dir>`), which the Community Store scan flagged as unfilled placeholder text.

## [0.6.0] — 2026-09-25

### Added

- **Endpoints from the LLM Endpoint Manager.** If the LLM Endpoint Manager plugin is installed, Transmute now takes its endpoint (and keys, stored in the keychain) from there: Settings show an endpoint picker, a model picker and a "copy local endpoints into the manager" button instead of the local list. Behaviour change worth knowing: with the manager active it decides alone — there is no silent fallback to the local list when it offers no endpoint (a missing key gets its own message pointing at the manager), and the panel's model field then writes the manager choice, not the local model setting. The local list and model setting stay as the fallback when the manager is absent, and are unchanged in that case.

- **llm-lab integration** — every model call now carries a `feature` tag (`rule:apply`/`rule:diagnose`) so the two call shapes on the same port are distinguishable downstream, and reports itself to llm-lab when the plugin is installed (model, endpoint, messages, latency, a stable `promptTemplate`, and a `turnId` grouping a diagnosis with the version it explains). No effect when llm-lab is absent.
- **Presets** — a saved rule (pattern, flags, replacement) can be fired from the sidebar with one click, no model round-trip needed. Managed in Settings.
- **A built-in "Remove line breaks in paragraphs" preset**, seeded for new installs — joins soft-wrapped lines of a paragraph while leaving blank lines, headings, lists, blockquotes, tables and code-fence lines untouched. (Known limitation: lines strictly *inside* a fenced code block are still joined — only the fence lines themselves are protected, since a stateless pattern cannot track "inside a fence" across lines.)

### Fixed

- **Applying a rule no longer empties the form.** Pattern, flags and replacement now stay on screen after "Apply", so a second application with a small correction doesn't need a fresh request. A new explicit "Reset" button clears the round on purpose.
- **Thinking toggle now shows its state without relying on color alone** (UI-STANDARD §8, state-button contract) — `aria-pressed` was missing entirely, and a locked (always-on thinker) toggle carried only `aria-disabled` instead of the native `disabled` property. Fixed: `aria-pressed` follows the state on every render, `disabled` is now the native button property, and the icon switches `brain` ↔ `brain-cog` for on/off instead of always showing `brain`.
- `\n` and `\t` in a replacement pattern are now interpreted as a line break / tab, instead of being inserted as the literal two-character string (JavaScript's `String.replace` only understands `$`-tokens, not backslash escapes).
- A model answer cut off at the token limit is now detected via `finish_reason` instead of silently passing as complete. A usable partial answer is shown with a warning, not blocked; an answer cut off with nothing usable gets its own error naming the limit.

## [0.5.0] — 2026-08-16

### Added

- **The whole vault.** A rule can now run across every note instead of just the open one, filtered by folder, tag and a frontmatter property. The preview stays what it was — every file and every match is shown before anything is written, grouped by file and collapsed, so that 340 files are 340 lines rather than 1,204.
- **A snapshot before every vault-wide replacement**, written before the first change. If it cannot be written, nothing is. One button restores it afterwards; a file that was edited in the meantime is left alone and named rather than silently overwritten.
- **A confirmation above a configurable number of files** (50 by default), and a setting for how many snapshots to keep (5 by default).

### Fixed

- **The cancel button during a vault-wide run was decoration in exactly the case that needs it.** The UI yield sat behind an early `continue` for files that hit the match limit — a pattern like `[a-z]` hits it in every file, so the interface was never released and the click never arrived. Found by the first GUI smoke run against a real Obsidian with 12,002 notes; 403 green unit tests did not see it.
- **Progress no longer redraws the whole match list.** With 11,770 affected files that costs more than the run itself and blocks the very interface the progress is meant to inform. While a run is going, only the progress line is drawn — there is no complete result to show yet anyway.

### Changed

- Scope "whole vault" does not recompute on every keystroke — it has a button. Reading a few hundred notes is not something to do between two keys.
- A vault-wide rule no longer needs an open note. The example the model works from is taken from the open note when the filter includes it, and from the first matching notes otherwise — and which one it was is shown above the input.

## [0.4.0] — 2026-08-08

### Added

- **"Why doesn't this match?"** — when a pattern finds nothing, a button explains why and offers a correction you can accept with one click. Before asking the model, the plugin measures against the **whole** note whether the same pattern would match with one condition relaxed — ignoring case, dropping the anchors, dropping word boundaries, allowing flexible whitespace. Those findings go to the model as facts, with line numbers. If none of them match, "there is nothing of the kind in this text" is a measurement rather than a guess. The model is explicitly allowed to suggest nothing, because a tool that always invents a fix is a tool that invents.
- **An API key per endpoint row.** Hosted endpoints (OpenRouter and similar) need one; the field sits right next to the URL, masked, and never appears in plain text anywhere in the interface.
- **A "use first" button per row**, to reorder the fallback list without retyping it — the order of the list is the priority, so reordering is the only way to say which endpoint is preferred.
- **A role readout per row** — active, reachable, unreachable, or skipped — so a fallback list that silently skips a hosted endpoint over a missing key is visible instead of quiet.

### Changed

- The language of the interface is now stated to the model instead of left for it to infer. This also applies to the explanation of a generated rule.
- Endpoint lists from an older `data.json` (a plain list of URL strings) are migrated to the new config form automatically on load. No endpoint is lost in the process.

### Fixed

- A reasoning model that spends its entire token budget on thinking is now reported as such, instead of showing the generic endpoint error.
- An endpoint that answers with 401 or 403 is now reported as a missing or invalid key instead of "not an OpenAI-compatible endpoint" — which is the one case a hosted endpoint with a wrong key hits every time.

## [0.3.0] — 2026-07-27

### Added

- **The pattern is now a form, not a display.** Regex, replacement and flags are editable right in the panel; the preview recomputes after a short typing pause. `g` is shown but not offered — `compileRule` enforces it, and a switch that switches nothing would be a lie. Below the fields, the pattern still appears in `/pattern/flags` notation with the flags that actually ran.
- **A way in without the model.** "or write the pattern yourself" under the preview button opens the same preview with an empty pattern. No tab, no mode, no second state — and the way back is the same Discard button as always.
- **Copy the pattern** to the clipboard as `/pattern/flags`.
- **A static regex cheat sheet**, collapsible, right under the fields. No model, no network. It sits in the rule container, so it stays open while you type.
- **The model's reasoning**, collapsed, below the explanation — when thinking is on and the model actually thought.

### Changed

- **A rule edited by hand becomes its own history entry, "Edited by hand".** The model's version stays and remains selectable; typing further changes that one entry instead of growing the list. Refining from an edited version continues from *that* rule.
- **A risky pattern written by hand is now a warning, not a refusal.** The preview pauses, the reason is named, and "Run it anyway" releases it — for exactly that pattern. Change one character and the warning returns: a release for `(a+)+b` says nothing about `(a+)+bc`.
- **Rules with too many matches are stopped rather than shown** (limit: 500). A pattern like `a*` matches the empty string at every position; showing a truncated list and applying it anyway would break the one promise this plugin makes — that what happens is what you saw.

### Fixed

- **A released risky pattern can no longer freeze Obsidian.** "Run it anyway" now first runs the pattern against a 20-character sample and measures it. Backtracking blowup grows exponentially with input length, so a pattern that is already slow on 20 characters would effectively never finish on a long line — and Obsidian cannot cancel a running pattern (no web workers). The message names the measurement and the longest line so the reasoning is checkable. This is a brake, not a guarantee.
- **The `/pattern/flags` line no longer goes stale while you type.** It sat in the rule container, which is deliberately not redrawn during editing, so it kept showing the previous round's pattern — the exact class of bug this plugin exists to prevent.
- **The model's explanation is dropped once you edit the rule by hand.** It described the model's pattern, not the one that now runs. The model's own version keeps its explanation in the history.
- The cheat sheet is easier to find: icon and accent colour instead of a bare disclosure triangle.
- `npm run lint` now fails on warnings (`--max-warnings 0`). ESLint exits 0 on warnings while the community store scanner reports them, so a finding could sit in a green gate.

## [0.2.0] — 2026-07-26

### Added

- **A history of refinements, with a way back.** Refining is trial and error, and the third attempt can be worse than the first — until now the first was gone. Every round is kept; from the second one on the panel lists them with their instruction and match count under a "History" label, and one click goes back to any of them. Refining from an earlier version builds on *that* version, and the later ones stay. Data model adopted from `image-to-markdown`.
- **Model picker and thinking toggle in the panel.** Both also live in the settings, but noticing mid-try that another model fits better should not cost two dialogs. A model the endpoint no longer offers is reported rather than silently swapped, and a model that always thinks (gpt-oss, harmony) shows a locked toggle instead of pretending.
- **A "discard" button** to start a transmutation over.
- **A rule now sticks to the note it was created on.** Preview pins that note; refining and applying go to it regardless of which tab has focus, and the panel names the note it is working on. Previously every step looked at whatever note was active, so switching tabs mid-round produced a warning about a question that was already settled.
- **Applying is refused if the note changed since the preview.** Matches carry offsets into the text as it was read; after an edit those same offsets point at different text, and applying would silently replace the wrong spans. This was reachable before — the pinning work exposed it. The note is now checked against the previewed snapshot first.
- Optional **"replace with"** field for the target pattern, enabled by a setting and off by default. Many instructions have no target pattern at all ("strip trailing whitespace", "make headings one level deeper"), so a mandatory second field would be in the way — but if you think in classic find/replace terms, you can switch it on. When filled it goes into the prompt as its own line; blank or whitespace-only is omitted rather than sent as an empty target.

- The waiting state now **spins and says what is happening** — that the model is writing the pattern, and that nothing in the note changes before Apply. A static line gave no way to tell "still working" from "crashed". The spin is dropped under `prefers-reduced-motion`. There is only that one sentence: a second line next to the spinner ("Asking the model…") said what the spinner already says.
- The **replacement pattern** is now shown next to the search pattern. Previously the panel showed only what was matched, never what it would be turned into — which is half the rule, and the half you need to judge whether it is right.

### Fixed

- **Two matches in one line looked like one match shown twice.** Each match row printed the whole line, before and after — so two dates in a sentence produced four nearly identical lines. The context around a match is now clipped to 30 characters per side, which also keeps long lines from overflowing the panel.
- **The displayed pattern was not the pattern that ran.** `g` is always forced (a rule without it would replace only the first match), but the panel showed the model's raw flags — so `/#alt/i` was displayed while `/#alt/gi` was executed. Anyone copying the pattern out or learning from it got a different rule than the one they saw. The flags are now normalised exactly as `RegExp` reports them.
- **"No matches" blamed the instruction.** The old wording ("try refining the instruction") claimed a cause it cannot know: the far more common reason is that the text no longer contains what is being searched for — for instance because the rule was already applied. The message now states the fact and names both possibilities.
- **Selecting text and running a rule reported "nothing selected".** In reading view there is no editor selection at all — a highlight there is a plain browser selection the editor never sees. Reading view is now its own, specific message ("switch the note to editing view") instead of a misleading one. The same cause made whole-note runs find nothing in reading view.
- **Undo took two presses.** Applying replaced the entire document with the new text. It now writes one editor transaction containing one change per selected match: a single undo step, untouched text left untouched, cursor and scroll position preserved.
- **Every action failed with "open a note first" while a note was open.** The panel looked up the note with `getActiveViewOfType`, but clicking into the sidebar makes the panel itself the active view — so there was no "active" note to find. It now asks the main area (`getMostRecentLeaf(rootSplit)`), which ignores the sidebars. Covered by a regression test.

### Changed

- The primary button is now **Preview** instead of **Generate** — it produces a preview; the separate Apply button is what actually changes the note.
- Panel layout: dropped the redundant heading (the tab already carries the title), added padding, equal-width scope buttons, and the pattern is set off on its own surface.

## [0.1.1] — 2026-07-25

### Fixed

- Release pipeline: `npm run gate` now also builds `main.js`. The vendored release workflow attests and uploads the bundle but never builds it itself — it relies on the gate having produced it. Without that step the first release cut a tag whose GitHub release was never created.

## [0.1.0] — 2026-07-25

### Added

- Natural-language search & replace: describe an instruction, a local OpenAI-compatible LLM turns it into a regular expression, a replacement pattern, and a plain-language explanation.
- Preview before applying — every match shown before/after with an individual checkbox, plus "Select all" / "Select none"; nothing is written to the note until "Apply" is clicked.
- Undo via Obsidian's own undo stack — applying writes through `editor.replaceRange`, so Cmd+Z reverts a replacement in one step, without a separate snapshot system.
- Iterative refinement — a follow-up instruction (e.g. "but not inside code blocks") is sent back to the model together with the conversation history and the actual matches found so far.
- Scope control — run on the whole note or on the current selection, with a configurable default.
- Model-agnostic model selection — the model list is read live from the endpoint's `GET /v1/models`; no model name is hard-coded, and leaving the setting empty lets the server choose.
- Ordered endpoint fallback list with one-click presets for LM Studio and Ollama, per-row reachability status, and input warnings (missing scheme, malformed URL, missing port, placeholder IP).
- Reasoning-model support — `<think>` blocks are stripped before JSON parsing, and reasoning suppression parameters are sent to the endpoint when enabled (default: on).
- Static ReDoS guard — generated patterns are screened for nested quantifiers, quantified alternation over identical branches, and unbounded backreferences before they ever run.
- Time-budgeted execution — a line-by-line scan is stopped once it exceeds the configured time budget, showing the matches found so far.
- Tolerant JSON parsing of the model's answer (code-fence stripping, first-balanced-object extraction) with a single automatic retry on a parse or validation error.
- Bilingual interface (English canonical, German translation) following Obsidian's display language.
