---
plugin: transmute
bereich: how-to
summary: "Each entry starts with the message you see, exactly as the plugin shows it (English interface)."
---

# Troubleshooting

Each entry starts with the message you see, exactly as the plugin shows it (English interface). If your interface is German, the same entry applies — the German wording is in `src/core/i18n/strings.ts` under the same key.

## The endpoint did not answer: …

**Cause:** The request to your server failed, timed out, or came back with an error status. The text after the colon says which.

**Fix:**
1. Make sure the server is running and a chat-capable model is loaded.
2. In **Settings → Community plugins → Transmute**, press **Test connection**. The row shows one of *Connected*, *Connection refused*, *Unknown host*, *Timed out*, *Answers, but is not an OpenAI-compatible endpoint* or *Access denied — API key missing or invalid*.
3. *Connection refused* / *Unknown host*: the address is wrong or the server is not running. Enter the base URL without a trailing `/v1`.
4. *Timed out*: check that the server is reachable from this machine. While a model is loading, the first answer can take up to 15 minutes before the request gives up.
5. *Access denied — key missing or invalid*: add the API key on that endpoint's row.
6. *Key belongs to another server*: the address of the entry changed to another server since the key was entered on this device, for example through sync. Check the address, then click **Use it here too** or enter the key again. *Key missing on this device*: enter the key once on this device.

## The model did not answer with JSON.

**Cause:** Even after one automatic retry, the answer contained no JSON object. Small models often ignore the format.

**Fix:** Press **Preview** again, or pick a larger model. See [Recover from "the model did not answer with JSON"](manual/how-to.md#recover-from-the-model-did-not-answer-with-json).

## The model only thought and gave no answer. Turn thinking off in the settings, or pick another model.

**Cause:** A reasoning model spent its whole token budget on thinking and returned nothing.

**Fix:** Set the thinking level of the **Structured** mode to *off* under **Request** in the settings (or pick *off* in the thinking-level dropdown of the model row in the panel). A model that cannot switch thinking off (gpt-oss; its dropdown then has no *off* and starts at *minimal*) needs a different model.

## The model's answer was cut off at its token limit before anything usable came back. …

**Cause:** The server stopped the answer at its token limit.

**Fix:** Raise the token limit in the server, or ask for something shorter.

## The pattern found nothing in this text. …

**Cause:** The pattern is valid but matches nothing.

**Fix:** Press **Why doesn't this match?**. Transmute re-runs the pattern with one condition relaxed at a time and tells you which one made the difference, with line numbers. Or refine the instruction.

## The generated pattern is not valid: …

**Cause:** The model wrote a pattern JavaScript cannot compile, for example unbalanced parentheses. One automatic retry has already happened.

**Fix:** Press **Preview** again, or edit the pattern in the panel yourself.

## The pattern nests quantifiers, which can hang the editor. (also: "…repeats overlapping alternatives…", "…repeats a backreference without a bound.", "…starts like another…", "…the same item twice in a row…")

**Cause:** The safety screen rejected a pattern that can run for a very long time. It is never executed.

**Fix:** Refine the instruction ("without nested repetition"). For a pattern you wrote yourself, **Run it anyway** releases exactly that pattern, which is then checked in the background worker. See [Recover from an "unsafe pattern" error](manual/how-to.md#recover-from-an-unsafe-pattern-error).

## Stopped before running. On just … characters this pattern already took … ms …

**Cause:** The timing test in the background worker showed that the pattern grows too slow on long lines. Obsidian cannot cancel a running pattern, so Transmute refuses to start it.

**Fix:** Shorten the line or un-nest the quantifiers. For a pattern you typed, **Run it anyway** skips the test on artificial long lines; the pattern then has to finish on your text in the background worker, within the time budget.

## More than … matches. The pattern is too broad — narrow it down.

**Cause:** The pattern hit the match limit (500 per run).

**Fix:** Make the pattern more specific, or narrow the scope.

## Stopped after the time budget at line …. Showing what was found so far.

**Cause:** The run exceeded **Time budget for running the pattern (ms)**.

**Fix:** Raise the budget in the settings, or narrow the scope. See [Raise the time budget for a large note](manual/how-to.md#raise-the-time-budget-for-a-large-note).

## Open a note first. / Nothing selected.

**Cause:** Scope is **Whole note** without an open note, or **Selection** with nothing selected.

**Fix:** Open a note, or select the text first.

## Switch the note to editing view first — reading view has no editable text.

**Cause:** The note is in reading view.

**Fix:** Switch the note to editing view (Live Preview or Source mode).

## The note changed since the preview.

**Cause:** You edited the note after the preview, so a match moved or changed. Nothing was written.

**Fix:** The list now shows the current matches (if you had unticked any, all start unticked). Check them and click **Apply** again. If the message asks you to run the preview again, click **Preview**.

## The note "…" is no longer open. Reopen it, or start a new preview.

**Cause:** A rule is pinned to the note it was generated for, and that note was closed.

**Fix:** Reopen the note, or start a new preview.

## The snapshot could not be written, so nothing was changed: …

**Cause:** A vault-wide replacement writes a snapshot first and stops if that fails (for example a full disk).

**Fix:** Fix the cause named after the colon, then apply again.

## Stopped after … of … files: …. Use undo to restore.

**Cause:** A write failed part-way through a vault-wide replacement.

**Fix:** Press **Undo**, tick the files to restore and confirm. Files you edited after the replacement are not ticked and say why.

## The LLM Endpoint Manager has no key stored for this endpoint. / …offers no usable endpoint.

**Cause:** With the LLM Endpoint Manager plugin installed, Transmute takes endpoints and keys from it.

**Fix:** Add the key, or check the endpoint, in the manager's settings.

## The Apple Intelligence shortcut fails

The endpoint **Apple Intelligence (on-device)** answers through an Apple Shortcut. See [Use the Apple Intelligence endpoint](manual/how-to.md#use-the-apple-intelligence-endpoint) for how it works.

> The Apple Intelligence shortcut did not answer in time. Check that the shortcut exists and is named exactly as set in the LLM Endpoint Manager.

**Cause:** the shortcut did not report back within its timeout. A shortcut that was deleted or renamed never answers.

**Fix:** check the name of the shortcut in the LLM Endpoint Manager against the Shortcuts app, run it once by hand, and raise its timeout there if the model is slow.

> Another Apple Intelligence request is still running. Wait for it, then try again.

**Cause:** only one request runs at a time.

**Fix:** wait for the running request to end.

> The Apple Intelligence shortcut failed: {message}

**Cause:** the shortcut reported an error, the message is the one it gave.

**Fix:** open the shortcut in the Shortcuts app and run it with some text.

> The Apple Intelligence shortcut was cancelled.

**Cause:** the shortcut was cancelled on the device.

**Fix:** generate again and let it finish.

## The model list stays empty, or the model is marked "saved"

**Cause:** The dropdown reads `GET /v1/models` from the active endpoint. A model entry marked *saved* means the endpoint no longer lists the saved model (it is not loaded any more); the row keeps it selected instead of swapping it silently.

**Fix:** Load the model on the server, use the reload button in the panel's model row, or pick another model.

## Getting help

Still stuck? [Open an issue](https://github.com/johannes-kaindl/obsidian-transmute/issues) with your Obsidian version, the plugin version (Settings → Community plugins) and what you expected to happen.
