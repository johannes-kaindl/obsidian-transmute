// vendored from obsidian-kit@0.178.0, src/apps/transmute/core/rule-origin.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Wer die Ersetzung einer Regel geschrieben hat: das Modell oder die Person. Danach entscheidet sich, ob sie in der Notiz Text bleibt oder genau so hineinkommt, wie sie dasteht.
import type { Version } from "./types";

/** Ein Ersetzungstext und wer ihn in dieser Runde oder ihren Vorgängern zuerst geschrieben hat. */
export interface Written { readonly text: string; readonly own: boolean }

/** `text` dazu, wenn ihn noch niemand geschrieben hatte. Der erste zählt: Tippt jemand ein Zeichen und löscht es wieder, ist es weiter der Text des Modells; gibt das Modell Getipptes zurück, bleibt es getippt. */
export const wrote = (known: readonly Written[], text: string, own: boolean): readonly Written[] => (known.some((w) => w.text === text) ? known : [...known, { text, own }]);

/** Was bis zu dieser Runde geschrieben wurde. Ohne Eintrag sagt es ihre Herkunft. */
export const writtenIn = (version: Version | null): readonly Written[] => (version === null ? [] : version.written ?? [{ text: version.rule.replacement, own: version.source === "manual" }]);

/** Hat das Modell die Ersetzung dieser Runde geschrieben? Wer nur das Muster oder die Flags ändert, hat sie nicht getippt. */
export const fromModel = (version: Version): boolean => writtenIn(version).find((w) => w.text === version.rule.replacement)?.own !== true;
