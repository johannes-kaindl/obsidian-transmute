/**
 * GUI-Smoke-Treiber — faehrt die Pruefpunkte aus `docs/SMOKE.md` gegen ein **laufendes**
 * Obsidian statt von Hand.
 *
 * Warum getrackt (CORE-TEST-02 b): 0.5.0 schreibt erstmals in Dateien, die in keinem
 * Editor offen sind. Genau dort hilft weder ein Unit-Test (der Vault ist gemockt) noch
 * Obsidians Undo-Stack. Die drei Releases davor haben ihre echten Fehler samt und sonders
 * im GUI-Durchlauf gefunden und keinen einzigen im Gate.
 *
 * Der Treiber kommt **ohne echtes LLM aus**: die Regel wird ueber den Handpfad gesetzt
 * („oder Regex selbst schreiben"). Ein Smoke, der an einem Modell haengt, misst das
 * Modell mit. Einzige Ausnahme: der llm-lab-Pruefpunkt (Abschnitt „llm-lab") — dort geht es
 * genau um die Meldestrecke zum Modell-Aufruf, deshalb ein eigener Stub-Server statt eines
 * echten Modells (Muster koda-agent Punkt 41).
 *
 * ## Voraussetzung
 *
 * Zweitinstanz mit eigenem Profil und eigenem Port, nie die regulaere Instanz (kein `quit`, kein Neustart fremder Fenster). `--port` ist Pflicht. Der Treiber startet keine
 * Instanz und kennt kein `--launch`: er haengt sich an die laufende auf `--port`. Start, Profil, `.asar`, fremdes `HOME` und Beenden der eigenen PID macht
 * `tools/obsidian-cdp/messlauf.sh` (README dort § Messlauf in einem Aufruf). Dieser Treiber hat kein `--setup`, der Staging-Vault wird vorher mit `npm run deploy`
 * gefuellt, darum `OHNE_SETUP=1`. Aus dem Plugin-Ordner:
 *
 * ```bash
 * npm run build && OBSIDIAN_PLUGIN_DIR="$STAGING_VAULTS_DIR/obsidian-transmute/.obsidian/plugins/transmute" npm run deploy
 * export REPO=obsidian-transmute PORT=<port> OHNE_SETUP=1 \
 *   && python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label obsidian-transmute --intent "GUI-Smoke" --exclusive focus --port <port> --ttl 900 \
 *   && ../../tools/obsidian-cdp/messlauf.sh
 * ```
 *
 * Vertrauensdialog, Restricted Mode und Aktivierung erledigt `bereiteInstanzVor` im Treiber.
 * Je Messlauf ein frischer Prozess; der erste Lauf nach einer Profilanlage ist ein Aufwaermlauf.
 * Flags: `--vault <name>` (Default `obsidian-transmute`), `--keep`, `--halten <ms>` (Haltedauer zwischen Press und Release),
 * `--klick-gegenprobe` (es wird NICHT geklickt; jeder klickabhaengige Punkt muss rot oder „nichts gemessen“ werden, nie gruen).
 * Klicks laufen ueber EINEN Weg (`klicke`, echter Mausklick); Ctrl-C raeumt ueber das Abbruch-Modul der Bruecke auf.
 *
 * Exit 0 gruen/uebersprungen, 1 bei Rot oder „nichts gemessen", 2 bei Abbruch.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { attachTo, beimAbbruch, bereiteInstanzVor, Cdp, clearNotices, entferneFakeManager, installFakeManager, closeExtraLeaves, istAbgebrochen, klicke, notices, oeffneBereich, oeffnePluginEinstellungen, pollUntil, releaseAlwaysOnTop, requireVisible, schliesseEinstellungen, setPluginSetting }
  from "../../../tools/obsidian-cdp/cdp.js";
import { fakeManagerAendereMit as fakeManagerAendere, type FakeEndpunkt } from "../../../tools/obsidian-cdp/fake-manager.js";
import { boxOf, capture } from "../../../tools/obsidian-cdp/shot.js";
import { startLlmStub } from "../../../tools/obsidian-cdp/llm-stub.js";
import { createBilanz, parseArgs, runDriver, Vorbedingung } from "../../../tools/obsidian-cdp/bilanz.js";
import { gegenprobeErreichbarkeit, gegenprobeFokus, messeErreichbarkeit, messeFokusErhalt, mitHoehe, zeichnePflicht } from "../../../tools/obsidian-cdp/pflichtpunkte.js";
import { requireEigenerBuild } from "../../../tools/obsidian-cdp/vault.js";
import { lehneLaunchAb } from "../../../tools/obsidian-cdp/zweitinstanz.js";
import { LAB_API_VERSION } from "../src/vendor/kit-obsidian/lab-client";

const PLUGIN_ID = "transmute";
const VIEW_TYPE = "transmute-panel";

/** Ordner, den der Treiber anlegt und wieder entfernt. Eigene Buehne statt fremder
 *  Notizen: sonst haengt jeder Pruefpunkt am Zufall des Vaults. */
const SMOKE_DIR = "_transmute-smoke";
/** So viele Notizen legt der Treiber an. Ueber der Bestaetigungsschwelle, die er
 *  weiter unten auf 3 setzt — der Dialog soll ja erscheinen. */
const SMOKE_NOTES = 8;
const ALT = "alte Schreibweise";
const NEU = "neue Schreibweise";
/** Ab so vielen Kandidaten ist der Abbruch-Pruefpunkt ueberhaupt messbar. Darunter ist
 *  der Lauf durch, bevor der Klick ankommt — dann wird uebersprungen statt geraten. */
const ABORT_MIN_KANDIDATEN = 100;
/** Der lange Lauf fuer „Renderer atmet“ und „Abbrechen“: der Treiber erzeugt ihn selbst, statt auf einen grossen Vault zu hoffen.
 *  Gemessen 2026-11-11 (Baseline w32): 411 Notizen sind mit `[a-z]` in unter 10 ms durch, der Lauf ist vor der ersten Abfrage vorbei
 *  („nichts gemessen“ und „uebersprungen“ im Staging-Vault). Der Ordner liegt nur waehrend des Abschnitts im Vault. */
const LANG_DIR = "_transmute-smoke-lang";
const LANG_NOTIZEN = 6000;
const STUB_CLOSE_FRIST_MS = 5_000;

const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.value("port") ?? "");
const VAULT = args.value("vault") ?? "obsidian-transmute";
const KEEP = args.has("keep");
/** `--nur <Abschnitt>`: nur dieser Abschnitt laeuft, alle anderen Punkte zaehlen als uebersprungen (Gegenprobe an einem alten Build). */
const NUR = args.value("nur");

// --- Pruefpunkte -------------------------------------------------------------

/** Soll-Liste je Abschnitt — der Nenner der Bilanz (CORE-TEST-19). Ein Punkt, der nie
 *  aufgezeichnet wird (Abschnitt abgebrochen, Vorbedingung fehlt), zaehlt als „nichts gemessen"
 *  und setzt Exit 1; er erscheint nie als gruen. Zweig-Alternativen eines Punkts tragen
 *  denselben Namen. */
const ABSCHNITTE: Record<string, readonly string[]> = {
  Umfang: [
    "Bereich Vault zeigt den Umfangs-Block",
    "Kandidatenzahl nennt Treffer und Gesamtzahl",
    "Ordner-Filter grenzt ein",
    "Leerer Umfang meldet sich als solcher",
    "Vorschau-Knopf ist bei leerem Umfang gesperrt",
  ],
  Vorschau: [
    "Vorschau listet betroffene Dateien",
    "Dateien starten eingeklappt",
    "Zusammenfassung nennt Dateien und Treffer",
    "Aufklappen zeigt die Treffer der Datei",
    "Teilweise gewaehlte Datei zeigt den Teil-Zustand",
  ],
  Anwenden: [
    "Bestaetigungsdialog erscheint ueber der Schwelle",
    "Anwendung meldet ihr Ergebnis",
    "Die Ersetzung steht wirklich in der Datei",
    "Snapshot liegt auf der Platte",
    "Rueckgaengig-Knopf steht bereit",
  ],
  Rueckgaengig: [
    "Unveraenderte Datei wird wiederhergestellt",
    "Seither bearbeitete Datei bleibt unangetastet",
    "Uebersprungene Datei wird benannt",
  ],
  Unvollstaendig: ["Unvollstaendig gemessene Datei ist gesperrt"],
  "Datei-Anwenden": [
    "Erstes Anwenden ersetzt beide Treffer in der Notiz",
    "Regex bleibt nach Anwenden stehen, statt zu leeren",
    "Zweites Anwenden mit Aenderung dazwischen greift ohne neues Pinnen",
    "Zuruecksetzen fragt nach, Abbrechen laesst die Runde stehen",
    "Zuruecksetzen leert die Runde bewusst",
  ],
  Pruefen: [
    "PR1 Pruefdialog: zwei Karten, alles angenommen schreibt beide, ein Cmd+Z stellt den Vorzustand her",
    "PR2 Eine Karte abgelehnt: nur die andere wird geschrieben, ein Cmd+Z stellt her",
    "PR3 Abbrechen und Escape schreiben nichts",
    "PR4 Notiz waehrend der Pruefung geaendert: nichts geschrieben, der Dialog sagt es",
    "PR5 Nachschaerfen aus dem Pruefdialog fragt das Modell mit der Rueckmeldung, die Notiz bleibt",
  ],
  Staende: [
    "ST1 Vor dem Anwenden liegt ein Stand unter snapshots/by-file",
    "ST2 Knopf Staende neben Arbeitet an oeffnet die Staende der Notiz",
    "ST3 Befehl Staende dieser Datei bei fokussierter Seitenleiste findet die Notiz",
    "ST4 Zurueckholen eines Stands stellt den Text her",
  ],
  Laeufe: [
    "LF1 Befehl restore-run listet nach dem Neuladen den Vault-Lauf und holt ihn ueber den Dialog zurueck",
    "LF2 Altlauf von vor 0.21 mit Nicht-UTF-8-Datei: Textdatei wird zurueckgeholt, die Binaerdatei steht ohne Haken und bleibt Byte fuer Byte",
    "LF3 Link Gesicherte Laeufe im Vault-Bereich oeffnet die Liste, das Zurueckholen des letzten Laufs nimmt Ergebnis und Rueckgaengig aus dem Panel",
    "LF4 Notiz mit BOM (Byte-Reihenfolge-Marke): der Vault-Lauf ersetzt in ihr wie in jeder anderen, die Marke bleibt genau einmal am Anfang",
    "LF5 Rueckgaengig stellt die Notiz mit BOM Byte fuer Byte wieder her",
  ],
  OffenesFenster: [
    "NA1 Zwischen Filtern und Anwenden: die herausgefallene Notiz bleibt Byte fuer Byte gleich, die neue und die verschobene werden ersetzt, die Zahl der Kandidaten stimmt",
    "NA2 Zwischen Vorschau und zweitem Anwenden: abgewaehlter Eintrag bleibt nach dem Loeschen des ersten abgewaehlt und unveraendert, der angehakte dritte wird ersetzt",
    "NA3 Notiz umbenannt und zugleich geaendert, eine zweite mit ihrem Ordner umbenannt: Obsidian behaelt je Notiz das TFile, Abgewaehltes bleibt abgewaehlt und unveraendert, Angehaktes wird ersetzt",
    "NA4 Abgewaehlte Zeile aus einer Notiz ausgeschnitten und in eine andere eingefuegt: am neuen Ort bleibt sie abgewaehlt und unveraendert, Angehaktes wird ersetzt",
    "NA5 Pruefen „In der Notiz“, eine Notiz mit einer offenen Aenderung: Der Treffer darin beginnt ohne Haken, die Meldung nennt ihn, Anwenden laesst die Aenderung stehen",
    "NA6 In der offenen Notiz abgewaehlt, dann ganzer Vault: dort abgewaehlt und unveraendert; im Vault abgewaehlt, dann wieder die Notiz: dort abgewaehlt",
    "NA7 Treffer in einer offenen Aenderung in der Notiz angehakt, in der Auswahl abgewaehlt, dann ganzer Vault: dort abgewaehlt und unveraendert",
  ],
  Hub: [
    "T1 Hub-Leiste: drei Tabs, Icons gerendert, Arbeitsbereich aktiv",
    "T2 Bibliothek listet die gespeicherte Regel mit Ausfuehren-Knopf",
    "T3 Ausfuehren wechselt in den Arbeitsbereich und setzt die Regel",
    "W1 Blob-Worker startet im Renderer (ohne ihn lehnt die Absicherung ungeprüfte Muster ab)",
  ],
  Wachstum: [
    "WP1 Muster mit zu starkem Wachstum aus der Bibliothek: abgelehnt mit Grund, Hauptfaden steht unter 100 ms, keine Datei geaendert",
    "WP2 Gegenprobe: aehnliches harmloses Muster laeuft und liefert den erwarteten Text",
    "WP3 Ohne Worker: Muster aus der Bibliothek abgelehnt mit „liess sich nicht pruefen“, nichts laeuft, keine Datei geaendert",
    "WP4 Getipptes Muster mit zu starkem Wachstum auf 3000 Zeichen: abgelehnt mit Grund, Hauptfaden steht unter 100 ms, keine Datei geaendert",
    "WP5 Getipptes harmloses Muster zeigt Treffer, beim Tippen steht der Hauptfaden nie 100 ms",
    "WP6 Getipptes harmloses Muster hinter einer Zeile von 5000 Zeichen: beide Treffer, nichts abgeschnitten",
    "WP7 „Warum trifft das nicht?“ misst im Worker: Gross-/Kleinschreibung mit richtiger Zeile im Fenster und in der Anfrage an das Modell",
  ],
  Abbruch: ["Renderer atmet waehrend des Laufs", "Abbrechen beendet den Lauf"],
  Setter: [
    "Bereich „Vault\" ueberlebt den Einstellungs-Setter",
    "Bereich „Vault\" ueberlebt das Neuladen des Plugins",
    "Frisch geoeffnetes Panel kennt die Kandidaten sofort",
  ],
  "llm-lab": ["llm-lab-Meldestrecke (Konsumenten-Seite): feature/turnId/promptTemplate/Nachrichten korrekt gemeldet"],
  Verbindung: [
    "V1 Schwaerzung: der Transport sieht den Platzhalter, die Regel kommt im Original an",
    "V2 Schluessel wandert in den Schluesselbund und erreicht den Server trotzdem",
    "V3 Anfrage: mit Strom, Temperatur 0, ohne Denken",
    "V4 Schwaerzung mit PEM: das JSON bleibt gueltig, das mehrzeilige Original ist da",
  ],
  Schluesselbindung: ["Z1 Adresse eines Endpunkts mit Schluessel auf einen anderen Server: die Zeile nennt es und bietet „Use it here too“, die Anfrage an die neue Adresse traegt den Schluessel nicht"],
  Gemma: ["K1 Gemma-Stub: Denken ohne Oeffner vor <channel|> im Antworttext, die Regel ist die Antwort, nicht ein Entwurf aus dem Denken"],
  Linkschutz: ["LK1 Denktext des Modells steht als reiner Text im Gedankenblock: Links und Bilder darin werden nie zu Elementen",
    "LK2 Unbrauchbare Antwort voller HTML steht als Rohtext im Antwortbereich: kein Element, kein Handler"],
  Fenster: [
    "AF1 Anwenden in einer langen Notiz: Cursor und Rollstand bleiben, ein Cmd+Z stellt den Vorzustand her",
    "AF2 Anwenden auf die Auswahl: nur die Auswahl wird ersetzt, ein Cmd+Z stellt den Vorzustand her",
    "AF3 Antwort laeuft mit und laesst sich abbrechen: Text waechst, Stop beendet den Lauf, keine Runde, Notiz unveraendert",
    "AF4 Server ohne CORS: der Lauf faellt auf requestUrl zurueck und liefert die Regel",
    "AF5 Panel waehrend des Laufs schliessen: der Lauf laeuft weiter, die Statusleiste nennt ihn, ihr Klick oeffnet das Panel mit dem Ergebnis",
    "AF6 Statusleisten-Eintrag abgeschaltet: waehrend eines Laufs ohne Panel steht nichts in der Statusleiste",
    "AF7 Befehl Denken umschalten schaltet die Stufe der Modellzeile und wieder zurueck",
    "AF8 Auswahl auf einer von drei gleich lautenden Zeilen, darueber faellt eine weg: ersetzt wird die markierte oder gar keine, nie die an ihren Platz gerueckte",
  ],
  Pflicht: [
    "P1 Tippen ins Regex-Feld behaelt den Fokus (das Panel zeichnet bei jedem Tastendruck neu)",
    "P1b Gegenprobe: ein Neuzeichnen mit Fokusverlust macht P1 rot",
    "P2 Jedes Bedienelement ist erreichbar, auch wenn der Denktext lang wird",
    "P2b ... im kurzen Panel (420 px)",
    "P2c Gegenprobe: ohne Rollbalken wird ein Bedienelement unerreichbar",
  ],
  ReviewZeile: ["CR1 Einstellung Review changes: die geklickte Wahl steht nach Schliessen und erneutem Oeffnen"],
  Manager: [
    "M1 Einstellungen zeigen den Manager statt der lokalen Liste",
    "M2 Lauf nutzt den Manager-Endpunkt und dessen Standardmodell",
    "M2b Die Modellwahl des Nutzers schlaegt den Standard des Endpunkts",
    "M3 Manager aus: lokale Liste in den Einstellungen und im Lauf",
    "M4 Abgeschalteter Wunsch-Endpunkt: die Meldung nennt den Manager-Grund",
  ],
  "Apple Intelligence": [
    "S1 Fake-Manager liefert den Apple-Endpunkt nur bei Opt-in",
    "S2 Dropdown zeigt „Apple Intelligence (on-device)“",
    "S3 Wahl → Quelle traegt transport shortcuts",
    "S4 Lauf oeffnet die shortcuts://-URL mit dem gefalteten Prompt",
    "S5 Zeitueberschreitung des Kurzbefehls zeigt die Kurzbefehl-Meldung",
  ],
  Claude: [
    "CL1 Fake-Manager mit Anbieter anthropic: der Endpunkt kommt nur mit Opt-in, das Plugin waehlt ihn",
    "CL2 Lauf gegen den Claude-Stub: Messages-API mit Schluessel, kein temperature im Body, override-dropped in Letzte Anfrage, die Regel kommt zurueck",
    "CL3 Fehler der API (529 overloaded): der Lauf endet im Fehlerzustand mit der Meldung der API",
  ],
  DiagnoseModell: [
    "DM1 Modell fuer Diagnosen, nichts gewaehlt: die Zeile zeigt „Wie die Regel“, die Diagnose geht mit dem Modell der Regel hinaus",
    "DM2 In den Einstellungen gewaehlt: die Diagnose nutzt das gewaehlte Modell, eine neue Regel weiter das der Verbindung",
    "DM3 Endpunkt gewechselt: die Diagnose geht an den neuen mit dem Modell der Regel, die Wahl bleibt gespeichert und gilt am alten wieder",
  ],
  Hilfe: ["H1 Hilfe-Zeile ist die erste Zeile der Einstellungen"],
  Denken: [
    "D1 Denk-Dropdown der Modellzeile (Kit-Baustein) schaltet die Stufe des Modus structured und zeigt den Zustand",
    "D2 Modell ohne „aus“ (gpt-oss): das Dropdown bietet statt „aus“ die niedrigste Stufe „minimal“ an, bleibt bedienbar, eine Wahl schreibt",
  ],
  Modellzeile: [
    "MZ1 Modellzeile im Panel (Fake-Manager, zwei Modelle): Liste, Standard-Modell im Namen von Automatisch, ein Wechsel schreibt choice.model, Automatisch leert sie",
    "MZ2 Ein Voll-Draw (draw() der View, wie beim Phasenwechsel) laesst die Zeile stehen: dasselbe Element, Fokus und Wahl bleiben (Gegenprobe: ein Feld im gezeichneten Bereich wird ersetzt)",
    "MZ3 Die Zeile ist waehrend der Erzeugung gesperrt und danach wieder bedienbar",
    "MZ4 Die Stufenwahl in der Zeile folgt der Quelle: Claude via Manager (Familie am Endpunkt, Modellname ohne Familie) bietet Stufen ohne „off“ an; derselbe Name ohne Familie und ein lokales Modell ohne bekannte Familie und ohne LM-Studio-Pfad haben keine Stufenwahl",
  ],
  Gruppen: [
    "GR1 Modellzeile mit Gruppen (obsidian-kit 0.89.0, Fake-Manager mit drei Endpunkten): ohne Manager keine Gruppe, mit Manager eine Gruppe je Endpunkt (der unerreichbare mit gesperrtem Hinweis), die Wahl unter dem zweiten Endpunkt bindet Endpunkt UND Modell",
    "GR2 Verwaiste Wahl: schaltet der Manager den gewaehlten Endpunkt ab, zeigt die Zeile „Automatisch“ mit Warnzeichen und Text, die gespeicherte Wahl bleibt in der data.json und gilt wieder, sobald der Endpunkt zurueck ist",
    "GR3 Selbst-Abo: meldet der Manager eine Aenderung (Endpunkt entfernt), zeichnet die Zeile neu, ohne dass das Panel neu geoeffnet wird (das Plugin selbst abonniert den Manager nicht)",
  ],
  Redline: [
    "RD1 Redline der Trefferzeile (obsidian-kit 0.89.0): Streichung und Einfuegung erreichen im hellen und im dunklen Thema 4,5 zu 1 gegen den Grund des Panels (nicht nur Farbe: Durchstreichen und Unterstreichen stehen da)",
  ],
  "Globales Modell": [
    "G1 Altwert wandert in die Zeile, kein globales Modell in den Einstellungen",
    "G2 Panel-Modellwahl (ueber das Dropdown der Modellzeile) schreibt in die aktive Zeile, Automatisch leert sie",
  ],
  i18n: ["Panel zeigt keinen rohen Uebersetzungs-Schluessel"],
};
const PUNKTE: readonly string[] = ["Panel laesst sich oeffnen", ...Object.values(ABSCHNITTE).flat()];

const bilanz = createBilanz({ punkte: PUNKTE });

/** gruen/rot. Ein Name ausserhalb von `PUNKTE` wirft — Tippfehlerschutz der Soll-Liste. */
function record(name: string, passed: boolean, detail: string): void {
  bilanz.record(name, passed, detail);
}

/** Nicht anwendbar in dieser Lage (Lauf schon fertig, Budget) — zaehlt als uebersprungen, Exit 0. */
function skipped(name: string, reason: string): void {
  bilanz.skipped(name, reason);
}

/** Gegenstand nicht erreicht (Vorbedingung, Zugang, fremder Zustand) — „nichts gemessen", Exit 1. */
function unmeasured(name: string, reason: string): void {
  bilanz.unmeasured(name, reason);
}

/** Setzt jeden noch nicht aufgezeichneten Punkt des Abschnitts auf „nichts gemessen". */
function offeneUnmeasured(abschnittName: string, grund: string): void {
  const da = new Set(bilanz.eintraege().map((p) => p.name));
  for (const n of ABSCHNITTE[abschnittName] ?? []) if (!da.has(n)) unmeasured(n, grund);
}

// --- DOM-Helfer --------------------------------------------------------------

/** Textinhalt des ersten Treffers, oder null wenn es das Element nicht gibt.
 *
 * Die Unterscheidung ist load-bearing: ein Vergleich gegen ein NICHT existierendes
 * Element wird sonst gruen — ausgerechnet im Defektfall. */
async function text(cdp: Cdp, selector: string): Promise<string | null> {
  return cdp.evaluate<string | null>(`
    const el = document.querySelector(${JSON.stringify(selector)});
    return el ? el.textContent.trim() : null;
  `);
}

async function count(cdp: Cdp, selector: string): Promise<number> {
  return cdp.evaluate<number>(`return document.querySelectorAll(${JSON.stringify(selector)}).length;`);
}

async function exists(cdp: Cdp, selector: string): Promise<boolean> {
  return (await count(cdp, selector)) > 0;
}

/** Eigenschaft eines Elements lesen (checked, disabled, indeterminate …). */
async function prop<T>(cdp: Cdp, selector: string, name: string): Promise<T | null> {
  return cdp.evaluate<T | null>(`
    const el = document.querySelector(${JSON.stringify(selector)});
    return el ? el[${JSON.stringify(name)}] : null;
  `);
}

/** Klick-Modus (`--halten <ms>`, `--klick-gegenprobe`), gesetzt in `main`. EIN Klick-Weg: kein Prüfpunkt klickt am Modus vorbei,
 *  sonst griffe die Gegenprobe nur bei der Hälfte (README der Brücke § Klick-Modus). */
const KLICK = args.klickModus();

/** Echter Mausklick über `klicke` (Lage, Haltedauer, Gegenprobe). `false` heißt: Ziel nicht im DOM oder unsichtbar — ein
 *  Werkzeugproblem, das der Aufrufer als „Knopf nicht gefunden“ meldet; in der Gegenprobe ist ein vorhandenes Ziel `true`,
 *  obwohl nicht geklickt wurde (die abhängigen Punkte müssen dann rot werden). */
async function klickAusdruck(cdp: Cdp, ausdruck: string): Promise<boolean> {
  const r = await klicke(cdp, ausdruck, KLICK);
  if (!r.ok) console.log(`  ${r.hinweis}`);
  await new Promise((res) => setTimeout(res, 250));
  return r.ok;
}

/** Seit dem einklappbaren Eingabeteil (Kit 0.164.9): nach einem Modell-Ergebnis mit Treffern sind Auftrag und Regel ausgeblendet. Wer ein Feld dort anfasst, klappt wie der Nutzer zuerst auf. */
async function eingabeOeffnen(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    document.querySelector('.transmute-input-toggle[aria-expanded="false"]')?.click();
    await new Promise((r) => setTimeout(r, 100));
    return true;
  `);
}

/** Die Bedienteile, die im eingeklappten Zustand ausgeblendet sind. */
const EINGABE_TEIL = /^\.transmute-(regex|replacement|flag|scope-btn|folder|manual-link|compute|save-preset|copy)/;

async function click(cdp: Cdp, selector: string, index = 0): Promise<boolean> {
  if (EINGABE_TEIL.test(selector)) await eingabeOeffnen(cdp);
  return klickAusdruck(cdp, `document.querySelectorAll(${JSON.stringify(selector)})[${index}]`);
}

/** Wert in ein Eingabefeld schreiben — mit beiden Ereignissen.
 *
 * Die Regel-Felder haengen an `input`, die Filter-Felder an `change`; wer nur eines
 * feuert, setzt den Wert sichtbar und loest nichts aus. Genau so sieht ein
 * Pruefpunkt aus, der den Prueflings-Zustand misst, ohne ihn erreicht zu haben. */
async function fill(cdp: Cdp, selector: string, value: string): Promise<boolean> {
  if (EINGABE_TEIL.test(selector)) await eingabeOeffnen(cdp);
  return cdp.evaluate<boolean>(`
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
    return true;
  `).then(async (ok) => {
    if (ok && /^\.transmute-(regex|replacement)/.test(selector)) await warteProbe(cdp);
    return ok;
  });
}

/** Ein getipptes Muster wartet auf die Probe im Worker: erst danach stehen Treffer oder Ablehnung da. */
async function warteProbe(cdp: Cdp): Promise<void> {
  await pollUntil<boolean>(cdp, `
    const s = window.__tm?.state(), v = s?.versions[s.active];
    return v && v.pending === true ? null : true;
  `, 10_000, 100);
}

/** Knopf ueber seinen sichtbaren Text finden und klicken (fuer Modal-Knoepfe ohne Klasse). */
async function clickByText(cdp: Cdp, root: string, label: string): Promise<boolean> {
  return klickAusdruck(cdp, `[...(document.querySelector(${JSON.stringify(root)})?.querySelectorAll("button") ?? [])]
    .find((b) => b.textContent.trim() === ${JSON.stringify(label)})`);
}


// --- Der lange Lauf ----------------------------------------------------------

/** Absoluter Pfad des langen-Lauf-Ordners im Vault der laufenden Instanz; `null`, solange er nicht bestimmt ist. */
let langDirAbs: string | null = null;

/** Raeumt den Ordner des langen Laufs weg (von der Platte, ohne Papierkorb) — auch den Rest eines abgebrochenen Laufs. */
function langerLaufWeg(): void {
  if (langDirAbs !== null) rmSync(langDirAbs, { recursive: true, force: true });
}

/** Zaehlt die Notizen des langen Laufs, die Obsidian kennt. */
async function langeNotizenGekannt(cdp: Cdp): Promise<number> {
  return cdp.evaluate<number>(
    `return app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(${JSON.stringify(`${LANG_DIR}/`)})).length;`,
  );
}

/** Legt `LANG_NOTIZEN` Notizen ueber die Vault-API an (der Vault kennt sie sofort; Notizen, die nur auf der Platte stehen, erreichten
 *  Obsidian unter Last erst nach Minuten: 4695 von 6000 nach 60 s, Welle 32) und liefert die Gesamtzahl der Notizen im Vault danach,
 *  oder die Zahl der Notizen, die der Vault danach kennt („nichts gemessen“ mit dieser Zahl, nie geraten). */
async function langerLaufAufbauen(cdp: Cdp): Promise<{ gesamt: number } | { gesehen: number }> {
  if (langDirAbs === null) return { gesehen: -1 };
  langerLaufWeg();
  const t0 = Date.now();
  await cdp.evaluate(`
    if (!app.vault.getAbstractFileByPath(${JSON.stringify(LANG_DIR)})) await app.vault.createFolder(${JSON.stringify(LANG_DIR)});
    return true;
  `);
  const BLOCK = 500;
  for (let von = 0; von < LANG_NOTIZEN; von += BLOCK) {
    await cdp.evaluate(`
      const jobs = [];
      for (let i = ${von}; i < Math.min(${von + BLOCK}, ${LANG_NOTIZEN}); i++) {
        const body = "---\\nstatus: aktiv\\n---\\n\\n# Lange Notiz " + i + "\\n\\nHier steht die ${ALT}, und zwar mehrfach: ${ALT}.\\nEine zweite Zeile mit etwas Fliesstext, damit das Muster trifft.\\n";
        jobs.push(app.vault.create(${JSON.stringify(`${LANG_DIR}/lang-`)} + i + ".md", body));
      }
      await Promise.all(jobs);
      return true;
    `);
  }
  const gesehen = await langeNotizenGekannt(cdp);
  console.log(`Langer Lauf: ${gesehen} von ${LANG_NOTIZEN} Notizen in ${Date.now() - t0} ms angelegt`);
  if (gesehen < LANG_NOTIZEN) return { gesehen };
  return { gesamt: await cdp.evaluate<number>(`return app.vault.getMarkdownFiles().length;`) };
}

/** Nimmt den langen Lauf wieder weg und wartet, bis der Vault ihn vergessen hat — die folgenden Abschnitte laufen im kleinen Vault. */
async function langerLaufAbbauen(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    if (await app.vault.adapter.exists(${JSON.stringify(LANG_DIR)})) await app.vault.adapter.rmdir(${JSON.stringify(LANG_DIR)}, true);
    return true;
  `).catch(() => undefined);
  langerLaufWeg();
  await pollUntil<boolean>(
    cdp,
    `return app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(${JSON.stringify(`${LANG_DIR}/`)})).length === 0 ? true : null;`,
    60_000,
    500,
  );
}

// --- Szene -------------------------------------------------------------------

/** Notizen anlegen, auf denen gemessen wird. Eigene Buehne, damit der Treiber in
 *  JEDEM Vault laeuft und nichts Fremdes anfasst. */
async function buehneAufbauen(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    const dir = ${JSON.stringify(SMOKE_DIR)};
    if (!app.vault.getAbstractFileByPath(dir)) await app.vault.createFolder(dir);
    for (let i = 0; i < ${SMOKE_NOTES}; i++) {
      const path = dir + "/notiz-" + i + ".md";
      const body = "---\\nstatus: " + (i % 2 === 0 ? "aktiv" : "ruht") + "\\ntags: [smoke]\\n---\\n\\n"
        + "Hier steht die ${ALT}, und zwar zweimal: ${ALT}.\\n";
      const vorhanden = app.vault.getAbstractFileByPath(path);
      if (vorhanden) await app.vault.modify(vorhanden, body);
      else await app.vault.create(path, body);
    }
    await new Promise((r) => setTimeout(r, 600));
    return true;
  `);
}

async function buehneAbbauen(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    const dir = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_DIR)});
    if (dir) await app.fileManager.trashFile(dir);
    return true;
  `);
}

/** Inhalt einer Smoke-Notiz lesen — der EFFEKT, an dem eine Ersetzung gemessen wird.
 *  Nicht die Trefferanzeige: die hat in 0.2.0 schon einmal etwas anderes behauptet
 *  als das, was geschrieben wurde. */
async function notizText(cdp: Cdp, index: number): Promise<string | null> {
  return cdp.evaluate<string | null>(`
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_DIR)} + "/notiz-${index}.md");
    return f ? await app.vault.read(f) : null;
  `);
}

/** Naht zum Fenster seit Runde B (Auftrags-Fenster des Kits): Sitzung, Lauf und Schreibwege liegen in `plugin.desk`. Der Lauf liest den Text aus der offenen Notiz, deshalb legt
 *  `generate` eine eigene Smoke-Notiz mit dem Text an, oeffnet sie im Hauptbereich und beginnt neu. `state()` fasst Halter und Lauf in die Begriffe der Pruefpunkte. */
async function shimLaden(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    const P = () => app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    window.__tm = {
      state() {
        const h = P().desk.panelHost, s = h.session(), live = h.live();
        const basis = { versions: s.rounds.rounds, active: s.rounds.active };
        if (h.busy()) return { ...basis, phase: "generating" };
        const fehler = live.noEndpoint ?? (live.status.phase === "error" ? live.status.text : null);
        if (fehler !== null) return { ...basis, phase: "error", error: fehler, message: fehler, messageKey: fehler, args: [fehler] };
        return { ...basis, phase: s.rounds.rounds.length > 0 ? "preview" : "idle" };
      },
      async generate(auftrag, text) {
        const desk = P().desk;
        desk.panelHost.startNew();
        const dir = ${JSON.stringify(SMOKE_DIR)};
        if (!app.vault.getAbstractFileByPath(dir)) await app.vault.createFolder(dir);
        const pfad = dir + "/notiz-modell.md";
        let f = app.vault.getAbstractFileByPath(pfad);
        if (f) await app.vault.modify(f, text); else f = await app.vault.create(pfad, text);
        const blatt = app.workspace.getLeavesOfType("markdown").find((l) => l.getRoot() === app.workspace.rootSplit) ?? app.workspace.getLeaf(false);
        await blatt.openFile(f);
        blatt.view.editor?.setValue(text);
        await new Promise((r) => setTimeout(r, 200));
        await desk.setScope("file");
        desk.panelHost.start(auftrag);
      },
    };
    return true;
  `);
}

async function panelOeffnen(cdp: Cdp): Promise<void> {
  await shimLaden(cdp);
  await cdp.evaluate(`
    app.commands.executeCommandById("${PLUGIN_ID}:open-panel");
    await new Promise((r) => setTimeout(r, 800));
    return true;
  `);
}

/** Den Bereich umschalten. Die Knoepfe tragen alle dieselbe Klasse — unterschieden
 *  wird ueber den sichtbaren Text, damit der Punkt nicht an der Reihenfolge haengt. */
async function bereichWaehlen(cdp: Cdp, label: string): Promise<boolean> {
  const ok = await klickAusdruck(cdp, `[...document.querySelectorAll(".transmute-scope-btn")]
    .find((b) => b.textContent.trim() === ${JSON.stringify(label)})`);
  await new Promise((r) => setTimeout(r, 350));
  return ok;
}

// --- Abschnitt: Umfang -------------------------------------------------------

/** Der Bereich wird ueber die Position gewaehlt, nicht ueber den Text: die Beschriftung
 *  ist sprachabhaengig, die Reihenfolge (Notiz · Auswahl · Vault) steht im Code fest.
 *  Geprueft wird danach der EFFEKT — der Umfangs-Block erscheint. */
async function abschnittUmfang(cdp: Cdp): Promise<void> {
  await click(cdp, ".transmute-scope-btn", 2);

  const block = await exists(cdp, ".transmute-scope-block");
  record("Bereich Vault zeigt den Umfangs-Block", block, block ? "sichtbar" : "fehlt");
  if (!block) return;

  const alle = await text(cdp, ".transmute-candidates");
  const zahlen = (alle ?? "").match(/\d+/g) ?? [];
  const gesamt = Number(zahlen[1] ?? 0);
  record(
    "Kandidatenzahl nennt Treffer und Gesamtzahl",
    zahlen.length >= 2 && gesamt >= SMOKE_NOTES,
    `„${alle ?? "(nichts)"}"`,
  );

  // Ordner-Filter: die Zahl muss SINKEN. Ein Filter, der nichts aendert, sieht in der
  // Oberflaeche genauso aus wie einer, der wirkt.
  await fill(cdp, ".transmute-folder", SMOKE_DIR);
  const gefiltert = await text(cdp, ".transmute-candidates");
  const nachher = Number((gefiltert ?? "").match(/\d+/)?.[0] ?? -1);
  record(
    "Ordner-Filter grenzt ein",
    nachher === SMOKE_NOTES,
    `${nachher} von ${gesamt} (erwartet ${SMOKE_NOTES})`,
  );

  // Leerer Umfang ist ein EIGENER Fall, nicht „null Treffer".
  await fill(cdp, ".transmute-tag", "#gibtsnicht");
  const leerText = await text(cdp, ".transmute-candidates");
  const gesperrt = await prop<boolean>(cdp, ".transmute-compute", "disabled");
  record(
    "Leerer Umfang meldet sich als solcher",
    (leerText ?? "").length > 0 && !/^\d/.test(leerText ?? ""),
    `„${leerText ?? "(nichts)"}"`,
  );
  record("Vorschau-Knopf ist bei leerem Umfang gesperrt", gesperrt === true, `disabled=${gesperrt}`);

  await fill(cdp, ".transmute-tag", "");
}

// --- Abschnitt: Vorschau -----------------------------------------------------

async function abschnittVorschau(cdp: Cdp): Promise<boolean> {
  // Handpfad statt Modell: ein Smoke, der ein LLM braucht, misst das LLM mit.
  const manual = await click(cdp, ".transmute-manual-link");
  if (!manual) {
    throw new Vorbedingung("Knopf „oder Regex selbst schreiben“ nicht gefunden");
  }
  await fill(cdp, ".transmute-regex", ALT);
  await fill(cdp, ".transmute-replacement-input", NEU);
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 700)); return true;");

  const berechnet = await click(cdp, ".transmute-compute");
  if (!berechnet) {
    throw new Vorbedingung("Knopf „Vorschau berechnen“ fehlt");
  }

  const zeilen = await pollUntil<number>(
    cdp,
    `return document.querySelectorAll(".transmute-file-row").length || null;`,
    30_000,
    500,
  );
  record("Vorschau listet betroffene Dateien", (zeilen ?? 0) === SMOKE_NOTES, `${zeilen ?? 0} Zeilen`);
  if (!zeilen) return false;

  // Eingeklappt starten ist kein Schoenheitswunsch: sonst sind 340 Dateien 1.204
  // DOM-Zeilen.
  const treffer = await count(cdp, ".transmute-hit-row");
  record("Dateien starten eingeklappt", treffer === 0, `${treffer} sichtbare Treffer`);

  const kopf = await text(cdp, ".transmute-affected");
  record(
    "Zusammenfassung nennt Dateien und Treffer",
    /\d+.*\d+/.test(kopf ?? ""),
    `„${kopf ?? "(nichts)"}"`,
  );

  // Aufklappen → Treffer sichtbar
  await click(cdp, ".transmute-file-name");
  const auf = await count(cdp, ".transmute-hit-row");
  record("Aufklappen zeigt die Treffer der Datei", auf === 2, `${auf} Treffer (erwartet 2)`);

  // Einen Treffer abwaehlen → der Dateihaken wird zum Teil-Zustand. Der Haken ist
  // ABGELEITET; genau hier wuerde eine zweite Auswahlebene auseinanderlaufen.
  await click(cdp, ".transmute-hit-check", 0);
  const teil = await prop<boolean>(cdp, ".transmute-file-check", "indeterminate");
  record("Teilweise gewaehlte Datei zeigt den Teil-Zustand", teil === true, `indeterminate=${teil}`);

  // Wieder anwaehlen, damit der Anwenden-Abschnitt auf vollen Dateien misst.
  await click(cdp, ".transmute-hit-check", 0);
  return true;
}

// --- Abschnitt: Anwenden -----------------------------------------------------

async function abschnittAnwenden(cdp: Cdp): Promise<boolean> {
  const vorher = await notizText(cdp, 0);
  const trefferVorher = (vorher ?? "").split(ALT).length - 1;

  await click(cdp, ".transmute-vault-apply");

  // Bestaetigungsschwelle steht auf 3 → der Dialog MUSS kommen.
  const dialog = await pollUntil<boolean>(
    cdp,
    `return document.querySelector(".modal-container") ? true : null;`,
    5_000,
    250,
  );
  record("Bestaetigungsdialog erscheint ueber der Schwelle", dialog === true, `Dialog=${dialog === true}`);
  if (dialog) await click(cdp, ".modal-container button.mod-cta");

  const geschrieben = await pollUntil<string>(
    cdp,
    `const el = document.querySelector(".transmute-applied"); return el ? el.textContent.trim() : null;`,
    30_000,
    500,
  );
  record("Anwendung meldet ihr Ergebnis", (geschrieben ?? "").length > 0, `„${geschrieben ?? "(nichts)"}"`);

  // Der EFFEKT, nicht die Meldung: steht der neue Text wirklich in der Datei?
  const nachher = await notizText(cdp, 0);
  const trefferNachher = (nachher ?? "").split(ALT).length - 1;
  record(
    "Die Ersetzung steht wirklich in der Datei",
    trefferVorher === 2 && trefferNachher === 0 && (nachher ?? "").includes(NEU),
    `„${ALT}" ${trefferVorher}→${trefferNachher}, „${NEU}" ${(nachher ?? "").includes(NEU)}`,
  );

  // Seit 0.21 (Kit run-snapshot) liegt jeder Lauf unter snapshots/by-run/<Stempel>/ mit manifest.json.
  const snapshot = await cdp.evaluate<number>(`
    const root = app.vault.configDir + "/plugins/${PLUGIN_ID}/snapshots/by-run";
    if (!(await app.vault.adapter.exists(root))) return 0;
    const list = await app.vault.adapter.list(root);
    return list.folders.length;
  `);
  record("Snapshot liegt auf der Platte", snapshot > 0, `${snapshot} Snapshot-Ordner`);

  const undo = await exists(cdp, ".transmute-undo");
  record("Rueckgaengig-Knopf steht bereit", undo, undo ? "vorhanden" : "fehlt");
  return undo;
}

// --- Abschnitt: Rueckgaengig -------------------------------------------------

async function abschnittRueckgaengig(cdp: Cdp): Promise<void> {
  // Eine Datei NACH der Ersetzung von Hand aendern. Sie darf beim Zurueckholen nicht
  // ueberschrieben werden — das ist der Unterschied zwischen einem Undo und einem
  // stillen Verlust fremder Arbeit.
  await cdp.evaluate(`
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_DIR)} + "/notiz-1.md");
    await app.vault.modify(f, (await app.vault.read(f)) + "\\nvon Hand ergaenzt\\n");
    await new Promise((r) => setTimeout(r, 300));
    return true;
  `);

  // Vorbedingung des Punkts: die Datei steht im ERSETZTEN Zustand. Ohne sie ist „ALT steht wieder drin“ trivial wahr (der
  // Endzustand ist auch der Ausgangszustand) und der Punkt bliebe grün, selbst wenn Anwenden nie lief — die Falle der
  // Klick-Gegenprobe (Task „GUI-Smoke braucht eine Klick-Gegenprobe“, Befund json-editor). Die Gegenprobe selbst stoppt schon
  // am Tor (`abschnittAnwenden` liefert dann kein Undo, dieser Abschnitt läuft nicht → „nichts gemessen“, nie grün).
  const vorUndo = await notizText(cdp, 0);
  const ersetzt = (vorUndo ?? "").includes(NEU) && !(vorUndo ?? "").includes(ALT);

  await click(cdp, ".transmute-undo");
  // Seit A (Kit run-restore-modal): „Rueckgaengig“ oeffnet den Dialog mit einer Zeile je Datei; angehakt ist nur, was der Lauf hinterlassen hat.
  const dialog = await restoreDialogWarten(cdp);
  const zeileNeu = dialog ? await restoreZeile(cdp, `${SMOKE_DIR}/notiz-1.md`) : null;
  const zeileAlt = dialog ? await restoreZeile(cdp, `${SMOKE_DIR}/notiz-0.md`) : null;
  if (dialog) await click(cdp, ".modal-container .modal-button-container button.mod-cta");
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 1200)); return true;");

  const wieder = await notizText(cdp, 0);
  record(
    "Unveraenderte Datei wird wiederhergestellt",
    ersetzt && (wieder ?? "").includes(ALT) && !(wieder ?? "").includes(NEU),
    `vorher ersetzt: ${ersetzt}; danach enthaelt „${ALT}": ${(wieder ?? "").includes(ALT)}`,
  );

  const beruehrt = await notizText(cdp, 1);
  record(
    "Seither bearbeitete Datei bleibt unangetastet",
    (beruehrt ?? "").includes("von Hand ergaenzt") && zeileNeu?.haken === false && zeileAlt?.haken === true,
    `${(beruehrt ?? "").includes("von Hand ergaenzt") ? "Zusatz noch da" : "Zusatz weg — ueberschrieben"}; Dialog: notiz-1 Haken=${zeileNeu?.haken} (erwartet false), notiz-0 Haken=${zeileAlt?.haken} (erwartet true)`,
  );

  const meldung = await notices(cdp);
  record(
    "Uebersprungene Datei wird benannt",
    // Seit A benennt der Dialog die ausgelassene Datei (Pfad und Grund) vor dem Zurueckholen; die Meldung danach zaehlt nur das Zurueckgeholte.
    /Restored 7 file\(s\)\./.test(meldung) && (zeileNeu?.text ?? "").includes("notiz-1.md") && (zeileNeu?.text ?? "").includes("changed since"),
    `Notices: „${meldung.slice(0, 120)}"; Zeile: „${zeileNeu?.text.slice(0, 120) ?? "(keine)"}“`,
  );
}

// --- Abschnitt: Datei-Anwenden (Geltungsbereich "Notiz") ---------------------

/** Die Notiz im Hauptbereich oeffnen — nicht in der Sidebar, wo das Panel selbst haengt.
 *  `activeMarkdownView` (editor-io.ts) sucht ueber `rootSplit` genau dort. */
async function dateiOeffnen(cdp: Cdp, pfad: string): Promise<void> {
  await cdp.evaluate(`
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(pfad)});
    if (!f) throw new Error("Smoke-Notiz fehlt: ${pfad}");
    await app.workspace.getLeaf(false).openFile(f);
    await new Promise((r) => setTimeout(r, 500));
    return true;
  `);
}

/** Live-Inhalt der offenen Notiz — der Editor-Puffer, nicht die Platte: ein Speichern
 *  laeuft debounced, der Puffer aendert sich sofort mit `applyHitsToEditor`. */
async function dateiPufferInhalt(cdp: Cdp, pfad: string): Promise<string | null> {
  return cdp.evaluate<string | null>(`
    const leaf = app.workspace.getLeavesOfType("markdown")
      .find((l) => l.view.file?.path === ${JSON.stringify(pfad)});
    return leaf ? leaf.view.editor.getValue() : null;
  `);
}

/**
 * Regression (Johannes' Quicktasks 2026-09-16): „Anwenden" leerte im Geltungsbereich
 * Notiz die ganze Runde — ein zweites Anwenden mit kleiner Korrektur brauchte deshalb
 * jedes Mal eine neue Anfrage von vorn. Gemessen wird hier genau der Fall „zweimal
 * Anwenden mit Aenderung dazwischen", dazu der neue „Zuruecksetzen"-Knopf.
 */
async function abschnittDateiAnwenden(cdp: Cdp): Promise<void> {
  const pfad = `${SMOKE_DIR}/notiz-datei-anwenden.md`;
  await cdp.evaluate(`
    const p = ${JSON.stringify(pfad)};
    const body = "Zeile mit ${ALT} und ${ALT}.\\n";
    const vorhanden = app.vault.getAbstractFileByPath(p);
    if (vorhanden) await app.vault.modify(vorhanden, body);
    else await app.vault.create(p, body);
    return true;
  `);
  await dateiOeffnen(cdp, pfad);

  // Bereich "Notiz" ist Position 0 — sprachunabhaengig, s. abschnittUmfang.
  await click(cdp, ".transmute-scope-btn", 0);

  const manual = await click(cdp, ".transmute-manual-link");
  if (!manual) {
    throw new Vorbedingung("Knopf „oder Regex selbst schreiben“ nicht gefunden");
  }
  await fill(cdp, ".transmute-regex", ALT);
  await fill(cdp, ".transmute-replacement-input", NEU);
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 700)); return true;");

  const sprache = await panelSprache(cdp);
  const labelAnwenden = sprache === "de" ? "Anwenden" : "Apply";
  const labelReset = sprache === "de" ? "Zurücksetzen" : "Reset";

  await clickByText(cdp, FUSS, labelAnwenden);
  await pruefDialogBestaetigen(cdp);

  const nachErstem = await dateiPufferInhalt(cdp, pfad);
  record(
    "Erstes Anwenden ersetzt beide Treffer in der Notiz",
    (nachErstem ?? "").includes(NEU) && !(nachErstem ?? "").includes(ALT),
    `„${nachErstem ?? "(nichts)"}"`,
  );

  const musterNoch = await prop<string>(cdp, ".transmute-regex", "value");
  const ersetzungNoch = await prop<string>(cdp, ".transmute-replacement-input", "value");
  record(
    "Regex bleibt nach Anwenden stehen, statt zu leeren",
    musterNoch === ALT && ersetzungNoch === NEU,
    `Muster „${musterNoch}", Ersetzung „${ersetzungNoch}"`,
  );

  // Aenderung dazwischen — ohne erneutes Pinnen ueber "Von Hand". Das Muster muss
  // mitwandern: "${ALT}" steht nach dem ersten Anwenden nicht mehr im Text, ein
  // unveraendertes Muster faende dort folgerichtig nichts mehr. Genau DAS ist der
  // Beleg dafuer, dass der gemerkte Textstand nach dem Anwenden nachgezogen wird
  // (sonst rechnete die Vorschau noch gegen den alten, laengst ersetzten Text).
  await fill(cdp, ".transmute-regex", NEU);
  await fill(cdp, ".transmute-replacement-input", "dritte Schreibweise");
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 700)); return true;");
  await clickByText(cdp, FUSS, labelAnwenden);
  await pruefDialogBestaetigen(cdp);

  const nachZweitem = await dateiPufferInhalt(cdp, pfad);
  record(
    "Zweites Anwenden mit Aenderung dazwischen greift ohne neues Pinnen",
    (nachZweitem ?? "").includes("dritte Schreibweise"),
    `„${nachZweitem ?? "(nichts)"}"`,
  );

  // Mit Vorschau fragt „Reset“ nach (Funktions-Inventur): erst Abbrechen (Gegenprobe: die Runde bleibt), dann Bestaetigen.
  const modalKlick = (label: string): Promise<boolean> => clickByText(cdp, ".modal-container", label);
  await befehl(cdp, "reset-panel");
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 300)); return true;");
  const fragtNach = await exists(cdp, ".modal-container .modal-button-container");
  const abgebrochen = fragtNach && (await modalKlick(sprache === "de" ? "Abbrechen" : "Cancel"));
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 300)); return true;");
  const nachAbbruchGepinnt = await exists(cdp, ".transmute-regex");
  record("Zuruecksetzen fragt nach, Abbrechen laesst die Runde stehen", fragtNach && abgebrochen && nachAbbruchGepinnt,
    `Rueckfrage ${fragtNach ? "da" : "FEHLT"}, Abbrechen ${abgebrochen ? "geklickt" : "nicht geklickt"}, Regel-Felder ${nachAbbruchGepinnt ? "noch da" : "WEG"}`);

  await befehl(cdp, "reset-panel");
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 300)); return true;");
  await modalKlick(labelReset);
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 300)); return true;");
  const nochGepinnt = await exists(cdp, ".transmute-regex");
  record("Zuruecksetzen leert die Runde bewusst", !nochGepinnt, nochGepinnt ? "Regel-Felder noch da" : "weg");

  await cdp.evaluate(`
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(pfad)});
    if (f) await app.fileManager.trashFile(f);
    return true;
  `);
}

// --- Dialoge der Staende (Welle 42, Runde A) --------------------------------

const PRUEF = ".okit-change-review-modal";

async function pruefDialogWarten(cdp: Cdp): Promise<boolean> {
  return (await pollUntil<boolean>(cdp, `return document.querySelector("${PRUEF}") ? true : null;`, 6_000, 200)) === true;
}

async function pruefDialogWeg(cdp: Cdp): Promise<boolean> {
  return (await pollUntil<boolean>(cdp, `return document.querySelector("${PRUEF}") ? null : true;`, 6_000, 200)) === true;
}

/** „Alles uebernehmen“ im Pruefdialog. Ohne Dialog kein Klick: der abhaengige Punkt wird dann rot. */
async function pruefDialogBestaetigen(cdp: Cdp): Promise<boolean> {
  if (!(await pruefDialogWarten(cdp))) return false;
  await click(cdp, `${PRUEF} .modal-button-container button.mod-cta`);
  const weg = await pruefDialogWeg(cdp);
  await new Promise((r) => setTimeout(r, 500));
  return weg;
}

async function restoreDialogWarten(cdp: Cdp): Promise<boolean> {
  return (await pollUntil<boolean>(cdp, `return [...document.querySelectorAll(".modal-container .modal-title")].some((t) => t.textContent.trim() === "Restore run") && document.querySelector(".modal-container .modal-button-container button.mod-cta") ? true : null;`, 8_000, 200)) === true;
}

async function restoreZeile(cdp: Cdp, pfad: string): Promise<{ text: string; haken: boolean | null } | null> {
  return cdp.evaluate<{ text: string; haken: boolean | null } | null>(`
    const zeile = [...document.querySelectorAll(".modal-container .setting-item")].find((z) => z.querySelector(".setting-item-name")?.textContent.trim() === ${JSON.stringify(pfad)});
    if (!zeile) return null;
    const box = zeile.querySelector(".checkbox-container");
    return { text: zeile.textContent.trim(), haken: box ? box.classList.contains("is-enabled") : null };
  `);
}

/** Hell oder dunkel, samt `css-change` wie beim echten Wechsel: die Fußzeile des Fensters misst ihren Hintergrund erst darauf neu. */
async function themaSetzen(cdp: Cdp, dunkel: boolean): Promise<void> {
  await cdp.evaluate(`document.body.classList.toggle("theme-dark", ${dunkel}); document.body.classList.toggle("theme-light", ${!dunkel}); app.workspace.trigger("css-change"); return true;`);
}

async function alleDialogeZu(cdp: Cdp): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const offen = await cdp.evaluate<number>(`return document.querySelectorAll(".modal-container").length;`);
    if (offen === 0) return;
    await taste(cdp, "Escape", "Escape", 27, 0);
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function taste(cdp: Cdp, key: string, code: string, vk: number, modifiers: number): Promise<void> {
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: vk, modifiers });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers });
}

/** Ein echtes Cmd+Z im Editor der Notiz. */
async function cmdZ(cdp: Cdp, pfad: string): Promise<void> {
  await cdp.evaluate(`
    const leaf = app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.path === ${JSON.stringify(pfad)});
    app.workspace.setActiveLeaf(leaf, { focus: true });
    leaf.view.editor.focus();
    return true;
  `);
  await new Promise((r) => setTimeout(r, 200));
  await taste(cdp, "z", "KeyZ", 90, process.platform === "darwin" ? 4 : 2);
  await new Promise((r) => setTimeout(r, 400));
}

/** Bilder fuer die Sichtpruefung (nicht Teil der Bilanz): hell und dunkel, ganzes Fenster. Nur mit `$SHOT_DIR`. */
async function bild(cdp: Cdp, name: string): Promise<void> {
  const ziel = process.env.SHOT_DIR;
  if (!ziel) return;
  mkdirSync(ziel, { recursive: true });
  for (const [thema, modus] of [["hell", "moonstone"], ["dunkel", "obsidian"]] as const) {
    await cdp.evaluate(`app.changeTheme(${JSON.stringify(modus)}); await new Promise((r) => setTimeout(r, 500)); return true;`);
    writeFileSync(join(ziel, `${name}-${thema}.png`), await capture(cdp));
  }
  await cdp.evaluate(`app.changeTheme("moonstone"); return true;`);
}

const PRUEF_PFAD = `${SMOKE_DIR}/notiz-pruefen.md`;
const PRUEF_TEXT = `Erste Zeile mit ${ALT} hier.\n\nEine Zeile dazwischen bleibt.\n\nNoch eine unberuehrte Zeile.\n\nZweite Stelle mit ${ALT} dort.\n`;
const PRUEF_NEU = PRUEF_TEXT.split(ALT).join(NEU);

/** Frische Notiz, offen, Panel im Bereich „Notiz“ mit der Handregel ALT → NEU. */
async function pruefSzene(cdp: Cdp): Promise<void> {
  await alleDialogeZu(cdp);
  await neuBeginnen(cdp);
  await cdp.evaluate(`
    const p = ${JSON.stringify(PRUEF_PFAD)};
    const vorhanden = app.vault.getAbstractFileByPath(p);
    if (vorhanden) await app.vault.modify(vorhanden, ${JSON.stringify(PRUEF_TEXT)});
    else await app.vault.create(p, ${JSON.stringify(PRUEF_TEXT)});
    for (const l of app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})) l.detach();
    return true;
  `);
  await closeExtraLeaves(cdp);
  await dateiOeffnen(cdp, PRUEF_PFAD);
  await cdp.evaluate(`
    const leaf = app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.path === ${JSON.stringify(PRUEF_PFAD)});
    leaf.view.editor.setValue(${JSON.stringify(PRUEF_TEXT)});
    await new Promise((r) => setTimeout(r, 300));
    return true;
  `);
  await panelOeffnen(cdp);
  await click(cdp, ".transmute-scope-btn", 0);
  if (!(await click(cdp, ".transmute-manual-link"))) throw new Vorbedingung("Knopf „oder Regex selbst schreiben“ nicht gefunden");
  await fill(cdp, ".transmute-regex", ALT);
  await fill(cdp, ".transmute-replacement-input", NEU);
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 700)); return true;");
}

/** Der Schreibweg „Anwenden“: in der Notiz in der Fusszeile des Rahmens, im Vault der Knopf im Vault-Rumpf. */
async function anwendenKlicken(cdp: Cdp): Promise<void> {
  if (await exists(cdp, ".transmute-vault-apply")) { await click(cdp, ".transmute-vault-apply"); return; }
  await clickByText(cdp, FUSS, (await panelSprache(cdp)) === "de" ? "Anwenden" : "Apply");
}

async function befehl(cdp: Cdp, id: string): Promise<void> {
  await cdp.evaluate(`app.commands.executeCommandById("${PLUGIN_ID}:${id}"); return true;`);
}

/** Die Fusszeile des Rahmens (Schreibwege, Staende, Verwerfen). */
const FUSS = ".okit-prompt-panel-end";

/** Seit Runde B leben Runden und Vault-Ergebnis im Halter und ueberstehen das Schliessen der Ansicht: eine neue Szene beginnt ausdruecklich neu. */
async function neuBeginnen(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk.panelHost.startNew(); await new Promise((r) => setTimeout(r, 200)); return true;`);
}

async function abschnittPruefen(cdp: Cdp): Promise<void> {
  const [PR1, PR2, PR3, PR4, PR5] = ABSCHNITTE.Pruefen as [string, string, string, string, string];

  await pruefSzene(cdp);
  await anwendenKlicken(cdp);
  const da = await pruefDialogWarten(cdp);
  const karten = await count(cdp, `${PRUEF} .okit-review-card`);
  const vorBestaetigen = await dateiPufferInhalt(cdp, PRUEF_PFAD);
  await bild(cdp, "pruefdialog");
  await pruefDialogBestaetigen(cdp);
  const geschrieben = await dateiPufferInhalt(cdp, PRUEF_PFAD);
  await cmdZ(cdp, PRUEF_PFAD);
  const zurueck = await dateiPufferInhalt(cdp, PRUEF_PFAD);
  record(PR1, da && karten === 2 && vorBestaetigen === PRUEF_TEXT && geschrieben === PRUEF_NEU && zurueck === PRUEF_TEXT,
    `Dialog=${da}, Karten=${karten}, vor Bestaetigen unveraendert=${vorBestaetigen === PRUEF_TEXT}, danach beide ersetzt=${geschrieben === PRUEF_NEU}, ein Cmd+Z → Vorzustand=${zurueck === PRUEF_TEXT}`);

  await pruefSzene(cdp);
  await anwendenKlicken(cdp);
  await pruefDialogWarten(cdp);
  await click(cdp, `${PRUEF} .okit-review-card .okit-review-reject`, 0);
  const knopf = await text(cdp, `${PRUEF} .modal-button-container button.mod-cta`);
  await bild(cdp, "pruefdialog-abgelehnt");
  await pruefDialogBestaetigen(cdp);
  const teil = await dateiPufferInhalt(cdp, PRUEF_PFAD);
  const erwartet = PRUEF_TEXT.replace(`Zweite Stelle mit ${ALT}`, `Zweite Stelle mit ${NEU}`);
  await cmdZ(cdp, PRUEF_PFAD);
  const teilZurueck = await dateiPufferInhalt(cdp, PRUEF_PFAD);
  record(PR2, teil === erwartet && teilZurueck === PRUEF_TEXT, `Knopf „${knopf}“, nur die zweite Stelle geschrieben=${teil === erwartet}, ein Cmd+Z → Vorzustand=${teilZurueck === PRUEF_TEXT}`);

  await pruefSzene(cdp);
  await anwendenKlicken(cdp);
  const da1 = await pruefDialogWarten(cdp);
  await clickByText(cdp, PRUEF, "Cancel");
  const zu1 = await pruefDialogWeg(cdp);
  const nachAbbrechen = await dateiPufferInhalt(cdp, PRUEF_PFAD);
  await anwendenKlicken(cdp);
  const da2 = await pruefDialogWarten(cdp);
  await taste(cdp, "Escape", "Escape", 27, 0);
  const zu2 = await pruefDialogWeg(cdp);
  const nachEscape = await dateiPufferInhalt(cdp, PRUEF_PFAD);
  record(PR3, da1 && zu1 && da2 && zu2 && nachAbbrechen === PRUEF_TEXT && nachEscape === PRUEF_TEXT,
    `Abbrechen: Dialog ${da1}/zu ${zu1}, unveraendert ${nachAbbrechen === PRUEF_TEXT}; Escape: Dialog ${da2}/zu ${zu2}, unveraendert ${nachEscape === PRUEF_TEXT}`);

  await anwendenKlicken(cdp);
  await pruefDialogWarten(cdp);
  const geaendert = `${PRUEF_TEXT}waehrenddessen getippt\n`;
  await cdp.evaluate(`
    const leaf = app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.path === ${JSON.stringify(PRUEF_PFAD)});
    leaf.view.editor.setValue(${JSON.stringify(geaendert)});
    return true;
  `);
  await click(cdp, `${PRUEF} .modal-button-container button.mod-cta`);
  // Seit B uebernimmt der Rahmen: der Dialog geht zu, nichts wird geschrieben, die Meldung steht im Fenster.
  const zu4 = await pruefDialogWeg(cdp);
  const meldung4 = await pollUntil<string>(cdp, `const t = (document.querySelector(".okit-prompt-panel")?.textContent ?? "") + " " + [...document.querySelectorAll(".notice")].map((n) => n.textContent).join(" "); const m = t.match(/[^.]*changed[^.]*\\./i); return m ? m[0].trim().slice(-160) : null;`, 5_000, 200);
  const nach = await dateiPufferInhalt(cdp, PRUEF_PFAD);
  record(PR4, zu4 && meldung4 !== null && nach === geaendert, `Dialog zu=${zu4}, Meldung „${meldung4 ?? "(keine)"}“, Notiz wie getippt=${nach === geaendert}`);
  await alleDialogeZu(cdp);

  const MODELL = "stub-modell";
  const stub = await startLlmStub({ models: [MODELL], antwort: () => ({ text: JSON.stringify({ regex: "dazwischen", flags: "g", replacement: "mittendrin", explanation: "e" }), model: MODELL }) });
  const vor = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.endpoints;`);
  try {
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = [{ url: ${JSON.stringify(stub.url)}, model: ${JSON.stringify(MODELL)} }];
      await p.saveSettings();
      p.llm.invalidate();
      await p.llm.resolve({ force: true });
      return true;
    `);
    await pruefSzene(cdp);
    await anwendenKlicken(cdp);
    await pruefDialogWarten(cdp);
    await click(cdp, `${PRUEF} .okit-review-card .okit-review-reject`, 0);
    await clickByText(cdp, PRUEF, "Don't write, revise");
    await pruefDialogWeg(cdp);
    // Seit B (Kit-Norm): die Rueckmeldung steht im Auftragsfeld und wird nicht selbst abgeschickt.
    const imFeld = await prop<string>(cdp, ".okit-prompt-panel-input", "value");
    const vorSenden = stub.anfragen().filter((a) => a.route === "chat").length;
    await click(cdp, ".okit-prompt-panel-send");
    const neueRunde = await pollUntil<string>(cdp, `
      const st = window.__tm.state();
      return st.phase === "preview" && st.versions[st.active].rule.regex === "dazwischen" ? "ok" : null;
    `, 15_000, 300);
    const anfrage = stub.letzte("chat")?.body ?? "";
    const unveraendert = await dateiPufferInhalt(cdp, PRUEF_PFAD);
    record(PR5, vorSenden === 0 && /reject/i.test(imFeld ?? "") && neueRunde === "ok" && anfrage.includes(ALT) && /reject/i.test(anfrage) && unveraendert === PRUEF_TEXT,
      `Rueckmeldung im Feld=${/reject/i.test(imFeld ?? "")}, Anfragen vor Senden=${vorSenden}, neue Runde=${neueRunde === "ok"}, Anfrage nennt abgelehnte Stelle=${anfrage.includes(ALT) && /reject/i.test(anfrage)}, Notiz unveraendert=${unveraendert === PRUEF_TEXT}`);
  } finally {
    await stub.stop().catch(() => undefined);
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vor)};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `).catch(() => undefined);
  }
}

/** Kommandozustand bei fokussierter eigener Seitenleiste: `executeCommandById` liefert auch bei abgelehntem `checkCallback` true, deshalb zaehlt der Dialog. */
async function befehlBeiSeitenleiste(cdp: Cdp, id: string): Promise<{ aktiv: string; moeglich: boolean }> {
  return cdp.evaluate<{ aktiv: string; moeglich: boolean }>(`
    const leaf = app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})[0];
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await new Promise((r) => setTimeout(r, 400));
    const cmd = app.commands.commands["${PLUGIN_ID}:${id}"];
    const aktiv = app.workspace.activeLeaf?.view?.getViewType?.() ?? "(keine)";
    const moeglich = cmd ? (cmd.checkCallback ? cmd.checkCallback(true) === true : true) : false;
    app.commands.executeCommandById("${PLUGIN_ID}:${id}");
    await new Promise((r) => setTimeout(r, 900));
    return { aktiv, moeglich };
  `);
}

async function abschnittStaende(cdp: Cdp): Promise<void> {
  const [ST1, ST2, ST3, ST4] = ABSCHNITTE.Staende as [string, string, string, string];
  await cdp.evaluate(`
    const root = app.vault.configDir + "/plugins/${PLUGIN_ID}/snapshots/by-file";
    if (await app.vault.adapter.exists(root)) await app.vault.adapter.rmdir(root, true);
    return true;
  `);
  await pruefSzene(cdp);
  await anwendenKlicken(cdp);
  await pruefDialogBestaetigen(cdp);
  const staende = await cdp.evaluate<string[]>(`
    const root = app.vault.configDir + "/plugins/${PLUGIN_ID}/snapshots/by-file/" + ${JSON.stringify(PRUEF_PFAD)};
    if (!(await app.vault.adapter.exists(root))) return [];
    const l = await app.vault.adapter.list(root);
    return Promise.all(l.files.map((f) => app.vault.adapter.read(f)));
  `);
  record(ST1, staende.length === 1 && staende[0] === PRUEF_TEXT, `${staende.length} Stand/Staende, Inhalt = Vorzustand=${staende[0] === PRUEF_TEXT}`);

  const knopfDa = await click(cdp, ".okit-prompt-panel-stands");
  const zeilen = await pollUntil<number>(cdp, `return document.querySelectorAll(".okit-snap-modal .okit-vlist-row").length || null;`, 5_000, 200);
  record(ST2, knopfDa && zeilen === 1, `Knopf geklickt=${knopfDa}, ${zeilen ?? 0} Zeile(n) im Stand-Browser`);
  await bild(cdp, "pinned-row-und-staende");
  await alleDialogeZu(cdp);
  await bild(cdp, "pinned-row");

  const befehl = await befehlBeiSeitenleiste(cdp, "file-versions");
  const nachBefehl = await pollUntil<number>(cdp, `return document.querySelectorAll(".okit-snap-modal .okit-vlist-row").length || null;`, 5_000, 200);
  const titel = await text(cdp, ".okit-snap-modal .modal-title");
  const pfadText = await text(cdp, ".okit-snap-modal");
  record(ST3, befehl.aktiv === VIEW_TYPE && befehl.moeglich && nachBefehl === 1 && (pfadText ?? "").includes("notiz-pruefen"),
    `aktive Ansicht ${befehl.aktiv}, checkCallback=${befehl.moeglich}, ${nachBefehl ?? 0} Zeile(n), Titel „${titel}“, Pfad genannt=${(pfadText ?? "").includes("notiz-pruefen")}`);

  await click(cdp, ".okit-snap-modal .okit-vlist-row", 0);
  await pollUntil<boolean>(cdp, `return document.querySelector(".okit-snap-modal .okit-snap-action") ? true : null;`, 5_000, 200);
  await bild(cdp, "stand-redline");
  await click(cdp, ".okit-snap-modal .okit-snap-action");
  const her = await pollUntil<boolean>(cdp, `
    const leaf = app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.path === ${JSON.stringify(PRUEF_PFAD)});
    return leaf.view.editor.getValue() === ${JSON.stringify(PRUEF_TEXT)} ? true : null;
  `, 8_000, 300);
  record(ST4, her === true, `Editor traegt wieder den Vorzustand=${her === true}; Notices: „${(await notices(cdp)).slice(0, 100)}“`);
  await alleDialogeZu(cdp);
}

/** Vault-Lauf ueber die Smoke-Notizen anwenden (Bereich Vault, Handregel). `vorbereiten` laeuft auf der frischen Buehne, vor dem Panel. */
async function vaultLauf(cdp: Cdp, vorbereiten?: () => Promise<void>): Promise<void> {
  await alleDialogeZu(cdp);
  await neuBeginnen(cdp);
  await buehneAufbauen(cdp);
  await vorbereiten?.();
  await cdp.evaluate(`for (const l of app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})) l.detach(); return true;`);
  await panelOeffnen(cdp);
  await click(cdp, ".transmute-scope-btn", 2);
  await fill(cdp, ".transmute-folder", SMOKE_DIR);
  if (!(await click(cdp, ".transmute-manual-link"))) throw new Vorbedingung("Knopf „oder Regex selbst schreiben“ nicht gefunden");
  await fill(cdp, ".transmute-regex", ALT);
  await fill(cdp, ".transmute-replacement-input", NEU);
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 700)); return true;");
  await click(cdp, ".transmute-compute");
  const n = await pollUntil<number>(cdp, `return document.querySelectorAll(".transmute-file-row").length || null;`, 30_000, 500);
  if (!n) throw new Vorbedingung("Vault-Vorschau ohne Dateien");
  await anwendenKlicken(cdp);
  const frage = await pollUntil<boolean>(cdp, `return document.querySelector(".modal-container button.mod-cta") ? true : null;`, 5_000, 250);
  if (frage) await click(cdp, ".modal-container button.mod-cta");
  const fertig = await pollUntil<boolean>(cdp, `return document.querySelector(".transmute-undo") ? true : null;`, 30_000, 500);
  if (!fertig) throw new Vorbedingung("Vault-Lauf nicht fertig geworden");
}

/** Die Bytes einer Datei roh von der Platte: `vault.read` zieht die Marke ab und taugt hier nicht. */
async function rohBytes(cdp: Cdp, pfad: string): Promise<number[]> {
  return cdp.evaluate<number[]>(`return [...new Uint8Array(await app.vault.adapter.readBinary(${JSON.stringify(pfad)}))];`);
}

/** LF4 und LF5: eine Notiz mit BOM im Vault-Lauf und beim Rueckgaengig. */
async function bomNotiz(cdp: Cdp, LF4: string, LF5: string): Promise<void> {
  const pfad = `${SMOKE_DIR}/bom.md`;
  const BOM = [0xef, 0xbb, 0xbf];
  const bytes = (t: string): number[] => [...BOM, ...new TextEncoder().encode(t)];
  const inhalt = `Hier steht eine ${ALT}.\nUnd noch eine ${ALT}.\n`;
  await vaultLauf(cdp, async () => {
    await cdp.evaluate(`
      await app.vault.adapter.writeBinary(${JSON.stringify(pfad)}, new Uint8Array(${JSON.stringify(bytes(inhalt))}).buffer);
      for (let i = 0; i < 40 && !app.vault.getFileByPath(${JSON.stringify(pfad)}); i++) await new Promise((r) => setTimeout(r, 200));
      return true;
    `);
    // Ohne die Marke auf der Platte waere LF4 trivial gruen.
    if ((await rohBytes(cdp, pfad)).join() !== bytes(inhalt).join()) throw new Vorbedingung("die Notiz mit BOM steht nicht wie geschrieben auf der Platte");
    if (!(await cdp.evaluate<boolean>(`return app.vault.getFileByPath(${JSON.stringify(pfad)}) !== null;`))) throw new Vorbedingung("Obsidian kennt die Notiz mit BOM nicht");
  });
  const danach = await rohBytes(cdp, pfad);
  record(LF4, danach.join() === bytes(inhalt.split(ALT).join(NEU)).join(),
    `Anfang ${danach.slice(0, 6).join(",")} (erwartet 239,187,191 genau einmal); Meldung „${(await text(cdp, ".transmute-applied") ?? "(nichts)").slice(0, 160)}“`);

  await click(cdp, ".transmute-undo");
  if (await restoreDialogWarten(cdp)) await click(cdp, ".modal-container .modal-button-container button.mod-cta");
  await new Promise((r) => setTimeout(r, 1500));
  const zurueck = await rohBytes(cdp, pfad);
  if (danach.join() === bytes(inhalt).join()) unmeasured(LF5, "der Lauf hat die Notiz nicht veraendert, es gibt nichts zurueckzunehmen");
  else record(LF5, zurueck.join() === bytes(inhalt).join(), `Anfang ${zurueck.slice(0, 6).join(",")}, ${zurueck.length} von ${bytes(inhalt).length} Bytes`);
  await alleDialogeZu(cdp);
}

/** Spaetere Abschnitte zaehlen die Smoke-Notizen: die zusaetzliche muss weg, auch nach einem Abbruch. */
async function bomNotizWeg(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    const f = app.vault.getFileByPath(${JSON.stringify(SMOKE_DIR)} + "/bom.md");
    if (f) await app.vault.delete(f);
    await new Promise((r) => setTimeout(r, 300));
    return true;
  `);
}

const ALTLAUF = "2026-08-14T17-02-11-000Z";

/** Die Hash-Schleife bis 0.20 (Laenge in Hex, `-`, FNV-1a 32 bit): so stehen die Hashes in alten Manifesten. */
function alterHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${s.length.toString(16)}-${h.toString(16).padStart(8, "0")}`;
}

async function abschnittLaeufe(cdp: Cdp): Promise<void> {
  const [LF1, LF2, LF3, LF4, LF5] = ABSCHNITTE.Laeufe as [string, string, string, string, string];
  const snapRoot = `app.vault.configDir + "/plugins/${PLUGIN_ID}/snapshots"`;
  await cdp.evaluate(`if (await app.vault.adapter.exists(${snapRoot})) await app.vault.adapter.rmdir(${snapRoot}, true); return true;`);

  await vaultLauf(cdp);
  await cdp.evaluate(`
    await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)});
    await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)});
    await new Promise((r) => setTimeout(r, 1500));
    return true;
  `);
  await panelOeffnen(cdp);
  const ersetzt = (await notizText(cdp, 0)) ?? "";
  await cdp.evaluate(`app.commands.executeCommandById("${PLUGIN_ID}:restore-run"); return true;`);
  const laeufe = await pollUntil<string[]>(cdp, `const z = [...document.querySelectorAll(".okit-snap-modal .okit-vlist-row")].map((r) => r.textContent.trim()); return z.length ? z : null;`, 8_000, 250);
  await bild(cdp, "laeufe-liste");
  if (laeufe) await click(cdp, ".okit-snap-modal .okit-vlist-row", 0);
  const rd = await restoreDialogWarten(cdp);
  await bild(cdp, "lauf-zurueckholen");
  if (rd) await click(cdp, ".modal-container .modal-button-container button.mod-cta");
  const wieder = await pollUntil<boolean>(cdp, `const f = app.vault.getAbstractFileByPath(${JSON.stringify(`${SMOKE_DIR}/notiz-0.md`)}); const s = await app.vault.read(f); return s.includes(${JSON.stringify(ALT)}) && !s.includes(${JSON.stringify(NEU)}) ? true : null;`, 8_000, 300);
  record(LF1, ersetzt.includes(NEU) && (laeufe?.length ?? 0) === 1 && (laeufe?.[0] ?? "").includes(`/${ALT}/`) && rd && wieder === true,
    `vorher ersetzt=${ersetzt.includes(NEU)}, Liste ${JSON.stringify(laeufe)}, Dialog=${rd}, zurueck=${wieder === true}`);
  await alleDialogeZu(cdp);

  // Altlauf von Hand: Format "transmute" bis 0.20, zwei Dateien, die zweite traegt heute Bytes, die kein UTF-8 sind.
  const a = `${SMOKE_DIR}/alt-a.md`;
  const b = `${SMOKE_DIR}/alt-b.md`;
  const manifest = JSON.stringify({ at: "2026-08-14T17:02:11.000Z", rule: { regex: "alt", flags: "g", replacement: "neu", explanation: "" }, files: [{ path: a, hits: 1, afterHash: alterHash("neu") }, { path: b, hits: 1, afterHash: alterHash("neu") }] });
  await cdp.evaluate(`
    const ad = app.vault.adapter;
    const root = ${snapRoot};
    if (await ad.exists(root)) await ad.rmdir(root, true);
    for (const p of [${JSON.stringify(a)}, ${JSON.stringify(b)}]) if (!app.vault.getAbstractFileByPath(p)) await app.vault.create(p, "neu"); else await app.vault.modify(app.vault.getAbstractFileByPath(p), "neu");
    const dir = root + "/${ALTLAUF}";
    for (const d of [root, dir, dir + "/files", dir + "/files/" + ${JSON.stringify(SMOKE_DIR)}]) if (!(await ad.exists(d))) await ad.mkdir(d);
    await ad.write(dir + "/files/" + ${JSON.stringify(a)}, "alt");
    await ad.write(dir + "/files/" + ${JSON.stringify(b)}, "alt");
    await ad.write(dir + "/manifest.json", ${JSON.stringify(manifest)});
    await ad.writeBinary(${JSON.stringify(b)}, new Uint8Array([0xff, 0xfe, 0x00, 0x81, 0x80]).buffer);
    await new Promise((r) => setTimeout(r, 600));
    return true;
  `);
  await cdp.evaluate(`app.commands.executeCommandById("${PLUGIN_ID}:restore-run"); return true;`);
  const altListe = await pollUntil<string[]>(cdp, `const z = [...document.querySelectorAll(".okit-snap-modal .okit-vlist-row")].map((r) => r.textContent.trim()); return z.length ? z : null;`, 8_000, 250);
  if (altListe) await click(cdp, ".okit-snap-modal .okit-vlist-row", 0);
  const altDialog = await restoreDialogWarten(cdp);
  const za = altDialog ? await restoreZeile(cdp, a) : null;
  const zb = altDialog ? await restoreZeile(cdp, b) : null;
  await bild(cdp, "altlauf-binaer");
  if (altDialog) await click(cdp, ".modal-container .modal-button-container button.mod-cta");
  await new Promise((r) => setTimeout(r, 1500));
  const nach = await cdp.evaluate<{ a: string; b: number[] }>(`return { a: await app.vault.adapter.read(${JSON.stringify(a)}), b: [...new Uint8Array(await app.vault.adapter.readBinary(${JSON.stringify(b)}))] };`);
  record(LF2, (altListe?.length ?? 0) === 1 && za?.haken === true && zb !== null && zb.haken === null && nach.a === "alt" && nach.b.join(",") === "255,254,0,129,128",
    `Liste ${JSON.stringify(altListe)}; a: Haken=${za?.haken}; b: „${zb?.text ?? "(keine Zeile)"}“ Haken=${zb?.haken}; a danach „${nach.a}“, b-Bytes ${nach.b.join(",")}`);
  await alleDialogeZu(cdp);

  await vaultLauf(cdp);
  const link = await click(cdp, ".transmute-runs-link");
  const l3 = await pollUntil<number>(cdp, `return document.querySelectorAll(".okit-snap-modal .okit-vlist-row").length || null;`, 8_000, 250);
  if (l3) await click(cdp, ".okit-snap-modal .okit-vlist-row", 0);
  const d3 = await restoreDialogWarten(cdp);
  if (d3) await click(cdp, ".modal-container .modal-button-container button.mod-cta");
  await new Promise((r) => setTimeout(r, 1500));
  await alleDialogeZu(cdp);
  const rest = { undo: await exists(cdp, ".transmute-undo"), ergebnis: await exists(cdp, ".transmute-applied") };
  record(LF3, link && (l3 ?? 0) >= 1 && d3 && !rest.undo && !rest.ergebnis, `Link=${link}, ${l3 ?? 0} Lauf/Laeufe, Dialog=${d3}; danach Rueckgaengig=${rest.undo}, Ergebnis=${rest.ergebnis} (beides erwartet false)`);
  try { await bomNotiz(cdp, LF4, LF5); } finally { await bomNotizWeg(cdp); }
  await cdp.evaluate(`if (await app.vault.adapter.exists(${snapRoot})) await app.vault.adapter.rmdir(${snapRoot}, true); return true;`);
}

// --- Abschnitt: Notizen aendern sich bei offenem Fenster ----------------------

/** Eigener Ordner: spaetere Abschnitte zaehlen die Notizen der Buehne. */
const NA_DIR = "_transmute-smoke-na";
/** Eigenes Feld: im Vault darf keine andere Notiz passen. */
const NA_FELD = "nastand";

async function naNotiz(cdp: Cdp, name: string, inhalt: string): Promise<void> {
  await cdp.evaluate(`
    const p = ${JSON.stringify(`${NA_DIR}/${name}`)}, text = ${JSON.stringify(inhalt)};
    if (!app.vault.getAbstractFileByPath(${JSON.stringify(NA_DIR)})) await app.vault.createFolder(${JSON.stringify(NA_DIR)});
    const f = app.vault.getFileByPath(p);
    if (f) await app.vault.modify(f, text); else await app.vault.create(p, text);
    return true;
  `);
}

/** Wartet, bis Obsidian fuer jede Notiz den erwarteten Feldwert kennt (`null` = Notiz ohne Feld): der Filter liest den Metadaten-Zwischenspeicher, der nachlaeuft. */
async function naFeldBekannt(cdp: Cdp, soll: Record<string, string | null>): Promise<void> {
  const da = await pollUntil<boolean>(cdp, `
    const soll = ${JSON.stringify(soll)};
    return Object.entries(soll).every(([name, wert]) => {
      const f = app.vault.getFileByPath(${JSON.stringify(NA_DIR)} + "/" + name), c = f && app.metadataCache.getFileCache(f);
      return c && (c.frontmatter?.${NA_FELD} ?? null) === wert;
    }) ? true : null;
  `, 10_000, 200);
  if (!da) throw new Vorbedingung(`Obsidian kennt die Felder der Notizen nicht: ${JSON.stringify(soll)}`);
}

async function naRoh(cdp: Cdp, name: string): Promise<string> {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(new Uint8Array(await rohBytes(cdp, `${NA_DIR}/${name}`)));
}

/** Panel frisch, Bereich Vault, Filter, Regel von Hand. Die Vorschau stoesst der Aufrufer an. */
async function naPanel(cdp: Cdp, filter: { ordner: string; feld: string; wert: string }, regex: string, ersatz: string): Promise<void> {
  await alleDialogeZu(cdp);
  await neuBeginnen(cdp);
  await cdp.evaluate(`for (const l of app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})) l.detach(); return true;`);
  await panelOeffnen(cdp);
  await click(cdp, ".transmute-scope-btn", 2);
  await fill(cdp, ".transmute-folder", filter.ordner);
  await fill(cdp, ".transmute-field-key", filter.feld);
  await fill(cdp, ".transmute-field-value", filter.wert);
  if (!(await click(cdp, ".transmute-manual-link"))) throw new Vorbedingung("Knopf „oder Regex selbst schreiben“ nicht gefunden");
  await fill(cdp, ".transmute-regex", regex);
  await fill(cdp, ".transmute-replacement-input", ersatz);
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 700)); return true;");
}

/** Vorschau rechnen und warten, bis der Lauf steht; liefert die Dateien der Liste. */
async function naVorschau(cdp: Cdp): Promise<string[]> {
  const vorher = await cdp.evaluate<number>(`window.__naFiles = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk.vault.files; return window.__naFiles.length;`);
  if (!(await click(cdp, ".transmute-compute"))) throw new Vorbedingung("Knopf „Vorschau berechnen“ fehlt");
  // Eine neue Liste ist ein neues Feld: ohne diesen Vergleich laese der zweite Aufruf die alte Vorschau.
  const neu = await pollUntil<boolean>(cdp, `
    const v = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk.vault;
    return v.files !== window.__naFiles && v.files.length > 0 && document.querySelector(".transmute-file-row") ? true : null;
  `, 30_000, 200);
  if (!neu) throw new Vorbedingung(`keine neue Vorschau nach dem Klick (Liste vorher: ${vorher})`);
  await new Promise((r) => setTimeout(r, 400));
  return cdp.evaluate<string[]>(`return [...document.querySelectorAll(".transmute-file-name")].map((n) => n.textContent.trim()).sort();`);
}

async function naAnwenden(cdp: Cdp): Promise<void> {
  await anwendenKlicken(cdp);
  const frage = await pollUntil<boolean>(cdp, `return document.querySelector(".modal-container button.mod-cta") ? true : null;`, 1_500, 250);
  if (frage) await click(cdp, ".modal-container button.mod-cta");
  await new Promise((r) => setTimeout(r, 1500));
}

async function abschnittOffenesFenster(cdp: Cdp): Promise<void> {
  const [NA1, NA2, NA3, NA4, NA5, NA6, NA7] = ABSCHNITTE.OffenesFenster as [string, string, string, string, string, string, string];
  const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
  const DESK = `${P}.desk`;
  const pruefenVorher = await cdp.evaluate<string>(`return ${P}.settings.changeReview;`);
  const pruefen = (wert: string): Promise<boolean> => cdp.evaluate<boolean>(`${P}.settings.changeReview = ${JSON.stringify(wert)}; await ${P}.saveSettings(); return true;`);
  const text1 = (stand: string, nr: string): string => `---\n${NA_FELD}: ${stand}\n---\n\nNotiz ${nr} mit ${ALT}.\n`;
  const ordnerVorher = await prop<string>(cdp, ".transmute-folder", "value");
  try {
    // NA1: drei Notizen passen. Regel steht, Vorschau noch nicht: dann faellt b heraus, c zieht um, d kommt dazu.
    for (const n of ["a", "b", "c"]) await naNotiz(cdp, `${n}.md`, text1("entwurf", n));
    await naFeldBekannt(cdp, { "a.md": "entwurf", "b.md": "entwurf", "c.md": "entwurf" });
    await naPanel(cdp, { ordner: "", feld: NA_FELD, wert: "entwurf" }, ALT, NEU);
    const zahlVorher = (await text(cdp, ".transmute-candidates")) ?? "";
    if (!/^3\b/.test(zahlVorher)) throw new Vorbedingung(`der Filter trifft nicht drei Notizen: „${zahlVorher}“`);
    await naNotiz(cdp, "b.md", text1("fertig", "b"));
    await naNotiz(cdp, "d.md", text1("entwurf", "d"));
    await cdp.evaluate(`
      await app.vault.createFolder(${JSON.stringify(`${NA_DIR}/ablage`)});
      await app.fileManager.renameFile(app.vault.getFileByPath(${JSON.stringify(`${NA_DIR}/c.md`)}), ${JSON.stringify(`${NA_DIR}/ablage/c.md`)});
      return true;
    `);
    await naFeldBekannt(cdp, { "a.md": "entwurf", "b.md": "fertig", "ablage/c.md": "entwurf", "d.md": "entwurf" });
    const liste = await naVorschau(cdp);
    const zahl = (await text(cdp, ".transmute-candidates")) ?? "";
    await bild(cdp, "offen-na1");
    await naAnwenden(cdp);
    const ist = { a: await naRoh(cdp, "a.md"), b: await naRoh(cdp, "b.md"), c: await naRoh(cdp, "ablage/c.md"), d: await naRoh(cdp, "d.md") };
    const neu = (nr: string): string => text1("entwurf", nr).replace(ALT, NEU);
    const gut = { a: ist.a === neu("a"), b: ist.b === text1("fertig", "b"), c: ist.c === neu("c"), d: ist.d === neu("d") };
    record(NA1, gut.a && gut.b && gut.c && gut.d && /^3\b/.test(zahl),
      `a ersetzt=${gut.a}, b (herausgefallen) unveraendert=${gut.b}, c (verschoben) ersetzt=${gut.c}, d (neu) ersetzt=${gut.d}; Kandidaten vorher „${zahlVorher}“, nach der Vorschau „${zahl}“; Liste ${JSON.stringify(liste)}`);

    // NA2: drei gleich lautende Eintraege, jeder mit eigenem Kunden darunter. Der mittlere wird abgewaehlt, der erste verschwindet aus der Notiz.
    const eintrag = (kunde: string, was = "Rechnung offen"): string => `- [ ] ${was}\n  Kunde: ${kunde}\n`;
    const kopf = "# Offene Posten\n\n";
    await naNotiz(cdp, "posten.md", kopf + eintrag("Berger") + eintrag("Sommer") + eintrag("Weber"));
    await naPanel(cdp, { ordner: NA_DIR, feld: "", wert: "" }, "Rechnung offen", "Rechnung bezahlt");
    const haken = async (): Promise<boolean[]> => {
      if (!(await exists(cdp, ".transmute-hit-check"))) await click(cdp, ".transmute-file-name");
      return cdp.evaluate<boolean[]>(`return [...document.querySelectorAll(".transmute-hit-check")].map((b) => b.checked);`);
    };
    await naVorschau(cdp);
    await haken();
    await click(cdp, ".transmute-hit-check", 1);
    const gewaehlt = await haken();
    if (gewaehlt.join() !== "true,false,true") throw new Vorbedingung(`Haken nach dem Abwaehlen: ${gewaehlt.join()} statt true,false,true`);
    const gekuerzt = kopf + eintrag("Sommer") + eintrag("Weber");
    await naNotiz(cdp, "posten.md", gekuerzt);
    await naAnwenden(cdp);
    const nachErstem = await naRoh(cdp, "posten.md");
    const meldung = (await text(cdp, ".transmute-skipped-changed")) ?? "(keine)";
    await naVorschau(cdp);
    const danach = await haken();
    await bild(cdp, "offen-na2");
    await naAnwenden(cdp);
    const nachZweitem = await naRoh(cdp, "posten.md");
    record(NA2, nachErstem === gekuerzt && meldung !== "(keine)" && danach.join() === "false,true" && nachZweitem === kopf + eintrag("Sommer") + eintrag("Weber", "Rechnung bezahlt"),
      `erstes Anwenden uebersprungen=${nachErstem === gekuerzt} („${meldung}“); Haken der neuen Vorschau ${danach.join()} (erwartet false,true); danach ${JSON.stringify(nachZweitem.slice(kopf.length))}`);

    // NA3: zwei Notizen mit je zwei Treffern, in jeder der zweite abgewaehlt. Eine bekommt einen neuen Namen und eine Zeile dazu, von der anderen wird der Ordner umbenannt. Das Plugin erkennt sie
    // am bleibenden TFile; ob Obsidian es behaelt, misst der Punkt mit.
    const zwei = (wort: string, name: string): string => `${wort} erstens ${name}\nZeile dazwischen\n${ALT} zweitens ${name}\n`;
    const pfad = (rel: string): string => JSON.stringify(`${NA_DIR}/${rel}`);
    await cdp.evaluate(`
      const alt = app.vault.getFileByPath(${pfad("posten.md")});
      if (alt) await app.vault.delete(alt);
      if (!app.vault.getFolderByPath(${pfad("mappe")})) await app.vault.createFolder(${pfad("mappe")});
      return true;
    `);
    await naNotiz(cdp, "plan.md", zwei(ALT, "Plan"));
    await naNotiz(cdp, "mappe/liste.md", zwei(ALT, "Liste"));
    await naPanel(cdp, { ordner: NA_DIR, feld: "", wert: "" }, ALT, NEU);
    await naVorschau(cdp);
    /** Je Notiz der Liste ihre Haken, aus dem Zustand des Fensters (die Zeilen sind eingeklappt). */
    const jeNotiz = (): Promise<Record<string, boolean[]>> => cdp.evaluate<Record<string, boolean[]>>(`
      return Object.fromEntries(app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk.vault.files.map((f) => [f.path.slice(${NA_DIR.length + 1}), [...f.selected]]));
    `);
    await cdp.evaluate(`
      const desk = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk;
      for (const p of [${pfad("plan.md")}, ${pfad("mappe/liste.md")}]) desk.toggleVaultHit(p, 1);
      return true;
    `);
    const vorUmzug = await jeNotiz();
    if (vorUmzug["plan.md"]?.join() !== "true,false" || vorUmzug["mappe/liste.md"]?.join() !== "true,false") throw new Vorbedingung(`Haken vor dem Umbenennen: ${JSON.stringify(vorUmzug)}`);
    const gleich = await cdp.evaluate<{ notiz: boolean; ordner: boolean }>(`
      const plan = app.vault.getFileByPath(${pfad("plan.md")});
      const liste = app.vault.getFileByPath(${pfad("mappe/liste.md")});
      await app.fileManager.renameFile(plan, ${pfad("ablage/umzug.md")});
      await app.fileManager.renameFile(app.vault.getFolderByPath(${pfad("mappe")}), ${pfad("register")});
      return { notiz: app.vault.getFileByPath(${pfad("ablage/umzug.md")}) === plan, ordner: app.vault.getFileByPath(${pfad("register/liste.md")}) === liste };
    `);
    await naNotiz(cdp, "ablage/umzug.md", `Neue Zeile\n${zwei(ALT, "Plan")}`);
    await naVorschau(cdp);
    const nachUmzug = await jeNotiz();
    await bild(cdp, "offen-na3");
    await naAnwenden(cdp);
    const umzug = await naRoh(cdp, "ablage/umzug.md");
    const register = await naRoh(cdp, "register/liste.md");
    record(NA3, gleich.notiz && gleich.ordner && nachUmzug["ablage/umzug.md"]?.join() === "true,false" && nachUmzug["register/liste.md"]?.join() === "true,false"
      && umzug === `Neue Zeile\n${zwei(NEU, "Plan")}` && register === zwei(NEU, "Liste"),
      `TFile bleibt: Notiz=${gleich.notiz}, Ordner=${gleich.ordner}; Haken danach ${JSON.stringify(nachUmzug)}; Texte ${JSON.stringify([umzug, register])}`);

    // NA4: die abgewaehlte Zeile wechselt die Notiz, beide Notizen liegen im Filter. Vor dem Umzug stand sie im Ziel nie, dort beginnt also nichts von selbst abgewaehlt.
    const ausnahme = `${ALT} bleibt so`;
    await cdp.evaluate(`
      for (const p of [${pfad("ablage/umzug.md")}, ${pfad("register/liste.md")}]) { const f = app.vault.getFileByPath(p); if (f) await app.vault.delete(f); }
      return true;
    `);
    await naNotiz(cdp, "quelle.md", `${ALT} in der Quelle\n${ausnahme}\nEnde der Quelle\n`);
    await naNotiz(cdp, "ziel.md", `Anfang des Ziels\n${ALT} im Ziel\n`);
    await naPanel(cdp, { ordner: NA_DIR, feld: "", wert: "" }, ALT, NEU);
    await naVorschau(cdp);
    await cdp.evaluate(`app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk.toggleVaultHit(${pfad("quelle.md")}, 1); return true;`);
    const vorSchnitt = await jeNotiz();
    if (vorSchnitt["quelle.md"]?.join() !== "true,false" || vorSchnitt["ziel.md"]?.join() !== "true") throw new Vorbedingung(`Haken vor dem Ausschneiden: ${JSON.stringify(vorSchnitt)}`);
    await naNotiz(cdp, "quelle.md", `${ALT} in der Quelle\nEnde der Quelle\n`);
    await naNotiz(cdp, "ziel.md", `Anfang des Ziels\n${ausnahme}\n${ALT} im Ziel\n`);
    await naVorschau(cdp);
    const nachSchnitt = await jeNotiz();
    await bild(cdp, "offen-na4");
    await naAnwenden(cdp);
    const quelle = await naRoh(cdp, "quelle.md");
    const ziel = await naRoh(cdp, "ziel.md");
    record(NA4, nachSchnitt["quelle.md"]?.join() === "true" && nachSchnitt["ziel.md"]?.join() === "false,true"
      && quelle === `${NEU} in der Quelle\nEnde der Quelle\n` && ziel === `Anfang des Ziels\n${ausnahme}\n${NEU} im Ziel\n`,
      `Haken danach ${JSON.stringify(nachSchnitt)}; Texte ${JSON.stringify([quelle, ziel])}`);

    // NA5: ein Treffer steht in einer offenen Aenderung. Ersetzt der Lauf darin, holt „Ablehnen“ nicht mehr den alten Text zurueck.
    const leeren = (...namen: string[]): Promise<boolean> => cdp.evaluate<boolean>(`
      for (const p of ${JSON.stringify(namen.map((n) => `${NA_DIR}/${n}`))}) { const f = app.vault.getFileByPath(p); if (f) await app.vault.delete(f); }
      return true;
    `);
    await leeren("quelle.md", "ziel.md");
    const offen = `{~~${ALT}~>${NEU}~~} mitten in einer Aenderung`;
    await pruefen("in-note");
    await naNotiz(cdp, "offen.md", `${ALT} steht frei\n${offen}\n`);
    await naPanel(cdp, { ordner: NA_DIR, feld: "", wert: "" }, ALT, NEU);
    await naVorschau(cdp);
    const beginn = await jeNotiz();
    const status5 = await cdp.evaluate<string>(`return ${DESK}.panelHost.live().status.text;`);
    await bild(cdp, "offen-na5");
    await naAnwenden(cdp);
    const offenDanach = await naRoh(cdp, "offen.md");
    record(NA5, beginn["offen.md"]?.join() === "true,false" && (status5.match(/\d+/g) ?? []).length === 3 && offenDanach === `${NEU} steht frei\n${offen}\n`,
      `Haken ${JSON.stringify(beginn)}; Meldung „${status5}“; Text ${JSON.stringify(offenDanach)}`);
    await pruefen(pruefenVorher);

    // NA6: dieselbe Regel erst an der offenen Notiz, dann im ganzen Vault, dann zurueck. Geklickt wird „Ablehnen“ an der Karte des Treffers.
    await leeren("offen.md");
    await naNotiz(cdp, "auf.md", `${ALT} erstens\n${ALT} zweitens\n${ALT} drittens\n`);
    await naNotiz(cdp, "zu.md", `${ALT} anderswo\n`);
    await naPanel(cdp, { ordner: NA_DIR, feld: "", wert: "" }, ALT, NEU);
    await dateiOeffnen(cdp, `${NA_DIR}/auf.md`);
    await click(cdp, ".transmute-scope-btn", 0);
    const inNotiz = (): Promise<boolean[]> => cdp.evaluate<boolean[]>(`return [...(${DESK}.activeVersion()?.selected ?? [])];`);
    const drei = await pollUntil<boolean>(cdp, `return ${DESK}.session().scope === "file" && ${DESK}.activeVersion()?.selected.length === 3 ? true : null;`, 10_000, 200);
    if (!drei) throw new Vorbedingung(`die offene Notiz zeigt nicht drei Treffer: ${JSON.stringify(await inNotiz())}`);
    await click(cdp, `.transmute-hits [data-id="1"] .okit-review-reject`);
    const abgewaehlt = await inNotiz();
    if (abgewaehlt.join() !== "true,false,true") throw new Vorbedingung(`Haken in der Notiz nach dem Klick: ${abgewaehlt.join()}`);
    await click(cdp, ".transmute-scope-btn", 2);
    await naVorschau(cdp);
    const imVault = await jeNotiz();
    await bild(cdp, "offen-na6");
    await cdp.evaluate(`${DESK}.toggleVaultHit(${pfad("auf.md")}, 2); return true;`);
    await click(cdp, ".transmute-scope-btn", 0);
    await pollUntil<boolean>(cdp, `return ${DESK}.session().scope === "file" && ${DESK}.activeVersion()?.pending !== true ? true : null;`, 10_000, 200);
    const zurueck = await inNotiz();
    await click(cdp, ".transmute-scope-btn", 2);
    await naVorschau(cdp);
    await naAnwenden(cdp);
    const auf = await naRoh(cdp, "auf.md");
    const zu = await naRoh(cdp, "zu.md");
    record(NA6, imVault["auf.md"]?.join() === "true,false,true" && imVault["zu.md"]?.join() === "true" && zurueck.join() === "true,false,false"
      && auf === `${NEU} erstens\n${ALT} zweitens\n${ALT} drittens\n` && zu === `${NEU} anderswo\n`,
      `Haken im Vault ${JSON.stringify(imVault)}; danach in der Notiz ${zurueck.join()} (erwartet true,false,false); Texte ${JSON.stringify([auf, zu])}`);

    // NA7: ein Treffer in einer offenen Aenderung, in der Notiz angehakt und danach in der Auswahl wieder abgewaehlt.
    await alleDialogeZu(cdp);
    await neuBeginnen(cdp);
    await leeren("auf.md", "zu.md");
    await pruefen("in-note");
    const offen7 = `${ALT} eins\n{++${ALT} drei++}\n`;
    await naNotiz(cdp, "auf.md", offen7);
    await naPanel(cdp, { ordner: NA_DIR, feld: "", wert: "" }, ALT, NEU);
    await dateiOeffnen(cdp, `${NA_DIR}/auf.md`);
    const steht = (bereich: string): Promise<unknown> => pollUntil<boolean>(cdp, `return ${DESK}.session().scope === ${JSON.stringify(bereich)} && ${DESK}.activeVersion() && ${DESK}.activeVersion().pending !== true ? true : null;`, 10_000, 200);
    const markiere = (von: number, bis: number): Promise<boolean> => cdp.evaluate<boolean>(`
      const ed = app.workspace.getLeavesOfType("markdown").find((l) => l.view.file && l.view.file.path === ${JSON.stringify(`${NA_DIR}/auf.md`)}).view.editor;
      ed.setSelection({ line: 1, ch: ${von} }, { line: 1, ch: ${bis} });
      await new Promise((r) => setTimeout(r, 500));
      return true;
    `);
    await click(cdp, ".transmute-scope-btn", 0);
    await steht("file");
    await cdp.evaluate(`${DESK}.toggle(1); await new Promise((r) => setTimeout(r, 300)); return true;`);
    const angehakt = await inNotiz();
    if (angehakt.join() !== "true,true") throw new Vorbedingung(`Haken in der Notiz nach dem Anhaken: ${angehakt.join()}`);
    await markiere(3, 3 + ALT.length);
    await click(cdp, ".transmute-scope-btn", 1);
    await steht("selection");
    const markiert = await inNotiz();
    if (markiert.length !== 1) throw new Vorbedingung(`die Auswahl zeigt ${markiert.length} Treffer statt einem`);
    if (markiert[0] === true) await cdp.evaluate(`${DESK}.toggle(0); await new Promise((r) => setTimeout(r, 300)); return true;`);
    await markiere(0, 0);
    await click(cdp, ".transmute-scope-btn", 2);
    await naVorschau(cdp);
    const vault7 = (await jeNotiz())["auf.md"] ?? [];
    await bild(cdp, "offen-na7");
    await naAnwenden(cdp);
    const text7 = await naRoh(cdp, "auf.md");
    record(NA7, vault7.join() === "true,false" && text7 === offen7.replace(ALT, NEU),
      `Haken in der Notiz ${angehakt.join()}, in der Auswahl ${markiert.join()} → abgewaehlt, im Vault ${vault7.join()} (erwartet true,false); Text ${JSON.stringify(text7)}`);
    await pruefen(pruefenVorher);
  } finally {
    await pruefen(pruefenVorher).catch(() => undefined);
    await alleDialogeZu(cdp);
    await fill(cdp, ".transmute-field-key", "").catch(() => undefined);
    await fill(cdp, ".transmute-field-value", "").catch(() => undefined);
    await fill(cdp, ".transmute-folder", ordnerVorher ?? "").catch(() => undefined);
    await neuBeginnen(cdp);
    await cdp.evaluate(`
      delete window.__naFiles;
      const dir = app.vault.getAbstractFileByPath(${JSON.stringify(NA_DIR)});
      if (dir) await app.vault.delete(dir, true);
      await new Promise((r) => setTimeout(r, 400));
      return true;
    `);
  }
}

// --- Abschnitt: unvollstaendig gemessen --------------------------------------

/** Was nicht vollstaendig gemessen wurde, darf nicht geschrieben werden.
 *
 * Das Budget wird auf **-1** gesetzt, nicht auf 0: `runRule` prueft
 * `now() - start > budgetMs`, und ueber eine kleine Notiz vergeht **keine messbare
 * Millisekunde** — mit 0 ist der Vergleich `0 > 0` und damit falsch, der Lauf zaehlt als
 * vollstaendig. Gemessen im ersten Smoke-Durchlauf 2026-08-16, wo genau diese Annahme
 * den Pruefpunkt rot machte, ohne dass am Pruefling etwas fehlte. Mit -1 greift die
 * Schranke deterministisch bei Zeile 0. (Ueber die Einstellungen ist der Wert nicht
 * erreichbar: der Setter klemmt auf mindestens 200.) */
async function abschnittUnvollstaendig(cdp: Cdp): Promise<void> {
  await setPluginSetting(cdp, PLUGIN_ID, "budgetMs", -1);
  await click(cdp, ".transmute-compute");
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 1500)); return true;");

  const zeilen = await count(cdp, ".transmute-file-row");
  const gesperrt = await prop<boolean>(cdp, ".transmute-file-check", "disabled");
  const hinweis = await exists(cdp, ".transmute-skipped-incomplete");

  if (zeilen === 0) {
    skipped("Unvollstaendig gemessene Datei ist gesperrt", "kein Treffer bei negativem Budget");
  } else {
    record(
      "Unvollstaendig gemessene Datei ist gesperrt",
      gesperrt === true,
      `disabled=${gesperrt}, Hinweiszeile=${hinweis}`,
    );
  }
  await setPluginSetting(cdp, PLUGIN_ID, "budgetMs", 2000);
}

// --- Abschnitt: Abbruch ------------------------------------------------------

/** Der Pruefpunkt, an dem `yieldToUi` haengt — und der einzige, der den Mechanismus
 *  wirklich misst statt seine Nebenwirkung.
 *
 *  **Warum nicht ueber die Uhr:** ein Lauf ueber tausend Notizen ist in ~200 ms durch,
 *  schneller als jeder Klick von aussen (erster Durchlauf 2026-08-16: der Punkt wurde
 *  dreimal uebersprungen, weil „warte 300 ms, dann klicke Abbrechen" nie einen laufenden
 *  Lauf antraf).
 *
 *  **Was stattdessen gemessen wird:** ob der Renderer waehrend des Laufs *atmet*. Der
 *  Treiber startet den Lauf und dreht daneben eine `setTimeout`-Schleife. `setTimeout`
 *  ist ein **Makrotask** — solange die Lese-Kette nur Mikrotasks erzeugt (und genau das
 *  tut `cachedRead`, wenn es aus dem Cache aufloest), kommt diese Schleife **nicht** dran.
 *  Runden > 0 waehrend des Laufs heisst also: es gibt echte Makrotask-Pausen, der Klick
 *  auf „Abbrechen" kann zugestellt werden. Runden = 0 heisst: der Knopf ist Dekoration.
 */
async function abschnittAbbruch(cdp: Cdp): Promise<void> {
  const aufbau = await langerLaufAufbauen(cdp);
  if ("gesehen" in aufbau) {
    // Der Aufbau ist gescheitert: der Gegenstand wurde nicht erreicht, das ist „nichts gemessen“ und nicht „in dieser Lage nicht anwendbar“.
    const grund = `der lange Lauf (${LANG_NOTIZEN} Notizen in ${LANG_DIR}) ist in Obsidian nicht angekommen: ${aufbau.gesehen} von ${LANG_NOTIZEN} nach der Frist`;
    unmeasured("Renderer atmet waehrend des Laufs", grund);
    unmeasured("Abbrechen beendet den Lauf", grund);
    await langerLaufAbbauen(cdp);
    return;
  }
  try {
    await abschnittAbbruchMessen(cdp, aufbau.gesamt);
  } finally {
    await cdp.evaluate("window.__tmLesenZurueck?.(); return true;").catch(() => undefined);
    await langerLaufAbbauen(cdp);
  }
}

async function abschnittAbbruchMessen(cdp: Cdp, kandidaten: number): Promise<void> {
  if (kandidaten < ABORT_MIN_KANDIDATEN) {
    skipped(
      "Renderer atmet waehrend des Laufs",
      `nur ${kandidaten} Kandidaten — zu wenig fuer eine belastbare Messung`,
    );
    skipped("Abbrechen beendet den Lauf", `nur ${kandidaten} Kandidaten — kein laufender Lauf zum Abbrechen`);
    return;
  }

  // Abschnitt Datei-Anwenden endet im Bereich „Notiz" und mit „Zuruecksetzen": das Panel hat
  // dann weder Kandidatenzeile noch Musterfeld, „Vorschau berechnen" ist nicht da. Bereich
  // „Vault" (Position 2, sprachunabhaengig) und den Handpfad wiederherstellen.
  await click(cdp, ".transmute-scope-btn", 2);
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 400)); return true;");
  await fill(cdp, ".transmute-folder", "");
  if (!(await exists(cdp, ".transmute-regex"))) await click(cdp, ".transmute-manual-link");
  // Ein teures Muster statt eines groesseren Vaults: `[a-z]` trifft in jeder Datei bis
  // zur Obergrenze und macht den Lauf sicher laenger als den Freigabe-Takt (250 ms).
  // Mit dem billigen Muster war der Lauf ueber 1057 Notizen in unter 250 ms durch —
  // dann gibt es gar kein Yield, und der Pruefpunkt haette Abwesenheit von Bedarf als
  // Defekt gemeldet.
  await fill(cdp, ".transmute-regex", "[a-z]");
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 700)); return true;");

  // Fokus ZULETZT holen, unmittelbar vor der Messung: die beiden fill()-Aufrufe darueber
  // dauern zusammen ueber eine Sekunde, und in dieser Zeit holt sich das Terminal, aus
  // dem der Treiber laeuft, den Fokus zurueck.
  // `requireVisible` WIRFT, wenn das Fenster nicht nach vorn kommt — hier ist Abbruch
  // aber die falsche Reaktion: ein nicht messbarer Punkt wird uebersprungen, nicht rot
  // gemeldet. Ein Fehlschlag heisst „konnte nicht messen", nicht „Pruefling defekt".
  // Die dritte Stufe (`setAlwaysOnTop`) hilft hier sogar besonders: sie HAELT den
  // Vordergrund, statt ihn einmal herzustellen — und genau den verliert der Treiber
  // sonst ans Terminal, aus dem er laeuft.
  try {
    await requireVisible(cdp);
  } catch (fehler) {
    const grund = `Fenster nicht nach vorn zu holen: ${(fehler as Error).message.split("\n")[0]}`;
    unmeasured("Renderer atmet waehrend des Laufs", grund);
    unmeasured("Abbrechen beendet den Lauf", grund);
    await fill(cdp, ".transmute-regex", ALT);
    await fill(cdp, ".transmute-folder", SMOKE_DIR);
    return;
  }

  const mess = await cdp.evaluate<{
    yields: number; fremdTimer: number; runden: number; abortSichtbar: boolean; dauer: number; refMs: number;
    gestartet: boolean; hidden: boolean; zeilen: number; kopf: string; vorher: string; muster: string;
  }>(`
    // Eichmessung: laeuft die Timer-Kette in diesem Fenster normal? document.hidden
    // allein reicht als Kriterium nicht — es meldete false, waehrend die Kette
    // nachweislich auf 1 Hz stand (2026-08-16).
    const ref0 = performance.now();
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 10));
    const refMs = (performance.now() - ref0) / 3;

    // Den Mechanismus DIREKT zaehlen statt seine Nebenwirkung zu erraten: yieldToUi
    // ruft die Makrotask-Pause des Kits (macrotask-pause), und die schickt je Pause eine
    // Nachricht (null) an einen MessagePort — NICHT mehr setTimeout(resolve, 0), das
    // Chromium im Hintergrund drosselt (gemessen 2026-11-18: 125 ms je Pause statt 4 ms).
    // Ueber die Nebenwirkung (laufen fremde Makrotasks?) war der Punkt dreimal falsch —
    // mal gedrosselt, mal war der Lauf zu kurz. setTimeout(…, 0) zaehlt weiter mit, aber
    // nur als Fremdzaehler: Obsidian ruft es selbst oft (402 in 2 s ohne Lauf), er darf
    // den Punkt nicht gruen machen.
    let yields = 0;
    let fremdTimer = 0;
    const orig = window.setTimeout;
    window.setTimeout = function (fn, ms, ...rest) {
      if (ms === 0) fremdTimer++;
      return orig.call(this, fn, ms, ...rest);
    };
    const origPost = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (msg, ...rest) {
      if (msg === null) yields++;
      return origPost.call(this, msg, ...rest);
    };
    const abbauen = () => { window.setTimeout = orig; MessagePort.prototype.postMessage = origPost; };

    // Der Lauf muss laenger als der Freigabe-Takt (250 ms) sein, und das darf nicht an Maschine und Last haengen (6000 Notizen waren seit Welle 42
    // mal durch, bevor die erste Abfrage kam). Jedes Lesen kostet deshalb 0,5 ms Rechenzeit: synchron, also ohne eigene Makrotask-Pause, die der
    // Punkt sonst mitzaehlte. Zurueckgebaut wird im finally von abschnittAbbruch (window.__tmLesenZurueck), denn auch der Abbrechen-Punkt braucht einen noch laufenden Lauf.
    const eigen = Object.prototype.hasOwnProperty.call(app.vault, "cachedRead");
    const lesen = app.vault.cachedRead;
    app.vault.cachedRead = function (...a) {
      const bis = performance.now() + 0.5;
      while (performance.now() < bis) {}
      return lesen.apply(this, a);
    };
    window.__tmLesenZurueck = () => { if (eigen) app.vault.cachedRead = lesen; else delete app.vault.cachedRead; delete window.__tmLesenZurueck; };

    // Lage VOR dem Klick festhalten. Ohne sie ist „kein Lauf" nicht von „nichts zu tun"
    // zu unterscheiden — und das ist genau die Verwechslung, an der dieser Pruefpunkt
    // schon dreimal gescheitert ist.
    const kandEl = document.querySelector(".transmute-candidates");
    const vorher = kandEl ? kandEl.textContent.trim() : "(keine Kandidatenzeile)";
    const musterEl = document.querySelector(".transmute-regex");
    const muster = musterEl ? musterEl.value : "(kein Musterfeld)";

    const compute = document.querySelector(".transmute-compute");
    if (!compute || compute.disabled) {
      abbauen();
      return { yields: -1, fremdTimer: 0, runden: -1, abortSichtbar: false, dauer: 0, refMs, gestartet: false, hidden: document.hidden, vorher, muster, zeilen: -1, kopf: !compute ? "Knopf fehlt" : "Knopf gesperrt" };
    }

    let runden = 0;
    let abortSichtbar = false;
    let gestartet = false;
    // Der Beobachter laeuft als Mikrotask und sieht den Start auch dann, wenn der Lauf nie freigibt: sonst waere genau der gesuchte Defekt
    // „nichts gemessen“ statt rot.
    const beobachter = new MutationObserver(() => { if (document.querySelector(".transmute-run")) { gestartet = true; beobachter.disconnect(); } });
    beobachter.observe(document.body, { childList: true, subtree: true });

    const t0 = performance.now();
    compute.click();

    // ERST BEOBACHTEN, DANN EINGREIFEN.
    //
    // Hier stand bis zum 2026-09-02 ein abbrechen.click() in derselben Schleife, und zwar
    // beim ERSTEN Sichten des Knopfes. Gemessen ueber 12.010 Notizen war der nach 10 ms da —
    // die Messung toetete den Lauf also, bevor er die erste UI-Freigabe erreichen konnte
    // (die kommt fruehestens nach 250 ms), und meldete die selbst erzeugte Kuerze
    // anschliessend als „Lauf war nach 11 ms durch". Sie hat ihre eigene Einwirkung
    // gemessen. Der Abbruch-Klick gehoert deshalb NICHT hierher, sondern in den
    // Pruefpunkt darunter, der ihn ohnehin von aussen setzt.
    //
    // Die alte Begruendung („ein Klick von aussen kommt immer zu spaet") stammt aus einer
    // Zeit mit 1.057 Notizen und billigem Muster. Mit 12.010 Notizen und [a-z] laeuft der
    // Lauf Sekunden — lange genug fuer eine CDP-Runde.
    let laeuft = false;
    while (performance.now() - t0 < 20000) {
      // Der eigene Warte-Timer laeuft ueber die UNINSTRUMENTIERTE Fassung, sonst zaehlt
      // sich die Messung selbst mit.
      await new Promise((r) => orig.call(window, r, 10));
      laeuft = !!document.querySelector(".transmute-run");
      if (laeuft) gestartet = true;
      if (document.querySelector(".okit-prompt-panel-stop:not(.is-hidden)")) abortSichtbar = true;

      // Genug gesehen: der Mechanismus hat mindestens einmal freigegeben.
      if (gestartet && yields > 0 && performance.now() - t0 > 400) break;
      // Durch, bevor eine Freigabe noetig war — dann ist der Lauf zu kurz zum Messen.
      if (gestartet && !laeuft) break;
      // Nie angelaufen.
      if (!gestartet && performance.now() - t0 > 2000) break;
      runden++;
    }
    const dauer = performance.now() - t0;
    beobachter.disconnect();
    abbauen();
    // Mitberichten, WAS gelaufen ist: ohne das ist „0 Freigaben" nicht von „gar kein
    // Lauf" zu unterscheiden.
    const kopfEl = document.querySelector(".transmute-affected");
    return {
      yields, fremdTimer, runden, abortSichtbar, dauer, refMs, gestartet, vorher, muster, hidden: document.hidden,
      zeilen: document.querySelectorAll(".transmute-file-row").length,
      kopf: kopfEl ? kopfEl.textContent.trim() : "(keine Zusammenfassung)",
    };
  `);

  if (mess.yields === -1) {
    unmeasured("Renderer atmet waehrend des Laufs", `Vorschau-Knopf war nicht bedienbar (${mess.kopf}; Muster „${mess.muster}"; Kandidaten: ${mess.vorher})`);
    await fill(cdp, ".transmute-regex", ALT);
    await fill(cdp, ".transmute-folder", SMOKE_DIR);
    return;
  }
  // Was gelaufen ist, gehoert IN die Uebersprungen-Meldung. Ohne Zeilen und
  // Zusammenfassung ist „zu kurz" nicht von „hat nichts getan" zu unterscheiden — und
  // genau diese Verwechslung hat den Punkt am 2026-09-02 stillgelegt.
  const lage = `vor dem Klick: „${mess.vorher}", Muster „${mess.muster}" — danach ${mess.zeilen} Dateizeilen,`
    + ` „${mess.kopf}"; ${mess.yields} UI-Freigaben (Makrotask-Nachrichten) und ${mess.fremdTimer} setTimeout(0) anderer Herkunft in ${Math.round(mess.dauer)} ms,`
    + ` Fremdrunden ${mess.runden}, gestartet=${mess.gestartet}, abortSichtbar=${mess.abortSichtbar},`
    + ` Eichung ${Math.round(mess.refMs)} ms`;
  if (!mess.gestartet) {
    unmeasured(
      "Renderer atmet waehrend des Laufs",
      `Lauf ist in 2 s nicht angelaufen — der Vorschau-Klick hat keinen Lauf ausgeloest (${lage})`,
    );
  } else if (mess.dauer < 250) {
    skipped(
      "Renderer atmet waehrend des Laufs",
      `Lauf war nach ${Math.round(mess.dauer)} ms durch — unter dem Freigabe-Takt von 250 ms (${lage})`,
    );
  } else {
    // Bewertet wird der MECHANISMUS (gibt der Lauf die Oberflaeche frei?), nicht ob der
    // Messfaden zufaellig drankam — das ist eine Eigenschaft der Messung, nicht des
    // Prueflings.
    record(
      "Renderer atmet waehrend des Laufs",
      mess.yields > 0,
      `${mess.yields} UI-Freigaben in ${Math.round(mess.dauer)} ms, Abbrechen sichtbar=${mess.abortSichtbar}`
        + ` (Eichung ${Math.round(mess.refMs)} ms, hidden=${mess.hidden}, Fremdrunden ${mess.runden},`
        + ` Ergebnis: ${mess.zeilen} Dateizeilen, „${mess.kopf}")`,
    );
  }

  // Und der Klick muss den Lauf auch wirklich beenden.
  const laeuftNoch = await exists(cdp, ".okit-prompt-panel-stop:not(.is-hidden)");
  if (laeuftNoch) {
    const start = Date.now();
    await click(cdp, ".okit-prompt-panel-stop:not(.is-hidden)");
    const weg = await pollUntil<boolean>(
      cdp,
      `return document.querySelector(".transmute-run") ? null : true;`,
      8_000,
      200,
    );
    record(
      "Abbrechen beendet den Lauf",
      weg === true && Date.now() - start < 5_000,
      `Lauf endete ${Date.now() - start} ms nach dem Klick`,
    );
  } else {
    skipped("Abbrechen beendet den Lauf", "Lauf war beim Klick bereits fertig");
  }

  await fill(cdp, ".transmute-regex", ALT);
  await fill(cdp, ".transmute-folder", SMOKE_DIR);
}

// --- Abschnitt: Auftrags-Fenster (Runde B) -----------------------------------

const LANG_PFAD = `${SMOKE_DIR}/notiz-lang.md`;
const LANG_TEXT = Array.from({ length: 220 }, (_, i) => (i === 150 || i === 160 ? `Zeile ${i} mit ${ALT} darin.` : `Zeile ${i} ohne Treffer.`)).join("\n") + "\n";
const EDITOR = (pfad: string): string => `app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.path === ${JSON.stringify(pfad)}).view.editor`;
const STATUSLEISTE = `[...document.querySelectorAll(".status-bar .okit-prompt-panel-statusbar")].filter((e) => getComputedStyle(e).display !== "none" && e.textContent.trim() !== "").map((e) => e.textContent.trim())`;

async function langeSzene(cdp: Cdp, bereich: 0 | 1, text: string = LANG_TEXT, zeile = 150): Promise<void> {
  await alleDialogeZu(cdp);
  await neuBeginnen(cdp);
  await cdp.evaluate(`
    const p = ${JSON.stringify(LANG_PFAD)};
    const f = app.vault.getAbstractFileByPath(p);
    if (f) await app.vault.modify(f, ${JSON.stringify(text)}); else await app.vault.create(p, ${JSON.stringify(text)});
    return true;
  `);
  await closeExtraLeaves(cdp);
  await dateiOeffnen(cdp, LANG_PFAD);
  await panelOeffnen(cdp);
  await cdp.evaluate(`
    const leaf = app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.path === ${JSON.stringify(LANG_PFAD)});
    app.workspace.setActiveLeaf(leaf, { focus: true });
    const ed = leaf.view.editor;
    ed.setValue(${JSON.stringify(text)});
    await new Promise((r) => setTimeout(r, 300));
    if (${bereich} === 1) ed.setSelection({ line: ${zeile}, ch: 0 }, { line: ${zeile + 1}, ch: 0 }); else ed.setCursor({ line: ${zeile}, ch: 3 });
    ed.scrollIntoView({ from: { line: ${zeile}, ch: 0 }, to: { line: ${zeile}, ch: 0 } }, true);
    await new Promise((r) => setTimeout(r, 400));
    return true;
  `);
  await click(cdp, ".transmute-scope-btn", bereich);
  if (!(await click(cdp, ".transmute-manual-link"))) throw new Vorbedingung("Knopf „oder Regex selbst schreiben“ nicht gefunden");
  await fill(cdp, ".transmute-regex", ALT);
  await fill(cdp, ".transmute-replacement-input", NEU);
  await cdp.evaluate("await new Promise((r) => setTimeout(r, 700)); return true;");
}

async function abschnittFenster(cdp: Cdp): Promise<void> {
  const [AF1, AF2, AF3, AF4, AF5, AF6, AF7, AF8] = ABSCHNITTE.Fenster as [string, string, string, string, string, string, string, string];
  type Stand = { text: string; cursor: { line: number; ch: number }; top: number };
  const stand = (): Promise<Stand> => cdp.evaluate<Stand>(`const ed = ${EDITOR(LANG_PFAD)}; return { text: ed.getValue(), cursor: ed.getCursor(), top: ed.getScrollInfo().top };`);

  await langeSzene(cdp, 0);
  const v1 = await stand();
  await anwendenKlicken(cdp);
  const d1 = await pruefDialogBestaetigen(cdp);
  const n1 = await stand();
  await cmdZ(cdp, LANG_PFAD);
  const z1 = await stand();
  record(AF1, d1 && n1.text === LANG_TEXT.split(ALT).join(NEU) && n1.cursor.line === v1.cursor.line && n1.cursor.ch === v1.cursor.ch && v1.top > 500 && Math.abs(n1.top - v1.top) <= 4 && z1.text === LANG_TEXT,
    `Dialog=${d1}, ersetzt=${n1.text === LANG_TEXT.split(ALT).join(NEU)}, Cursor ${v1.cursor.line}:${v1.cursor.ch} → ${n1.cursor.line}:${n1.cursor.ch}, Rollstand ${v1.top} → ${n1.top}, ein Cmd+Z → Vorzustand=${z1.text === LANG_TEXT} (Cursor ${z1.cursor.line}:${z1.cursor.ch}, Rollstand ${z1.top})`);

  await langeSzene(cdp, 1);
  const v2 = await stand();
  await anwendenKlicken(cdp);
  const d2 = await pruefDialogBestaetigen(cdp);
  const n2 = await stand();
  await cmdZ(cdp, LANG_PFAD);
  const z2 = await stand();
  const erwartet2 = LANG_TEXT.replace(`Zeile 150 mit ${ALT}`, `Zeile 150 mit ${NEU}`);
  record(AF2, d2 && n2.text === erwartet2 && v2.top > 500 && Math.abs(n2.top - v2.top) <= 4 && z2.text === LANG_TEXT,
    `Dialog=${d2}, nur Zeile 150 ersetzt=${n2.text === erwartet2}, Cursor ${v2.cursor.line}:${v2.cursor.ch} → ${n2.cursor.line}:${n2.cursor.ch}, Rollstand ${v2.top} → ${n2.top}, ein Cmd+Z → Vorzustand=${z2.text === LANG_TEXT}`);

  const MODELL = "stub-modell";
  const REGEL = JSON.stringify({ regex: "foo", flags: "g", replacement: "bar", explanation: "Ersetzt foo durch bar, ausfuehrlich erklaert, damit die Antwort in vielen Stuecken ankommt." });
  const vor = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.endpoints;`);
  const PD = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk`;
  const starten = (): Promise<unknown> => cdp.evaluate(`await window.__tm.generate("Smoke: ersetze foo", "foo bar"); return true;`);
  const fertig = (ms = 20_000): Promise<string | null> => pollUntil<string>(cdp, `const st = window.__tm.state(); return st.phase === "preview" ? st.versions[st.active].rule.regex : st.phase === "error" ? "FEHLER " + st.error : null;`, ms, 200);

  const langsam = await startLlmStub({ models: [MODELL], antwort: () => ({ text: REGEL, laenge: 4, takt: 200, model: MODELL }) });
  try {
    await endpunktSetzen(cdp, langsam.url, MODELL);
    await panelOeffnen(cdp);
    await starten();
    const lesen = `const e = document.querySelector(".okit-prompt-panel-stream .okit-stream-body"); return e && e.textContent.length > 5 ? e.textContent.length : null;`;
    const l1 = await pollUntil<number>(cdp, lesen, 8_000, 100);
    await cdp.evaluate("await new Promise((r) => setTimeout(r, 1000)); return true;");
    const l2 = await pollUntil<number>(cdp, lesen, 1_000, 100);
    await bild(cdp, "fenster-lauf");
    const stop = await click(cdp, ".okit-prompt-panel-stop:not(.is-hidden)");
    const ruhig = await pollUntil<boolean>(cdp, `return ${PD}.panelHost.busy() ? null : true;`, 4_000, 100);
    await new Promise((r) => setTimeout(r, 500));
    const nach = await cdp.evaluate<{ runden: number; notiz: string }>(`return { runden: ${PD}.session().rounds.rounds.length, notiz: await app.vault.read(app.vault.getAbstractFileByPath(${JSON.stringify(`${SMOKE_DIR}/notiz-modell.md`)})) };`);
    record(AF3, (l1 ?? 0) > 5 && (l2 ?? 0) > (l1 ?? 0) && stop && ruhig === true && nach.runden === 0 && nach.notiz === "foo bar" && langsam.zaehler().clientGeschlossen >= 1,
      `Antwort ${l1} → ${l2} Zeichen, Stop geklickt=${stop}, Lauf zu Ende=${ruhig === true}, Runden ${nach.runden}, Notiz „${nach.notiz}“, Stub: vom Client geschlossen ${langsam.zaehler().clientGeschlossen}`);
  } finally {
    await langsam.stop().catch(() => undefined);
  }

  const ohneCors = await startLlmStub({ models: [MODELL], cors: false, antwort: () => ({ text: REGEL, model: MODELL }) });
  try {
    await endpunktSetzen(cdp, ohneCors.url, MODELL);
    await panelOeffnen(cdp);
    await starten();
    const regel = await fertig();
    const anfragen = ohneCors.anfragen().filter((a) => a.route === "chat");
    record(AF4, regel === "foo" && anfragen.length >= 1, `Ergebnis „${regel}“, Chat-Anfragen am Stub ${anfragen.length}, stream je Anfrage ${JSON.stringify(anfragen.map((a) => a.stream))}`);
  } finally {
    await ohneCors.stop().catch(() => undefined);
  }

  const wartend = await startLlmStub({ models: [MODELL], antwort: () => ({ text: REGEL, verzoegerungMs: 3000, model: MODELL }) });
  try {
    await endpunktSetzen(cdp, wartend.url, MODELL);
    await panelOeffnen(cdp);
    await starten();
    await cdp.evaluate(`for (const l of app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})) l.detach(); await new Promise((r) => setTimeout(r, 400)); return true;`);
    const imLauf = await cdp.evaluate<{ busy: boolean; leiste: string[] }>(`return { busy: ${PD}.panelHost.busy(), leiste: ${STATUSLEISTE} };`);
    await bild(cdp, "fenster-statusleiste");
    const regel = await fertig();
    const danach = await cdp.evaluate<string[]>(`await new Promise((r) => setTimeout(r, 300)); return ${STATUSLEISTE};`);
    const geklickt = await click(cdp, ".status-bar .okit-prompt-panel-statusbar");
    await cdp.evaluate("await new Promise((r) => setTimeout(r, 800)); return true;");
    const offen = await cdp.evaluate<{ blaetter: number; regex: string | null }>(`return { blaetter: app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)}).length, regex: document.querySelector(".transmute-regex")?.value ?? null };`);
    record(AF5, imLauf.busy && imLauf.leiste.length === 1 && regel === "foo" && danach.length === 1 && geklickt && offen.blaetter === 1 && offen.regex === "foo",
      `ohne Panel: Lauf aktiv=${imLauf.busy}, Leiste ${JSON.stringify(imLauf.leiste)}; Ende „${regel}“, Leiste ${JSON.stringify(danach)}; Klick=${geklickt} → ${offen.blaetter} Blatt, Muster „${offen.regex}“`);

    await cdp.evaluate(`const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]; p.settings.showStatusBar = false; p.setStatusBar(false); await p.saveSettings(); return true;`);
    await starten();
    await cdp.evaluate(`for (const l of app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})) l.detach(); await new Promise((r) => setTimeout(r, 400)); return true;`);
    const aus = await cdp.evaluate<{ busy: boolean; leiste: string[] }>(`return { busy: ${PD}.panelHost.busy(), leiste: ${STATUSLEISTE} };`);
    await fertig();
    record(AF6, aus.busy && aus.leiste.length === 0, `Lauf aktiv=${aus.busy}, Leiste ${JSON.stringify(aus.leiste)}`);
  } finally {
    await wartend.stop().catch(() => undefined);
    await cdp.evaluate(`const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]; p.settings.showStatusBar = true; p.setStatusBar(true); await p.saveSettings(); return true;`).catch(() => undefined);
  }

  // Qwen: „aus“ ist moeglich (gpt-oss lehnt das Abschalten ab, dann meldet der Befehl es nur).
  const denk = await startLlmStub({ models: ["qwen3-8b"], kontext: { geladen: 4096 }, standard: { text: "{}" } });
  try {
    const da = await denkPanel(cdp, denk.url, "qwen3-8b");
    const a = await denkStufe(cdp);
    await befehl(cdp, "toggle-thinking");
    await new Promise((r) => setTimeout(r, 700));
    const b = await denkStufe(cdp);
    const anzeige = (await denkLese(cdp)).wert;
    await befehl(cdp, "toggle-thinking");
    await new Promise((r) => setTimeout(r, 700));
    const c = await denkStufe(cdp);
    record(AF7, da && a === "off" && b !== "off" && anzeige === b && c === "off", `Stufe ${a} → ${b} (Anzeige ${anzeige}) → ${c}; Notices: „${(await notices(cdp)).slice(0, 120)}“`);
  } finally {
    await denk.stop().catch(() => undefined);
    await endpunktZurueck(cdp, vor);
  }

  // AF8: dreimal dieselbe Zeile, markiert ist die mittlere. Faellt die erste weg, steht am alten Platz der mittleren die dritte.
  const dreimal = ["Kopf", "- oben", `- ${ALT}`, "- Mitte", `- ${ALT}`, "- unten", `- ${ALT}`, "Fuss", ""];
  const ohneErste = dreimal.filter((_, i) => i !== 1 && i !== 2);
  await langeSzene(cdp, 1, dreimal.join("\n"), 4);
  const TREFFER = `(${PD}.session().rounds.rounds.at(-1)?.hits.length ?? 0)`;
  if (!(await pollUntil<boolean>(cdp, `return ${TREFFER} === 1 ? true : null;`, 5_000, 200))) {
    throw new Vorbedingung(`die Auswahl zeigt ${await cdp.evaluate<number>(`return ${TREFFER};`)} Treffer statt einem`);
  }
  await cdp.evaluate(`
    const ed = ${EDITOR(LANG_PFAD)};
    ed.replaceRange("", { line: 1, ch: 0 }, { line: 3, ch: 0 });
    await new Promise((r) => setTimeout(r, 600));
    return true;
  `);
  await anwendenKlicken(cdp);
  const d8 = await pruefDialogBestaetigen(cdp);
  const n8 = await stand();
  const gemeint = ohneErste.map((z, i) => (i === 2 ? `- ${NEU}` : z)).join("\n");
  const ausgang = n8.text === gemeint ? "die markierte ersetzt" : n8.text === ohneErste.join("\n") ? "nichts geschrieben" : "FALSCHE STELLE";
  // „Nichts geschrieben“ zaehlt nur mit der Bitte, neu zu markieren: Ohne sie waere auch ein Knopf ohne Wirkung gruen.
  const bitte = await cdp.evaluate<boolean>(`return [...document.querySelectorAll('.workspace-leaf-content[data-type="${VIEW_TYPE}"], .notice')].some((e) => /Select it again/.test(e.textContent ?? ""));`);
  await bild(cdp, "fenster-af8");
  record(AF8, ausgang === "die markierte ersetzt" || (ausgang === "nichts geschrieben" && bitte), `${ausgang}, Bitte zum Neumarkieren=${bitte}, Dialog=${d8}, Text ${JSON.stringify(n8.text)}`);
}

// --- Abschnitt: Einstellungs-Setter ------------------------------------------

/** Die Stelle, an der 0.5.0 fast danebengelegen haette: der Setter des
 *  Einstellungs-Tabs las die neue Bereichs-Variante nicht zurueck und haette sie
 *  still auf „Ganze Notiz" gesetzt. Typecheck und 401 Tests waren dabei gruen. */
async function abschnittSetter(cdp: Cdp): Promise<void> {
  const ergebnis = await cdp.evaluate<string | null>(`
    // Plugin-Tabs liegen in pluginTabs, nicht in settingTabs — dort stehen nur die Kern-Tabs.
    const alle = [...(app.setting?.settingTabs ?? []), ...(app.setting?.pluginTabs ?? [])];
    const tab = alle.find((t) => t.id === ${JSON.stringify(PLUGIN_ID)});
    if (!tab || typeof tab.setControlValue !== "function") return null;
    tab.setControlValue("defaultScope", "vault");
    await new Promise((r) => setTimeout(r, 300));
    return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.defaultScope;
  `);
  if (ergebnis === null) {
    unmeasured("Bereich „Vault\" ueberlebt den Einstellungs-Setter", "Settings-Tab nicht greifbar");
    return;
  }
  record(
    "Bereich „Vault\" ueberlebt den Einstellungs-Setter",
    ergebnis === "vault",
    `gespeichert: „${ergebnis}"`,
  );

  // Und ueberlebt er auch das Neuladen? Das prueft den Lade-Pfad (mergeSettings).
  // Vorher die offene Runde der Vorgaenger-Abschnitte verwerfen: mit ihr fragt das Fenster beim Entladen „unapplied round(s) will be lost“, der Dialog bliebe bis zum Laufende
  // ueber dem Panel liegen (P1–P2c nichts gemessen, MZ2 ohne Fokus; benannt 2026-12-10).
  const nachReload = await cdp.evaluate<string>(`
    app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk.panelHost.startNew();
    await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)});
    await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)});
    await new Promise((r) => setTimeout(r, 800));
    return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.defaultScope;
  `);
  record(
    "Bereich „Vault\" ueberlebt das Neuladen des Plugins",
    nachReload === "vault",
    `nach Reload: „${nachReload}"`,
  );

  // Die Einstellung zu pruefen ist die STRUKTURELLE Haelfte — sie kann gruen sein, waehrend
  // die Sache falsch ist. Genau das war sie: `onOpen` rief `refreshCandidates()` nicht, der
  // gespeicherte Bereich „Vault" wurde also korrekt geladen und das Panel behauptete
  // trotzdem „Keine Notiz passt zu diesem Bereich" fuer den ganzen Vault (2026-09-02).
  // Deshalb hier die WIRKUNG: nach dem Reload muss eine Zahl dastehen, kein Leer-Text.
  const kandidatenzeile = await pollUntil<string>(
    cdp,
    `
      for (const l of app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})) l.detach();
      await app.workspace.getRightLeaf(false).setViewState({ type: ${JSON.stringify(VIEW_TYPE)}, active: true });
      await new Promise((r) => setTimeout(r, 600));
      const el = document.querySelector(".transmute-candidates");
      return el ? el.textContent.trim() : null;
    `,
    15_000,
    1_000,
  );
  const zahl = /\d/.test(kandidatenzeile ?? "");
  record(
    "Frisch geoeffnetes Panel kennt die Kandidaten sofort",
    zahl,
    `Kandidatenzeile: „${kandidatenzeile ?? "(keine)"}"`,
  );
}

// --- Abschnitt: llm-lab --------------------------------------------------------

/**
 * Ein eigener HTTP-Server statt des konfigurierten Endpunkts — derselbe Grund wie bei
 * koda-agent Punkt 40/41: ein Smoke, der an einem echten Modell haengt, misst das Modell
 * mit statt die Meldestrecke. `requestUrl` (Transport der Verbindung: `requestUrlTransport` aus dem Kit)
 * umgeht CORS — die OPTIONS/CORS-Antwort ist trotzdem eingebaut (REGISTRY GUI-Smoke-Zeile,
 * Befund koda), defensiv fuer den Fall, dass der Renderer den Request je ueber `fetch`
 * schickt statt ueber `requestUrl`.
 */
async function startFakeEndpoint(
  draft: { regex: string; flags: string; replacement: string; explanation: string },
  opts: { echoPlaceholder?: boolean } = {},
): Promise<{ url: string; close: () => Promise<void>; chatCalls: () => number; lastModel: () => string; lastBody: () => string; lastAuth: () => string }> {
  // Der zentrale Stub (Welle 20): `stream:false` bekommt JSON, die Pfade sind streng (alles
  // ausser GET /v1/models und POST /v1/chat/completions ist 404 — der alte Server antwortete auf
  // jeden fremden Pfad mit 200 {"ok":true}).
  const stub = await startLlmStub({
    models: ["smoke-model"],
    antwort: (anfrage) => {
      // Schwaerzung: das Modell sieht Platzhalter `[redacted-<art>-<n>]`; spiegelt es einen in `regex`
      // zurueck, muss das Plugin das Original sehen (umkehrbar).
      const platzhalter = opts.echoPlaceholder === true ? /\[redacted-[a-z-]+-\d+\]/.exec(anfrage.body)?.[0] : undefined;
      return { text: JSON.stringify(platzhalter !== undefined ? { ...draft, regex: platzhalter } : draft) };
    },
  });
  return {
    url: stub.url,
    // Mit Frist: laeuft sie ab, ist der Abschnitt „nichts gemessen“ (Vorbedingung), kein stilles
    // Haengen (Verdacht fuer „Smoke haengt nach M3“).
    close: async () => {
      let timer: NodeJS.Timeout | undefined;
      const frist = new Promise<"frist">((resolve) => { timer = setTimeout(() => { resolve("frist"); }, STUB_CLOSE_FRIST_MS); });
      const zu = stub.stop().then(() => "zu" as const);
      const ende = await Promise.race([zu, frist]);
      clearTimeout(timer);
      if (ende === "frist") throw new Vorbedingung(`Stub-Server schloss nicht binnen ${STUB_CLOSE_FRIST_MS} ms`);
    },
    chatCalls: () => stub.zaehler().chat,
    // Modell mitschneiden: ein Lauf „ging durch" belegt nicht, WELCHES Modell ankam.
    lastModel: () => {
      const letzte = stub.letzte("chat");
      if (!letzte) return "";
      return letzte.json === null ? "?" : String((letzte.json as { model?: unknown }).model ?? "");
    },
    lastBody: () => stub.letzte("chat")?.body ?? "",
    lastAuth: () => String(stub.letzte("chat")?.header.authorization ?? ""),
  };
}

/**
 * llm-lab-Meldestrecke (Konsumenten-Seite) — Task „llm-lab als Konsument anschliessen".
 * Echter Roundtrip: `TransmuteSession.generate()` gegen den Stub-Endpunkt oben, mit
 * eingehaengtem llm-lab-Stub. Geprueft wird NICHT, ob ein echtes llm-lab die Zeile
 * speichert (das ist dessen Smoke) — nur, dass transmute ueberhaupt meldet und mit
 * welchen Feldern (feature, turnId, promptTemplate, Nachrichten nur system/user/assistant).
 *
 * Ein Stub statt eines echten Lab, aus demselben Grund wie in koda-agents Treiber: die
 * Zusage ist "wir rufen readLabApi(app)?.log(...) mit diesen Feldern", nicht "das Lab
 * verhaelt sich richtig".
 */
async function abschnittLlmLab(cdp: Cdp): Promise<void> {
  const labVorher = await cdp.evaluate<boolean>(`return !!app.plugins.plugins["llm-lab"];`);
  if (labVorher) {
    unmeasured(
      ABSCHNITTE["llm-lab"]![0]!,
      "ein llm-lab-Eintrag existiert bereits (echtes Plugin oder Rest eines abgebrochenen Laufs); Stub wuerde ihn ueberschreiben",
    );
    return;
  }

  const fake = await startFakeEndpoint({ regex: "foo", flags: "", replacement: "bar", explanation: "e" });
  const vorEndpoints = await cdp.evaluate<unknown>(
    `return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.endpoints;`,
  );
  try {
    await cdp.evaluate(`
      window.__transmuteLabSeen = [];
      app.plugins.plugins["llm-lab"] = {
        __transmuteSmokeStub: true,
        api: {
          // Die Version kommt aus dem Client, den der Stub prueft — eine eigene Zahl altert mit ihm (Lesson 2026-09-25).
          apiVersion: ${LAB_API_VERSION},
          status: () => ({ apiVersion: ${LAB_API_VERSION}, recording: true }),
          log: (input) => { window.__transmuteLabSeen.push(input); return "smoke-" + window.__transmuteLabSeen.length; },
        },
      };
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = [{ url: ${JSON.stringify(fake.url)} }];
      await p.saveSettings();
      // Die Verbindung merkt sich die Aufloesung des lokalen Endpunkts bis invalidate(). Hat ein
      // frueherer Abschnitt (Modell-Liste laden, Settings-Tab) bereits aufgeloest — z. B. auf den
      // echten Default ":1234" —, wuerde dieser Merker den Stub-Endpunkt sonst stillschweigend
      // ignorieren und die Anfrage ginge an einen echten, moeglicherweise langsamen/inkompatiblen
      // Server: „generating" haengt dann unbegrenzt, ohne dass der Stub je einen Request sieht
      // (gemessen an genau diesem Punkt, Welle 7).
      p.llm.invalidate();
      // Direkter Aufruf der Sitzung — derselbe Pfad, den der Generieren-Knopf im Panel
      // ausloest (view.ts::generate() ruft nichts anderes). Kein DOM-Umweg noetig: eine
      // turnId misst der Port, keine Tastatureingabe.
      await window.__tm.generate("Smoke-Test: ersetze foo", "foo bar");
      return true;
    `);

    const gemeldet = await pollUntil<{
      feature: string; model: string; endpointUrl: string; content: string;
      latencyMs: number; turnId: string; promptTemplate: string;
      messages: { role: string; content: string }[];
    }>(
      cdp,
      `
        const seen = window.__transmuteLabSeen || [];
        return seen.length > 0 ? seen[0] : null;
      `,
      15_000,
    );
    const ok =
      gemeldet !== null
      && gemeldet.feature === "rule:apply"
      && gemeldet.endpointUrl === fake.url
      && gemeldet.latencyMs >= 0
      && typeof gemeldet.turnId === "string" && gemeldet.turnId !== ""
      && gemeldet.promptTemplate !== ""
      && Array.isArray(gemeldet.messages)
      && gemeldet.messages.some((m) => m.role === "user" && m.content.includes("Smoke-Test"))
      && !gemeldet.messages.some((m) => (m as { role: string }).role !== "system" && (m as { role: string }).role !== "user" && (m as { role: string }).role !== "assistant");
    const detail = gemeldet
      ? `feature „${gemeldet.feature}“ · model „${gemeldet.model}“ · turnId ${gemeldet.turnId.slice(0, 12)}… · `
        + `promptTemplate ${gemeldet.promptTemplate.length} Z. · Nachrichten ${gemeldet.messages.length} (nur system/user/assistant)`
      : "kein log()-Aufruf innerhalb 15s";
    record("llm-lab-Meldestrecke (Konsumenten-Seite): feature/turnId/promptTemplate/Nachrichten korrekt gemeldet", ok, detail);
  } finally {
    await fake.close();
    await cdp.evaluate(`
      delete app.plugins.plugins["llm-lab"];
      delete window.__transmuteLabSeen;
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vorEndpoints)};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `).catch(() => undefined);
  }
}

// --- Abschnitt: Gemma-Kanal (Welle 23) -------------------------------------------

/** G1 — gemma-4 auf LM Studio ignoriert „none“ und schreibt sein Denken OHNE Oeffner in den Antworttext, beendet es mit `<channel|>`
 *  (gemessen 2026-10-14). Transmute fragt mit Strom und liest die Regel als JSON aus dem Antworttext; ohne den Kanal-Leser im
 *  Chat-Client (Kit 0.60.3) steht das Denken vor dem JSON, und die Regel scheitert. Der Stub spielt das Format nach.
 *  Auf dem Stand vor der Hebung ist dieser Punkt rot — die Gegenprobe: das Denken enthaelt einen verworfenen JSON-Entwurf, den ein Leser ohne Kanal-Erkennung als Regel nimmt. */
async function abschnittGemma(cdp: Cdp): Promise<void> {
  const NAME = ABSCHNITTE.Gemma![0]!;
  const MODELL = "google/gemma-4-e4b";
  const DENKEN = "The user wants me to replace foo with bar.\nA first draft: {\"regex\":\"fo+\",\"flags\":\"\",\"replacement\":\"baz\",\"explanation\":\"draft\"}\nNo, that is too broad. I will write the final rule as JSON.";
  const draft = { regex: "foo", flags: "", replacement: "bar", explanation: "e" };
  const stub = await startLlmStub({ models: [MODELL], antwort: () => ({ text: `${DENKEN}<channel|>${JSON.stringify(draft)}`, model: MODELL }) });
  const vor = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.endpoints;`);
  try {
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = [{ url: ${JSON.stringify(stub.url)}, model: ${JSON.stringify(MODELL)} }];
      await p.saveSettings();
      p.llm.invalidate();
      await p.llm.resolve({ force: true });
      await window.__tm.generate("Smoke: ersetze foo", "foo bar");
      return true;
    `);
    const fertig = await pollUntil<{ phase: string; regex: string | null; fehler: string }>(
      cdp,
      `
        const st = window.__tm.state();
        if (st.phase === "preview") return { phase: st.phase, regex: st.versions[st.active].rule.regex, fehler: "" };
        if (st.phase === "error") return { phase: st.phase, regex: null, fehler: String(st.error ?? st.message ?? "").slice(0, 120) };
        return null;
      `,
      15_000,
    );
    record(NAME, fertig !== null && fertig.phase === "preview" && fertig.regex === "foo",
      fertig === null ? "keine Antwort innerhalb 15s" : `Phase ${fertig.phase}, Regel „${fertig.regex ?? "(Fehler)"}“${fertig.fehler !== "" ? ` · ${fertig.fehler}` : ""}`);
  } finally {
    await stub.stop().catch(() => undefined);
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vor)};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `).catch(() => undefined);
  }
}

// --- Abschnitt: Linkschutz (Welle 28) ---------------------------------------------

/** LK1: Denktext des Modells (Gemma-Stub: vor `<channel|>`) steht seit Runde B im Gedankenblock des Kits als REINER Text (`pre.setText`): Links und Bilder darin werden nie zu Elementen.
 *  Gegenprobe: dieselbe Zeichenfolge per `innerHTML` ausserhalb des Fensters erzeugt Anker und Bild. */
async function abschnittLinkschutz(cdp: Cdp): Promise<void> {
  const NAME = ABSCHNITTE.Linkschutz![0]!;
  const MODELL = "google/gemma-4-e4b";
  const DENKEN = 'Ich pruefe [gekappt](javascript:alert(1)) und ![bild](https://example.invalid/x.png) <img src="https://example.invalid/y.png"> und rechne dann.';
  const draft = { regex: "foo", flags: "", replacement: "bar", explanation: "e" };
  const stub = await startLlmStub({ models: [MODELL], antwort: () => ({ text: `${DENKEN}<channel|>${JSON.stringify(draft)}`, model: MODELL }) });
  const vor = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.endpoints;`);
  try {
    await endpunktSetzen(cdp, stub.url, MODELL);
    await panelOeffnen(cdp);
    await cdp.evaluate(`await window.__tm.generate("Smoke: ersetze foo", "foo bar"); return true;`);
    const roh = await pollUntil<string>(cdp, `
      const st = window.__tm.state();
      if (st.phase === "error") return JSON.stringify({ fehler: String(st.error).slice(0, 120) });
      const pre = document.querySelector(".okit-prompt-panel .okit-stream-reasoning pre");
      if (st.phase !== "preview" || !pre || !pre.textContent) return null;
      const strom = document.querySelector(".okit-prompt-panel-stream");
      const probe = document.createElement("div");
      probe.innerHTML = ${JSON.stringify(DENKEN)};
      return JSON.stringify({ text: pre.textContent, elemente: strom.querySelectorAll("a, img, iframe").length, gegen: probe.querySelectorAll("img").length });
    `, 15_000);
    if (roh === null) { unmeasured(NAME, "der Denktext kam nicht im Gedankenblock des Rahmens an"); return; }
    const d = JSON.parse(roh) as { fehler?: string; text?: string; elemente?: number; gegen?: number };
    if (d.fehler !== undefined) { unmeasured(NAME, `Lauf endete im Fehler: ${d.fehler}`); return; }
    record(NAME, (d.text ?? "").includes("[gekappt](javascript:alert(1))") && (d.text ?? "").includes("<img") && d.elemente === 0 && (d.gegen ?? 0) > 0,
      `Denktext als Text=${(d.text ?? "").includes("<img")}, Elemente (a/img/iframe) im Antwortbereich ${d.elemente} (erwartet 0), Gegenprobe innerHTML ${d.gegen} Bild(er)`);
  } finally {
    await stub.stop().catch(() => undefined);
    await endpunktZurueck(cdp, vor);
  }
}

/** LK2: Eine unbrauchbare Modellantwort voller HTML steht als Rohtext im Antwortbereich des Rahmens: kein Element, kein Handler. Gegenprobe wie LK1. */
async function abschnittLinkschutzHaertung(cdp: Cdp): Promise<void> {
  const NAME = ABSCHNITTE.Linkschutz![1]!;
  const MODELL = "stub-modell";
  const HTML = '<a href="https://example.org/ok" onclick="window.__trOnMarker = 1">h-ok</a><img src="https://example.invalid/z.png" onerror="window.__trOnMarker = 1"><form action="https://example.invalid/f"><button formaction="https://example.invalid/g">x</button></form>';
  const stub = await startLlmStub({ models: [MODELL], antwort: () => ({ text: HTML, model: MODELL }) });
  const vor = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.endpoints;`);
  try {
    await endpunktSetzen(cdp, stub.url, MODELL);
    await panelOeffnen(cdp);
    await cdp.evaluate(`delete window.__trOnMarker; await window.__tm.generate("Smoke: ersetze foo", "foo bar"); return true;`);
    const roh = await pollUntil<string>(cdp, `
      const st = window.__tm.state();
      if (st.phase !== "error") return null;
      await new Promise((r) => setTimeout(r, 800));
      const strom = document.querySelector(".okit-prompt-panel-stream");
      const probe = document.createElement("div");
      probe.innerHTML = ${JSON.stringify(HTML)};
      return JSON.stringify({ text: strom?.textContent ?? "", elemente: strom ? strom.querySelectorAll("a, img, form, iframe, [formaction]").length : -1, marker: window.__trOnMarker ?? null, gegen: probe.querySelectorAll("a, img, form").length });
    `, 20_000);
    if (roh === null) { unmeasured(NAME, "der Lauf mit unbrauchbarer Antwort erreichte keinen Fehlerzustand"); return; }
    const d = JSON.parse(roh) as { text: string; elemente: number; marker: unknown; gegen: number };
    record(NAME, d.text.includes("h-ok") && d.text.includes("onerror") && d.elemente === 0 && d.marker === null && d.gegen === 3,
      `Rohantwort als Text=${d.text.includes("onerror")}, Elemente im Antwortbereich ${d.elemente} (erwartet 0), Marker ${String(d.marker)}, Gegenprobe innerHTML ${d.gegen} Element(e)`);
  } finally {
    await stub.stop().catch(() => undefined);
    await endpunktZurueck(cdp, vor);
  }
}

async function endpunktSetzen(cdp: Cdp, url: string, modell: string): Promise<void> {
  await cdp.evaluate(`
    const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    p.settings.endpoints = [{ url: ${JSON.stringify(url)}, model: ${JSON.stringify(modell)} }];
    await p.saveSettings();
    p.llm.invalidate();
    await p.llm.resolve({ force: true });
    return true;
  `);
}

async function endpunktZurueck(cdp: Cdp, vor: unknown): Promise<void> {
  await cdp.evaluate(`
    const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    p.settings.endpoints = ${JSON.stringify(vor)};
    await p.saveSettings();
    p.llm.invalidate();
    p.desk.panelHost.startNew();
    return true;
  `).catch(() => undefined);
}

/** Die zwei Pflichtpunkte fuer eine View mit wachsendem Ausgabebereich (Skill `gui-smoke-setup` § 3a, Bausteine `pflichtpunkte.ts`). Der Bereich, in den Text
 *  hineinwaechst, ist der Denktext des Modells (`.okit-stream-reasoning pre`, in einem aufgeklappten `<details>`); er liegt im Rollbereich des Hub-Panels
 *  (`.okit-hub-panel`, `overflow: auto`), die Bedienelemente (Regelfelder, Aktionsknoepfe) liegen im selben Rollbereich. Der Zustand entsteht wie in LK1 ueber den
 *  Gemma-Stub (Denktext vor `<channel|>`), danach wird der Denktext aufgeklappt. Fokus-Erhalt: das Panel zeichnet bei jedem Tastendruck in der Regel neu
 *  (`onEditRule`), das Eingabefeld selbst nur beim Voll-Draw. */
async function abschnittPflicht(cdp: Cdp): Promise<void> {
  const [P1, P1B, P2, P2B, P2C] = ABSCHNITTE.Pflicht! as readonly [string, string, string, string, string];
  const MODELL = "google/gemma-4-e4b";
  const draft = { regex: "foo", flags: "", replacement: "bar", explanation: "e" };
  const stub = await startLlmStub({ models: [MODELL], antwort: () => ({ text: `Ich denke kurz nach.<channel|>${JSON.stringify(draft)}`, model: MODELL }) });
  const vor = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.endpoints;`);
  try {
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = [{ url: ${JSON.stringify(stub.url)}, model: ${JSON.stringify(MODELL)} }];
      await p.saveSettings();
      p.llm.invalidate();
      await p.llm.resolve({ force: true });
      await window.__tm.generate("Smoke: ersetze foo", "foo bar");
      return true;
    `);
    const da = await pollUntil<boolean>(
      cdp,
      `
        const st = window.__tm.state();
        if (st.phase === "error") return true;
        return st.phase === "preview" && !!document.querySelector(".okit-stream-reasoning pre") && !!document.querySelector(".okit-prompt-panel-end button") ? true : null;
      `,
      15_000,
    );
    const phase = await cdp.evaluate<string>(`return window.__tm.state().phase;`);
    if (da === null || phase !== "preview") {
      throw new Vorbedingung(`die Vorschau mit Denktext und Aktionsknoepfen kam nicht zustande (Phase ${phase})`);
    }
    // Den Denktext aufklappen: in einem zugeklappten <details> hat der Bereich keine Hoehe und nichts, das ueberlaufen koennte.
    // Der Rahmen klappt den Gedankenblock beim Ende des Laufs zu: erst danach oeffnen, sonst nimmt der Abschluss das Oeffnen zurueck.
    await cdp.evaluate("await new Promise((r) => setTimeout(r, 600)); return true;");
    // Mit der ersten Runde klappt das Panel den Eingabeteil ein, und mit ihm den Gedankenblock (seit Kit 0.164.9).
    await eingabeOeffnen(cdp);
    const istOffen = async (): Promise<boolean> => (await prop<boolean>(cdp, ".okit-stream-reasoning", "open")) === true;
    for (let i = 0; i < 3 && !(await istOffen()); i++) {
      await click(cdp, ".okit-stream-reasoning summary");
      await cdp.evaluate("await new Promise((r) => setTimeout(r, 400)); return true;");
    }
    if (!(await istOffen())) {
      const lage = await cdp.evaluate<string>(`const d = [...document.querySelectorAll(".okit-stream-reasoning")]; const r = d[0]?.querySelector("summary")?.getBoundingClientRect(); const e = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null; return JSON.stringify({ blocks: d.length, box: r ? [r.left, r.top, r.width, r.height].map(Math.round) : null, hit: e ? e.tagName + "." + e.className : null, leaves: app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)}).length, modals: document.querySelectorAll(".modal-container").length, right: app.workspace.rightSplit.collapsed, fenster: [window.innerWidth, window.innerHeight] });`);
      throw new Vorbedingung(`der Denktext laesst sich nicht aufklappen ${lage}`);
    }

    const ROLL = ".okit-hub-panel:has(.okit-stream-reasoning)";
    const erreichbar = {
      selektoren: [".transmute-regex", ".transmute-replacement-input", ".okit-prompt-panel-ways button"],
      erforderlich: [".transmute-regex", ".okit-prompt-panel-ways button"],
      fuelle: { in: ".okit-stream-reasoning pre", zeilen: 120 },
      ueberlauf: ROLL,
    };
    zeichnePflicht(bilanz, P1, await messeFokusErhalt(cdp, { selector: ".transmute-regex" }));
    zeichnePflicht(bilanz, P1B, await gegenprobeFokus(cdp, { selector: ".transmute-regex" }));
    zeichnePflicht(bilanz, P2, await messeErreichbarkeit(cdp, erreichbar));
    zeichnePflicht(bilanz, P2B, await mitHoehe(cdp, { element: ".workspace-leaf", enthaelt: ".okit-stream-reasoning pre", hoehe: 420 }, () => messeErreichbarkeit(cdp, erreichbar)));
    zeichnePflicht(bilanz, P2C, await gegenprobeErreichbarkeit(cdp, erreichbar));
  } finally {
    await stub.stop().catch(() => undefined);
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vor)};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `).catch(() => undefined);
  }
}

// --- Abschnitt: Verbindung (Welle 15) -------------------------------------------

/** Die Kit-Verbindung traegt drei Zusagen, die kein Unit-Test beruehrt: (V1) Schwaerzung — der
 *  Transport sieht den Platzhalter, die Regel des Plugins das Original; (V2) der Schluessel liegt
 *  im Schluesselbund, nicht in data.json, und kommt trotzdem als Authorization-Kopf an; (V3) die
 *  Anfrage geht mit Strom, mit Temperatur 0 und im Modus „structured“ (kein Denken). */
async function abschnittVerbindung(cdp: Cdp): Promise<void> {
  const NAMEN = [
    "V1 Schwaerzung: der Transport sieht den Platzhalter, die Regel kommt im Original an",
    "V2 Schluessel wandert in den Schluesselbund und erreicht den Server trotzdem",
    "V3 Anfrage: mit Strom, Temperatur 0, ohne Denken",
    "V4 Schwaerzung mit PEM: das JSON bleibt gueltig, das mehrzeilige Original ist da",
  ] as const;
  const TOKEN = "Bearer Zk3QpWv8LmN2xY7aTb5RcD9e";
  const fake = await startFakeEndpoint({ regex: "foo", flags: "", replacement: "bar", explanation: "e" }, { echoPlaceholder: true });
  const vor = await cdp.evaluate<{ endpoints: unknown }>(
    `const s = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings; return { endpoints: s.endpoints };`,
  );
  try {
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = [{ url: ${JSON.stringify(fake.url)}, apiKey: "smoke-secret-key-12345" }];
      await p.saveSettings();
      p.llm.invalidate();
      await p.llm.resolve({ force: true });
      await window.__tm.generate("Smoke: ersetze das Token", "Kopfzeile\\nAuthorization: ${TOKEN}\\nFusszeile");
      return true;
    `);
    const fertig = await pollUntil<{ phase: string; regex: string | null }>(
      cdp,
      `
        const st = window.__tm.state();
        if (st.phase === "preview") return { phase: st.phase, regex: st.versions[st.active].rule.regex };
        if (st.phase === "error") return { phase: st.phase, regex: null };
        return null;
      `,
      15_000,
    );
    const body = fake.lastBody();
    const tokenWert = TOKEN.slice("Bearer ".length);
    record(
      NAMEN[0],
      fertig !== null && fertig.regex === TOKEN && !body.includes(tokenWert) && /\[redacted-[a-z-]+-\d+\]/.test(body),
      fertig === null ? "keine Antwort innerhalb 15s"
        : `Transport-Body ${body.includes(tokenWert) ? "TRAEGT DAS TOKEN" : "ohne Token"}, Platzhalter ${/\[redacted-/.test(body) ? "da" : "FEHLT"}; Regel „${fertig.regex ?? "(Fehler)"}“ ${fertig.regex === TOKEN ? "= Original" : "!= Original"}`,
    );

    const daten = await cdp.evaluate<string>(
      `return await app.vault.adapter.read(app.vault.configDir + "/plugins/" + ${JSON.stringify(PLUGIN_ID)} + "/data.json");`,
    );
    const klartextWeg = !daten.includes("smoke-secret-key-12345");
    record(
      NAMEN[1],
      klartextWeg && daten.includes("secretId") && fake.lastAuth() === "Bearer smoke-secret-key-12345",
      `data.json ${klartextWeg ? "ohne" : "MIT"} Klartext-Schluessel, secretId ${daten.includes("secretId") ? "da" : "FEHLT"}; Authorization-Kopf am Server: ${fake.lastAuth() === "Bearer smoke-secret-key-12345" ? "ok" : `„${fake.lastAuth()}“`}`,
    );

    let b: Record<string, unknown> = {};
    try { b = JSON.parse(body) as Record<string, unknown>; } catch { /* unten gemeldet */ }
    const denken = b.reasoning_effort ?? b.chat_template_kwargs ?? b.enable_thinking ?? b.think ?? "(kein Feld)";
    // V4 — direkt ueber die Verbindung (derselbe Aufruf wie die Sitzung): ein PEM-Block geht als Platzhalter
    // hinaus; die Antwort spiegelt ihn in `regex`. Ohne `restoreContent: "json"` kaeme der Block mit echten
    // Zeilenumbruechen in einen JSON-String zurueck — `JSON.parse` risse.
    const PEM = "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\nabcdefghijklmnopqrstuvwxyz0123456789ABCD\n-----END PRIVATE KEY-----";
    const pem = await cdp.evaluate<{ ok: boolean; regex: string | null; fehler: string | null; body: string }>(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      const r = await p.llm.complete({ messages: [{ role: "user", content: "Schluessel:\\n" + ${JSON.stringify(PEM)} }] }, { overrides: { temperature: 0 } });
      if (!r.ok) return { ok: false, regex: null, fehler: r.kind + ": " + r.detail, body: "" };
      try { return { ok: true, regex: JSON.parse(r.content).regex, fehler: null, body: "" }; }
      catch (e) { return { ok: false, regex: null, fehler: "JSON.parse: " + e.message, body: r.content.slice(0, 120) }; }
    `);
    const pemBody = fake.lastBody();
    record(
      NAMEN[3],
      pem.ok && pem.regex === PEM && !pemBody.includes("MIIEvQIBADANBgkq") && /\[redacted-[a-z-]+-\d+\]/.test(pemBody),
      pem.ok
        ? `Transport-Body ${pemBody.includes("MIIEvQIBADANBgkq") ? "TRAEGT DEN SCHLUESSEL" : "ohne Schluessel"}; Regel ${pem.regex === PEM ? "= Original (mehrzeilig)" : "!= Original"}`
        : `Aufruf/Parse gescheitert: ${pem.fehler ?? "?"} ${pem.body}`,
    );

    record(NAMEN[2], b.stream === true && b.temperature === 0, `stream=${String(b.stream)}, temperature=${String(b.temperature)}, Denk-Feld: ${JSON.stringify(denken)}`);
  } finally {
    await fake.close();
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vor.endpoints)};
      await p.saveSettings();
      p.llm.invalidate();
      p.desk.panelHost.startNew();
      return true;
    `).catch(() => undefined);
  }
}

// --- Abschnitt: Schluessel je Server -----------------------------------------

/** Z1: ein Schluessel gehoert zu dem Server, fuer den er auf diesem Geraet eingegeben wurde. Eigene Endpunkt-Liste ohne Manager, zwei Stubs (nur der Port unterscheidet sie).
 *  Die Adresse aendert sich wie durch Sync (Einstellung, nicht Eingabefeld). Gemessen wird, was beim Server ankommt (Modell-Liste und Chat), und was die Zeile in den
 *  Einstellungen sagt. Der Klick auf „Use it here too“ ist die Gegenprobe: danach kommt der Schluessel an, das Fehlen davor lag also nicht an einem fehlenden Schluessel.
 *  An einer Fassung ohne Bindung wird der Punkt rot, er bricht nicht ab. */
async function abschnittSchluesselbindung(cdp: Cdp): Promise<void> {
  const [Z1] = ABSCHNITTE.Schluesselbindung as [string];
  if (await cdp.evaluate<boolean>(`return !!app.plugins.plugins[${JSON.stringify(MANAGER_PLUGIN_ID)}];`)) {
    unmeasured(Z1, "ein llm-endpoint-manager ist im Vault aktiv; die eigene Liste gilt dann nicht");
    return;
  }
  const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
  const SCHLUESSEL = "sk-smoke-platzhalter-server-bindung";
  const draft = JSON.stringify({ regex: "foo", flags: "", replacement: "bar", explanation: "e" });
  const alt = await startLlmStub({ models: ["smoke-model"], antwort: () => ({ text: draft }) });
  const neu = await startLlmStub({ models: ["smoke-model"], antwort: () => ({ text: draft }) });
  const vorher = await cdp.evaluate<string>(`return JSON.stringify(${P}.settings.endpoints);`);
  let secretId: string | null = null;
  const weg = async (): Promise<void> => {
    await cdp.evaluate(`
      const p = ${P};
      p.settings.endpoints = JSON.parse(${JSON.stringify(vorher)});
      await p.saveSettings();
      p.llm.invalidate();
      const id = ${JSON.stringify(secretId)};
      if (id) app.secretStorage.deleteSecret(id);
      return true;
    `).catch(() => undefined);
  };
  const abbruch = beimAbbruch(weg, "Platzhalter-Schluessel abraeumen");
  /** Aufloesen und eine Anfrage schicken; die Koepfe liest der Stub. */
  const anfragen = (): Promise<boolean> => cdp.evaluate<boolean>(`
    const p = ${P};
    p.llm.invalidate();
    await p.llm.resolve({ force: true });
    const r = await p.llm.complete({ messages: [{ role: "user", content: "Smoke Z1" }] }, { overrides: { temperature: 0 } });
    return r.ok;
  `);
  try {
    await cdp.evaluate(`
      const p = ${P};
      p.settings.endpoints = [{ url: ${JSON.stringify(alt.url)}, apiKey: ${JSON.stringify(SCHLUESSEL)} }];
      await p.saveSettings();
      return true;
    `);
    await anfragen();
    secretId = await cdp.evaluate<string | null>(`return ${P}.settings.endpoints[0]?.secretId ?? null;`);
    const altTraegt = String(alt.letzte("chat")?.header.authorization ?? "").includes(SCHLUESSEL);
    if (secretId === null || !altTraegt) {
      unmeasured(Z1, `Vorbedingung fehlt: secretId ${secretId === null ? "fehlt" : "da"}, die Anfrage an die erste Adresse trug den Schluessel ${altTraegt ? "" : "nicht"}`);
      return;
    }
    await cdp.evaluate(`
      const p = ${P};
      p.settings.endpoints = [{ ...p.settings.endpoints[0], url: ${JSON.stringify(neu.url)} }];
      await p.saveSettings();
      return true;
    `);
    const ging = await anfragen();
    const vorDemKlick = neu.anfragen().length;
    const durchgesickert = neu.anfragen().filter((a) => JSON.stringify(a.header).includes(SCHLUESSEL)).length;

    const e = await oeffnePluginEinstellungen(cdp, PLUGIN_ID);
    const sicht = e.sicht as Cdp;
    let zeile = { hinweis: false, knopf: false };
    try {
      if (e.lage.art !== "abschnitte") await oeffneBereich(sicht, ["Connection", "Verbindung"]);
      const HINWEIS = `[...document.querySelectorAll(".setting-item-name")].find((n) => n.textContent === "Key belongs to another server")`;
      const KNOPF = `[...document.querySelectorAll("button")].find((b) => b.textContent === "Use it here too")`;
      await pollUntil<boolean>(sicht, `return ${HINWEIS} ? true : null;`, 8_000, 200).catch(() => null);
      zeile = await sicht.evaluate<{ hinweis: boolean; knopf: boolean }>(`
        const h = ${HINWEIS}, k = ${KNOPF};
        (h ?? document.querySelector(".transmute-connection"))?.scrollIntoView({ block: "center" });
        await new Promise((r) => setTimeout(r, 400));
        return { hinweis: !!h, knopf: !!k };
      `);
      const ziel = process.env.SHOT_DIR;
      if (ziel) {
        mkdirSync(ziel, { recursive: true });
        writeFileSync(join(ziel, "z1-schluessel-anderer-server.png"), await capture(sicht));
      }
      if (zeile.knopf) await klickAusdruck(sicht, KNOPF);
      await new Promise((r) => setTimeout(r, 800));
    } finally {
      await e.schliessen();
    }
    await anfragen();
    const nachFreigabe = String(neu.letzte("chat")?.header.authorization ?? "").includes(SCHLUESSEL);
    record(
      Z1,
      vorDemKlick > 0 && durchgesickert === 0 && zeile.hinweis && zeile.knopf && nachFreigabe,
      `neue Adresse vor der Freigabe: ${vorDemKlick} Anfragen (Lauf ${ging ? "ok" : "gescheitert"}), ${durchgesickert} davon mit Schluessel; Zeile ${zeile.hinweis ? "nennt" : "NENNT NICHT"} den anderen Server, Knopf ${zeile.knopf ? "da" : "FEHLT"}; nach der Freigabe Schluessel ${nachFreigabe ? "angekommen" : "NICHT angekommen"}`,
    );
  } finally {
    await schliesseEinstellungen(cdp).catch(() => undefined);
    await abbruch.schliesse();
    await alt.stop();
    await neu.stop();
  }
}

// --- Abschnitt: LLM Endpoint Manager ---------------------------------------------

const MANAGER_PLUGIN_ID = "llm-endpoint-manager";
const MANAGER_DEFAULT_MODEL = "mgr-default-smoke";
const MANAGER_CHOICE_MODEL = "mgr-choice-smoke";
const LOCAL_MODEL = "lokal-smoke";
const MANAGED_TEXT = ["Endpunkte kommen vom LLM Endpoint Manager", "Endpoints come from the LLM Endpoint Manager"];

/** Haengt eine FAKE-API des Managers ein. `findEndpointManager()` prueft nur die FORM
 *  (version === 1 + alle Methoden), keine Herkunft. Einen vorgefundenen Eintrag parkt der
 *  Renderer selbst auf `window` (eine CDP-Rundreise ueber Node verliert Funktionen) und
 *  setzt ihn beim Abbau wieder ein — ein echter Manager im Vault bleibt so unangetastet. */
async function fakeManagerEin(cdp: Cdp, url: string): Promise<void> {
  // Zentraler Fake-Manager. `configModel: "default"`: `config.model` traegt wie beim echten Manager
  // den Standard — sonst waere die Vorrangregel „Nutzerwahl schlaegt Standard“ (M2b) ohne Wirkung gruen.
  await installFakeManager(cdp, {
    pluginId: MANAGER_PLUGIN_ID,
    endpunkte: [{
      id: "fake-mgr-ep", label: "Fake Manager Endpoint", url,
      models: [MANAGER_DEFAULT_MODEL, MANAGER_CHOICE_MODEL], defaultModel: MANAGER_DEFAULT_MODEL, configModel: "default",
    }],
  });
}

/** Stellt den vorgefundenen Slot wieder her — ein echter Manager im Vault bleibt unangetastet. */
async function fakeManagerAus(cdp: Cdp): Promise<void> {
  await entferneFakeManager(cdp, { pluginId: MANAGER_PLUGIN_ID });
}

/** Oeffnet den Einstellungs-Tab wie ein Nutzer (Floor 1.15.1: der Host zeichnet aus den Definitionen, es gibt kein
 *  `display()` mehr), liest mit `rumpf` (JS mit `tab` im Zugriff, gibt zurueck) und schliesst wieder. Null, wenn der Tab
 *  fehlt oder in 10 s keine Zeile zeigt. */
async function tabLesen<T>(cdp: Cdp, rumpf: string): Promise<T | null> {
  const tabAusdruck = `const tab = (app.setting?.pluginTabs ?? []).find((x) => x.id === ${JSON.stringify(PLUGIN_ID)});`;
  await cdp.evaluate(`app.setting.open(); app.setting.openTabById(${JSON.stringify(PLUGIN_ID)}); return true;`);
  try {
    const da = await pollUntil<boolean>(cdp, `${tabAusdruck} return tab && tab.containerEl.isConnected && tab.containerEl.querySelector(".setting-item") ? true : null;`, 10_000, 200).catch(() => null);
    if (da !== true) return null;
    // Verbindung und Anfrage-Abschnitt zeichnen asynchron nach.
    await new Promise((r) => setTimeout(r, 800));
    return await cdp.evaluate<T>(`${tabAusdruck} ${rumpf}`);
  } finally {
    await schliesseEinstellungen(cdp).catch(() => undefined);
  }
}

/** Text und Zeilenzahl des geoeffneten Einstellungs-Tabs. Null, wenn der Tab fehlt. */
async function einstellungenText(cdp: Cdp): Promise<{ text: string; lokaleZeilen: number } | null> {
  return tabLesen(cdp, `return { text: tab.containerEl.textContent ?? "", lokaleZeilen: tab.containerEl.querySelectorAll(".okit-ep-status").length };`);
}

/** Erzeugt einen Lauf (dieselbe Sitzung wie der Generieren-Knopf) und wartet auf den Aufruf. */
async function laufAnstossen(cdp: Cdp, fake: { chatCalls: () => number }): Promise<boolean> {
  const vorher = fake.chatCalls();
  await cdp.evaluate(`
    const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    await window.__tm.generate("Smoke-Test: ersetze foo", "foo bar");
    return true;
  `);
  const ende = Date.now() + 15_000;
  while (Date.now() < ende) {
    if (fake.chatCalls() > vorher) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** M1–M3: Manager an → Einstellungen zeigen den Baustein, der Lauf geht an den Manager-Endpunkt
 *  mit dem Standardmodell; die Nutzerwahl schlaegt den Standard; Manager aus → lokale Liste und
 *  lokales Modell. Zwei Stub-Server, damit der lokale Fall nicht an einem echten LM Studio
 *  haengt („nichts gemessen" statt „geprueft"). */
async function abschnittManager(cdp: Cdp): Promise<void> {
  const REST = [
    "M1 Einstellungen zeigen den Manager statt der lokalen Liste",
    "M2 Lauf nutzt den Manager-Endpunkt und dessen Standardmodell",
    "M2b Die Modellwahl des Nutzers schlaegt den Standard des Endpunkts",
    "M3 Manager aus: lokale Liste in den Einstellungen und im Lauf",
    "M4 Abgeschalteter Wunsch-Endpunkt: die Meldung nennt den Manager-Grund",
  ];
  if (await cdp.evaluate<boolean>(`return !!app.plugins.plugins[${JSON.stringify(MANAGER_PLUGIN_ID)}];`)) {
    for (const n of REST) unmeasured(n, "ein llm-endpoint-manager ist im Vault aktiv; die Fake-API wuerde ihn verdecken");
    return;
  }
  const draft = { regex: "foo", flags: "", replacement: "bar", explanation: "e" };
  const mgr = await startFakeEndpoint(draft);
  const lokal = await startFakeEndpoint(draft);
  const vor = await cdp.evaluate<{ endpoints: unknown; choice: unknown }>(
    `const s = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings; return { endpoints: s.endpoints, choice: s.choice };`,
  );
  try {
    await fakeManagerEin(cdp, mgr.url);
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.choice = {};
      // Der lokale Weg zeigt auf den zweiten Stub, mit eigenem Modell — er darf im Manager-Fall
      // nie angefasst werden.
      p.settings.endpoints = [{ url: ${JSON.stringify(lokal.url)}, model: ${JSON.stringify(LOCAL_MODEL)} }];
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `);

    const mit = await einstellungenText(cdp);
    if (mit === null) {
      unmeasured(REST[0]!, "kein Einstellungs-Tab unter app.setting.pluginTabs gefunden");
    } else {
      const da = MANAGED_TEXT.some((x) => mit.text.includes(x));
      record(REST[0]!, da && mit.lokaleZeilen === 0, `Manager-Text ${da ? "da" : "fehlt"}, ${mit.lokaleZeilen} lokale Endpunkt-Zeilen`);
    }

    const okM2 = await laufAnstossen(cdp, mgr);
    record(REST[1]!, okM2 && mgr.lastModel() === MANAGER_DEFAULT_MODEL && lokal.chatCalls() === 0,
      `Manager-Stub ${mgr.chatCalls()} Aufruf(e), Modell „${mgr.lastModel()}“ (erwartet „${MANAGER_DEFAULT_MODEL}“); lokaler Stub ${lokal.chatCalls()} Aufruf(e) (erwartet 0)`);

    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.choice = { model: ${JSON.stringify(MANAGER_CHOICE_MODEL)} };
      await p.saveSettings();
      return true;
    `);
    const okM2b = await laufAnstossen(cdp, mgr);
    record(REST[2]!, okM2b && mgr.lastModel() === MANAGER_CHOICE_MODEL,
      `Manager-Stub sah Modell „${mgr.lastModel()}“ (erwartet „${MANAGER_CHOICE_MODEL}“)`);

    // Zurueck auf lokal: choice leeren, sonst wuerde M3 ein altes Manager-Modell lesen und
    // an der falschen Stelle rot.
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.choice = {};
      await p.saveSettings();
      return true;
    `);
    await fakeManagerAus(cdp);
    await cdp.evaluate(`app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].llm.invalidate(); return true;`);
    const ohne = await einstellungenText(cdp);
    const okM3 = await laufAnstossen(cdp, lokal);
    const zeigtLokal = ohne !== null && !MANAGED_TEXT.some((x) => ohne.text.includes(x)) && ohne.lokaleZeilen > 0;
    record(REST[3]!, zeigtLokal && okM3 && lokal.lastModel() === LOCAL_MODEL,
      `Einstellungen: ${ohne === null ? "kein Tab" : `${ohne.lokaleZeilen} lokale Zeilen, Manager-Text ${MANAGED_TEXT.some((x) => ohne.text.includes(x)) ? "noch da" : "weg"}`}; `
      + `lokaler Stub ${lokal.chatCalls()} Aufruf(e), Modell „${lokal.lastModel()}“ (erwartet „${LOCAL_MODEL}“)`);

    // M4 — der Nutzer hat einen Endpunkt gewaehlt, der im Manager inzwischen abgeschaltet ist. Der Manager antwortet nur
    // „no-endpoint“; den genaueren Grund („disabled“) haelt die Aufloesung der ausdruecklichen Wahl fest (obsidian-kit 0.60.0).
    // Die Meldung ist der Kit-Text je Code, nicht mehr „der Manager hat keinen nutzbaren Endpunkt“.
    await installFakeManager(cdp, {
      pluginId: MANAGER_PLUGIN_ID,
      endpunkte: [{ id: "fake-aus-ep", label: "Fake Abgeschaltet", url: mgr.url, models: [MANAGER_DEFAULT_MODEL], defaultModel: MANAGER_DEFAULT_MODEL, enabled: false }],
    });
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.choice = { endpointId: "fake-aus-ep" };
      await p.saveSettings();
      p.llm.invalidate();
      await window.__tm.generate("Smoke-Test: ersetze foo", "foo bar");
      return true;
    `);
    const meldung = await pollUntil<string>(cdp, `
      const st = window.__tm.state();
      return st.phase === "error" ? String(st.args[0] ?? "") : "";
    `, 15_000, 250);
    const zeigtGrund = meldung !== null && /switched off|abgeschaltet/.test(meldung);
    record(REST[4]!, zeigtGrund, `Meldung: „${meldung ?? "(keine)"}“`);
  } finally {
    await fakeManagerAus(cdp).catch(() => undefined);
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vor.endpoints)};
      p.settings.choice = ${JSON.stringify(vor.choice)};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `).catch(() => undefined);
    try {
      await mgr.close();
    } finally {
      await lokal.close();
    }
  }
}

// --- Abschnitt: Apple-Intelligence-Endpunkt ---------------------------------------

const APPLE_ENDPOINT_ID = "fake-apple";
const APPLE_LABEL = "Apple Intelligence (on-device)";
const APPLE_SHORTCUT = "Smoke Apple LLM";
/** Kurz, damit der Timeout-Pfad (S5) in Sekunden laeuft — die Client-Frist richtet sich nach ihr (+10 s). */
const APPLE_SHORTCUT_TIMEOUT_MS = 3000;

/** Fake-Manager mit ZWEI Endpunkten (HTTP und Apple, Transport `shortcuts`) über den zentralen Baustein der Brücke.
 *  Dessen `list(filter)` filtert wie der echte Manager nach `filter.transports` mit Default `["http"]` (Spiegel von
 *  llm-endpoint-manager `list-ops.ts`) — S1 misst das am Fake selbst, damit S2 nicht gruen wird, ohne dass das Opt-in
 *  je gebraucht wurde. */
async function fakeAppleManagerEin(cdp: Cdp, httpUrl: string): Promise<void> {
  await installFakeManager(cdp, {
    pluginId: MANAGER_PLUGIN_ID,
    endpunkte: [
      { id: "fake-http", label: "Fake HTTP Endpoint", url: httpUrl, models: [MANAGER_DEFAULT_MODEL], defaultModel: MANAGER_DEFAULT_MODEL, configModel: "default" },
      { id: APPLE_ENDPOINT_ID, label: APPLE_LABEL, url: "apple-shortcuts://on-device", transport: "shortcuts", shortcut: { name: APPLE_SHORTCUT, timeoutMs: APPLE_SHORTCUT_TIMEOUT_MS } },
    ],
  });
}

/** S1–S5: Auswahl im Baustein, Transportwahl, Kurzbefehl-URL, Fehlerpfad. Ein echter Rundlauf (die
 *  Kurzbefehle-App antwortet) ist nur am Geraet moeglich — ehrliche Grenze, kein Pruefpunkt;
 *  `window.open` ist gestubbt, damit die Zweitinstanz die App nie oeffnet. */
async function abschnittApple(cdp: Cdp): Promise<void> {
  const NAMEN = [
    "S1 Fake-Manager liefert den Apple-Endpunkt nur bei Opt-in",
    "S2 Dropdown zeigt „Apple Intelligence (on-device)“",
    "S3 Wahl → Quelle traegt transport shortcuts",
    "S4 Lauf oeffnet die shortcuts://-URL mit dem gefalteten Prompt",
    "S5 Zeitueberschreitung des Kurzbefehls zeigt die Kurzbefehl-Meldung",
  ];
  if (await cdp.evaluate<boolean>(`return !!app.plugins.plugins[${JSON.stringify(MANAGER_PLUGIN_ID)}];`)) {
    for (const n of NAMEN) unmeasured(n, "ein llm-endpoint-manager ist im Vault aktiv; die Fake-API wuerde ihn verdecken");
    return;
  }
  const http = await startFakeEndpoint({ regex: "foo", flags: "", replacement: "bar", explanation: "e" });
  const vor = await cdp.evaluate<{ endpoints: unknown; choice: unknown }>(
    `const s = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings; return { endpoints: s.endpoints, choice: s.choice };`,
  );
  let stubGesetzt = false;
  try {
    await fakeAppleManagerEin(cdp, http.url);
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.choice = {};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `);
    const listen = await cdp.evaluate<{ ohne: string[]; mit: string[] }>(`
      const api = app.plugins.plugins[${JSON.stringify(MANAGER_PLUGIN_ID)}].api;
      return { ohne: api.list({ capability: "chat" }).map((e) => e.id), mit: api.list({ capability: "chat", transports: ["http", "shortcuts"] }).map((e) => e.id) };
    `);
    record(NAMEN[0]!, listen.ohne.length === 1 && !listen.ohne.includes(APPLE_ENDPOINT_ID) && listen.mit.includes(APPLE_ENDPOINT_ID),
      `ohne Opt-in ${JSON.stringify(listen.ohne)}, mit Opt-in ${JSON.stringify(listen.mit)}`);

    // S2/S3 — der Baustein bietet Apple an (transports-Option); Wahl wie ein Nutzer: Dropdown setzen, change ausloesen
    // Der Tab wird wie von einem Nutzer geoeffnet (sichtbar, am Dokument): der Hinweis haengt an `isConnected`.
    const optionen = await cdp.evaluate<string[] | null>(`
      app.setting.open();
      app.setting.openTabById(${JSON.stringify(PLUGIN_ID)});
      await new Promise((r) => setTimeout(r, 800));
      const tab = (app.setting?.pluginTabs ?? []).find((x) => x.id === ${JSON.stringify(PLUGIN_ID)});
      if (!tab) return null;
      return [...tab.containerEl.querySelectorAll("select option")].map((o) => o.textContent || "");
    `);
    if (optionen === null) {
      unmeasured(NAMEN[1]!, "kein Einstellungs-Tab unter app.setting.pluginTabs gefunden");
      unmeasured(NAMEN[2]!, "kein Einstellungs-Tab unter app.setting.pluginTabs gefunden");
    } else {
      record(NAMEN[1]!, optionen.some((o) => o.includes(APPLE_LABEL)), `Optionen: ${JSON.stringify(optionen)}`);
      const hinweis = await cdp.evaluate<{ ok: boolean; vorher: boolean }>(`
        const tab = (app.setting?.pluginTabs ?? []).find((x) => x.id === ${JSON.stringify(PLUGIN_ID)});
        const sel = [...tab.containerEl.querySelectorAll("select")].find((s) => [...s.options].some((o) => (o.textContent || "").includes(${JSON.stringify(APPLE_LABEL)})));
        if (!sel) return { ok: false, vorher: false };
        const vorher = (tab.containerEl.textContent || "").includes("4096");
        const opt = [...sel.options].find((o) => (o.textContent || "").includes(${JSON.stringify(APPLE_LABEL)}));
        sel.value = opt.value;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
        const istKurzbefehl = async () => (await p.llm.resolve()).transport === "shortcuts";
        for (let i = 0; i < 32 && !(await istKurzbefehl()); i += 1) await new Promise((r) => setTimeout(r, 250));
        return { ok: await istKurzbefehl(), vorher };
      `);
      // Der Hinweis folgt der Wahl im OFFENEN Tab (kein erneutes Oeffnen): warten, nicht raten.
      const hinweisDa = hinweis.ok && Boolean(await pollUntil<boolean>(cdp, `
        const tab = (app.setting?.pluginTabs ?? []).find((x) => x.id === ${JSON.stringify(PLUGIN_ID)});
        return (tab.containerEl.textContent || "").includes("4096");
      `, 5_000, 250));
      const diag = hinweisDa ? "" : JSON.stringify(await cdp.evaluate(`
        const tab = (app.setting?.pluginTabs ?? []).find((x) => x.id === ${JSON.stringify(PLUGIN_ID)});
        const h = tab.containerEl.querySelector(".transmute-connection-hint");
        return { hintEl: !!h, connected: h ? h.isConnected : null, kinder: h ? h.children.length : null, tabVerbunden: tab.containerEl.isConnected };
      `));
      record(NAMEN[2]!, hinweis.ok && hinweisDa && !hinweis.vorher, hinweis.ok
        ? `Quelle traegt transport shortcuts; Hinweis zur Grenze im offenen Tab: ${hinweisDa ? "da" : "FEHLT " + diag} (vor der Wahl: ${hinweis.vorher ? "schon da" : "nicht da"})`
        : "Quelle blieb HTTP — die Dropdown-Wahl kam nicht an");
      await schliesseEinstellungen(cdp);
    }

    // S4/S5 — ein Lauf. `window.open`-Stub VOR dem Anstoss, Rueckbau im finally.
    await cdp.evaluate(`
      window.__smokeOpenUrls = [];
      window.__smokeOrigOpen = window.open;
      window.open = (u) => { window.__smokeOpenUrls.push(String(u)); return null; };
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      await window.__tm.generate("Smoke-Test: ersetze foo", "foo bar");
      return true;
    `);
    stubGesetzt = true;
    const url = await pollUntil<{ u: string }>(cdp, `const u = window.__smokeOpenUrls[0]; return u ? { u } : null;`, 15_000, 250);
    const dekodiert = url ? decodeURIComponent(url.u) : "";
    record(NAMEN[3]!, url !== null && url.u.startsWith("shortcuts://") && dekodiert.includes(APPLE_SHORTCUT) && dekodiert.includes("foo bar"),
      url ? `${url.u.slice(0, 60)}… (${url.u.length} Zeichen), Name ${dekodiert.includes(APPLE_SHORTCUT) ? "da" : "fehlt"}, Nutzertext ${dekodiert.includes("foo bar") ? "da" : "fehlt"}` : "window.open wurde nicht aufgerufen");

    const ende = await pollUntil<{ phase: string; key: string }>(cdp, `
      const st = window.__tm.state();
      return st.phase === "error" ? { phase: st.phase, key: st.messageKey } : null;
    `, 60_000, 500);
    record(NAMEN[4]!, ende !== null && /shortcut|Kurzbefehl/i.test(ende.key), ende ? `Phase ${ende.phase}, Meldung „${ende.key.slice(0, 100)}“` : "Sitzung erreichte keinen Fehlerzustand");
  } catch (e) {
    for (const n of NAMEN) {
      unmeasured(n, `Messung abgebrochen: ${(e as Error).message}`);
    }
  } finally {
    if (stubGesetzt) {
      await cdp.evaluate(`window.open = window.__smokeOrigOpen; delete window.__smokeOrigOpen; delete window.__smokeOpenUrls; return true;`).catch(() => undefined);
    }
    await fakeManagerAus(cdp).catch(() => undefined);
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vor.endpoints)};
      p.settings.choice = ${JSON.stringify(vor.choice)};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `).catch(() => undefined);
    await http.close();
  }
}

/** CL1–CL3 — Claude (Anthropic API) ueber den LLM Endpoint Manager (Kit 0.62.0, Opt-in `transports.anthropic` in `src/main.ts`).
 *  Gegenstelle: der zentrale LLM-Stub im Anthropic-Modus (Messages-API; geprueft werden `x-api-key`, `anthropic-version`, `model`,
 *  `max_tokens`). Kein Aufruf an api.anthropic.com, kein Schluessel, kein Modell. Der Weg ist ohne Strom (`stream: false`, Antwort als
 *  eine Nachricht). Der Fake-Manager liefert den Claude-Eintrag in `list()` und `resolve()` nur, wenn der Aufrufer `transports` mit
 *  `anthropic` verlangt; entfernt man den Opt-in aus `main.ts`, sieht das Plugin ihn nie (CL1 rot). */
const CLAUDE_MODELL = "claude-haiku-5-5";
const CLAUDE_SCHLUESSEL = "sk-ant-smoke-transmute";

async function abschnittClaude(cdp: Cdp): Promise<void> {
  const [CL1, CL2, CL3] = ABSCHNITTE.Claude as [string, string, string];
  if (await cdp.evaluate<boolean>(`return !!app.plugins.plugins[${JSON.stringify(MANAGER_PLUGIN_ID)}];`)) {
    for (const n of [CL1, CL2, CL3]) unmeasured(n, "ein llm-endpoint-manager ist im Vault aktiv; die Fake-API wuerde ihn verdecken");
    return;
  }
  const draft = { regex: "foo", flags: "", replacement: "bar", explanation: "e" };
  const stub = await startLlmStub({
    anbieter: "anthropic",
    schluessel: CLAUDE_SCHLUESSEL,
    models: [{ id: CLAUDE_MODELL, capabilities: { effort: { supported: true }, thinking: { types: { adaptive: { supported: true } } } } }],
    standard: { text: JSON.stringify(draft), model: CLAUDE_MODELL },
  });
  const vor = await cdp.evaluate<{ endpoints: unknown; choice: unknown }>(
    `const s = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings; return { endpoints: s.endpoints, choice: s.choice };`,
  );
  try {
    await installFakeManager(cdp, {
      pluginId: MANAGER_PLUGIN_ID,
      endpunkte: [{
        id: "fake-claude", label: "Claude API", url: stub.url, models: [CLAUDE_MODELL], defaultModel: CLAUDE_MODELL, configModel: "default",
        provider: "anthropic", backend: "anthropic", apiKey: CLAUDE_SCHLUESSEL, hasSecret: true, transport: "anthropic",
      }],
      invalidiere: [PLUGIN_ID],
    });
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.choice = {};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `);

    // CL1 — `ohne`/`mit` messen nur den Filter des Fakes (Kontrolle am Fake); die Verdrahtung beweist `plugin.llm.source()`.
    const sicht = await cdp.evaluate<{ ohne: number; mit: number; quelle: string; modell: string; familie: string | null; backend: string }>(`
      const api = app.plugins.plugins[${JSON.stringify(MANAGER_PLUGIN_ID)}].api;
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.llm.invalidate();
      await p.llm.resolve({ force: true });
      const src = p.llm.source();
      return {
        ohne: api.list({ capability: "chat" }).length,
        mit: api.list({ capability: "chat", transports: ["http", "anthropic"] }).length,
        quelle: src.backendSource, modell: src.model, familie: src.family, backend: src.backend,
      };
    `);
    record(CL1, sicht.ohne === 0 && sicht.mit === 1 && sicht.quelle === "manager" && sicht.modell === CLAUDE_MODELL && sicht.backend === "anthropic" && sicht.familie === "claude",
      `Kontrolle am Fake: list() ohne transports ${sicht.ohne}, mit ["http","anthropic"] ${sicht.mit}; Plugin: Backend ${sicht.backend} (Quelle ${sicht.quelle}), Familie ${sicht.familie}, Modell ${sicht.modell}`);

    // CL2 — ein Lauf wie vom Generieren-Knopf; danach die Anfrage am Stub und „Letzte Anfrage“ in den Einstellungen.
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      await window.__tm.generate("Smoke-Test: ersetze foo", "foo bar");
      return true;
    `);
    const ergebnis = await pollUntil<{ phase: string; regex: string | null }>(
      cdp,
      `const st = window.__tm.state();
       if (st.phase === "preview") return { phase: st.phase, regex: st.versions[st.active].rule.regex };
       if (st.phase === "error") return { phase: st.phase, regex: null };
       return null;`,
      15_000,
      250,
    );
    const nachrichten = stub.anfragen().filter((a) => a.route === "messages");
    const letzte = nachrichten.at(-1);
    const body = (letzte?.json ?? {}) as Record<string, unknown>;
    const kopf = letzte?.header ?? {};
    const verboten = ["temperature", "top_p", "top_k", "min_p", "presence_penalty"].filter((k) => k in body);
    const abweichungen = await tabLesen<string[]>(cdp, `return [...tab.containerEl.querySelectorAll(".okit-request-deviation")].map((e) => e.textContent || "");`);
    const sichtbar = abweichungen !== null && abweichungen.some((t) => /temperature/.test(t));
    const draht = nachrichten.length > 0 && kopf["x-api-key"] === CLAUDE_SCHLUESSEL && typeof kopf["anthropic-version"] === "string"
      && body.model === CLAUDE_MODELL && typeof body.max_tokens === "number" && verboten.length === 0;
    record(CL2, ergebnis !== null && ergebnis.phase === "preview" && ergebnis.regex === "foo" && draht && sichtbar,
      `Phase ${ergebnis?.phase ?? "keine Antwort"}, Regel „${ergebnis?.regex ?? "-"}“; Anfragen ${nachrichten.length}, x-api-key ${kopf["x-api-key"] === CLAUDE_SCHLUESSEL ? "ok" : "FALSCH"}, anthropic-version ${String(kopf["anthropic-version"])}, model ${String(body.model)}, max_tokens ${String(body.max_tokens)}, stream ${String(body.stream)}, verbotene Felder: ${verboten.length === 0 ? "keine" : verboten.join(",")}; Letzte Anfrage: ${abweichungen === null ? "kein Einstellungs-Tab" : sichtbar ? JSON.stringify(abweichungen.find((t) => /temperature/.test(t))) : `keine Abweichung zu temperature (${abweichungen.length} Zeile(n))`}`);

    // CL3 — die API antwortet 529 overloaded_error: der Lauf endet im Fehlerzustand mit deren Meldung.
    // Zwei gleiche Eintraege: ein Wiederholen (Client oder Sitzung) soll den Fehler nicht wegmachen; die Zahl der Anfragen steht im Detail.
    // Gemessen 2026-11-11: bis 0.17.0 wiederholte die Sitzung einen Endpunktfehler einmal (2 Anfragen), seit answer-retry fragt sie nicht mehr nach (1).
    const fehler529 = { status: 529, fehler: "Overloaded", fehlerTyp: "overloaded_error" };
    stub.antworten([fehler529, fehler529]);
    const anfragenVorCL3 = stub.anfragen().filter((a) => a.route === "messages").length;
    // Die Sitzung steht nach CL2 noch in „preview“: ein Endzustand zaehlt erst, wenn er NACH diesem Anstoss entstanden ist
    // (Fehler, oder eine Vorschau mit mehr Versionen als vorher).
    const versionenVorher = await cdp.evaluate<number>(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      await window.__tm.generate("Smoke-Test: ersetze foo noch einmal", "foo bar");
      return window.__tm.state().phase === "preview" ? window.__tm.state().versions.length : 0;
    `);
    const ende = await pollUntil<{ phase: string; key: string; args: string }>(
      cdp,
      `const st = window.__tm.state();
       if (st.phase === "error") return { phase: st.phase, key: st.messageKey, args: (st.args ?? []).join(" | ") };
       if (st.phase === "preview" && st.versions.length > ${versionenVorher}) return { phase: st.phase, key: "", args: "" };
       return null;`,
      30_000,
      300,
    );
    record(CL3, ende !== null && ende.phase === "error" && /overload|529/i.test(`${ende.key} ${ende.args}`),
      ende === null ? "Sitzung erreichte keinen Endzustand" : `Phase ${ende.phase}, Schluessel ${ende.key || "-"}, Meldung ${JSON.stringify(ende.args.slice(0, 100))}, Anfragen am Stub ${stub.anfragen().filter((a) => a.route === "messages").length - anfragenVorCL3}`);
  } catch (e) {
    for (const n of [CL1, CL2, CL3]) if (!bilanz.eintraege().some((x) => x.name === n)) unmeasured(n, `Messung abgebrochen: ${(e as Error).message}`);
  } finally {
    await schliesseEinstellungen(cdp).catch(() => undefined);
    await fakeManagerAus(cdp).catch(() => undefined);
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vor.endpoints)};
      p.settings.choice = ${JSON.stringify(vor.choice)};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `).catch(() => undefined);
    await stub.stop().catch(() => undefined);
  }
}


// --- Abschnitt: Gruppen je Endpunkt (Modellzeile, obsidian-kit 0.89.0, Welle 34) -------------------------------------
/** GR1–GR3 am echten Fenster. Im Staging-Vault gibt es keinen echten Endpoint Manager; der zentrale Fake (`installFakeManager`) traegt drei Endpunkte (`lm`, `zwei`, `aus` unerreichbar),
 *  `fakeManagerAendere` aendert ihn und meldet „changed“. Gegenproben im Punkt: GR1 misst die flache Liste VOR dem Manager, GR2 den Zustand VOR dem Abschalten, GR3 die Zahl der Hoerer und dass
 *  dasselbe Panel-Element weiterlebt. Das Plugin abonniert den Manager nicht selbst (kein `onEndpointManagerChanged` in `main.ts`): zeichnet die Zeile neu, war es das Abo der Zeile (Kit 0.87.0). */
/** `--mutation endpoints|abo`: Gegenprobe des Treibers fuer GR1–GR3 (siehe abschnittGruppen). */
const MUTATION_GR: string | undefined = args.value("mutation");
interface ZeileGr { alle: string[]; gruppen: Array<{ label: string; optionen: Array<{ text: string; disabled: boolean; wert: string }> }>; erste: string; wert: string; text: string; warn: boolean; warnText: string }
const LIES_GR = (bedingung: string): string => `
  const s = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
  if (!s) return null;
  const w = document.querySelector(".okit-model-bar .okit-model-bar-warn");
  const z = { alle: [...s.options].map((o) => o.textContent ?? ""),
    gruppen: [...s.querySelectorAll("optgroup")].map((g) => ({ label: g.label, optionen: [...g.querySelectorAll("option")].map((o) => ({ text: o.textContent ?? "", disabled: o.disabled, wert: o.value })) })),
    erste: s.options[0] ? s.options[0].textContent ?? "" : "", wert: s.value, text: s.selectedOptions[0] ? s.selectedOptions[0].textContent ?? "" : "",
    warn: !!w && !w.classList.contains("is-hidden"), warnText: w ? (w.getAttribute("aria-label") ?? "") : "" };
  return (${bedingung}) ? z : null;`;

async function abschnittGruppen(cdp: Cdp): Promise<void> {
  const [GR1, GR2, GR3] = ABSCHNITTE.Gruppen!;
  const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
  const vor = await cdp.evaluate<{ endpoints: unknown; choice: unknown }>(`const s = ${P}.settings; return { endpoints: s.endpoints, choice: s.choice };`);
  const stub = await startLlmStub({ models: ["qwen-smoke"], standard: { text: "{}" } });
  const warte = (bedingung: string, ms = 15_000): Promise<ZeileGr | null> => pollUntil<ZeileGr>(cdp, LIES_GR(bedingung), ms, 250).catch(() => null);
  const oeffnePanel = async (): Promise<void> => {
    await closeExtraLeaves(cdp);
    await cdp.evaluate(`for (const l of app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})) l.detach(); ${P}.llm.invalidate(); return true;`);
    await panelOeffnen(cdp);
  };
  const gespeicherteWahl = (): Promise<unknown> => cdp.evaluate<unknown>(`
    try { return JSON.parse(await app.vault.adapter.read(app.vault.configDir + "/plugins/" + ${JSON.stringify(PLUGIN_ID)} + "/data.json")).choice ?? null; } catch { return "unlesbar"; }`);
  const neuAufloesen = (): Promise<unknown> => cdp.evaluate(`${P}.llm.invalidate(); await ${P}.llm.resolve(); return true;`);
  try {
    // Ohne Manager: die flache Liste (Gegenprobe zu GR1).
    await cdp.evaluate(`${P}.settings.endpoints = [{ url: ${JSON.stringify(stub.url)}, model: "qwen-smoke" }]; ${P}.settings.choice = {}; await ${P}.saveSettings(); ${P}.llm.invalidate(); return true;`);
    await oeffnePanel();
    const flach = await warte(`z.alle.length >= 1`);
    if (flach === null) throw new Vorbedingung("die Modellzeile ist ohne Manager nicht erschienen (kein .okit-model-bar-select im Panel)");
    const ep = (id: string, models: string[], extra: Partial<FakeEndpunkt> = {}): FakeEndpunkt => ({ id, label: `Smoke ${id}`, url: stub.url, models, ...extra });
    const inst = await installFakeManager(cdp, { pluginId: MANAGER_PLUGIN_ID, endpunkte: [ep("lm", ["qwen-smoke", "lm-zwei"]), ep("zwei", ["z-eins", "z-zwei"]), ep("aus", ["aus-std"], { unerreichbar: true })], invalidiere: [PLUGIN_ID] });
    if (!inst.installiert) throw new Vorbedingung(`Fake-Manager nicht eingebaut: ${inst.grund ?? "?"}`);
    await cdp.evaluate(`${P}.settings.choice = {}; await ${P}.saveSettings(); ${P}.llm.invalidate(); return true;`);
    // Gegenprobe des Treibers (`--mutation endpoints|abo`): macht die Modellzeile blind, damit der Punkt rot werden MUSS. `endpoints`: die Verbindung kennt keine Endpunkte (flache Liste), `abo`: weder Verbindung
    // noch Manager melden der Zeile etwas. Ohne den Schalter bleibt alles unberuehrt.
    if (MUTATION_GR === "endpoints") await cdp.evaluate(`const l = ${P}.llm; window.__tmMut = { e: l.endpoints }; l.endpoints = () => []; return true;`);
    if (MUTATION_GR === "abo") await cdp.evaluate(`const l = ${P}.llm; const a = app.plugins.plugins[${JSON.stringify(MANAGER_PLUGIN_ID)}].api; window.__tmMut = { s: l.subscribe, o: a.on }; l.subscribe = () => () => {}; a.on = () => () => {}; return true;`);
    await oeffnePanel();

    // GR1
    const z = await warte(`z.gruppen.length === 3 && z.gruppen.every((g) => g.optionen.length > 0) && !z.gruppen.some((g) => g.optionen.some((o) => /loading|laedt|lädt/i.test(o.text)))`);
    if (z === null) {
      // Der Fake steht nachweislich im Slot (list liefert drei Chat-Endpunkte): zeigt die Zeile trotzdem keine Gruppen, ist das ein Befund am Plugin (rot), nicht „nichts gemessen“.
      const jetzt = await cdp.evaluate<{ endpunkte: number; optionen: string[] }>(`const a = app.plugins.plugins[${JSON.stringify(MANAGER_PLUGIN_ID)}]?.api; const s = document.querySelector(${JSON.stringify(ZEILE_SELECT)}); return { endpunkte: a ? a.list({ capability: "chat" }).length : -1, optionen: s ? [...s.options].map((o) => o.textContent ?? "") : [] };`);
      if (jetzt.endpunkte !== 3) unmeasured(GR1, `der Fake-Manager liefert ${jetzt.endpunkte} statt 3 Chat-Endpunkte: die Ausgangslage fehlt`);
      else record(GR1, false, `der Manager liefert 3 Endpunkte, die Zeile zeigte nach 15 s keine drei fertigen Gruppen · Optionen ${JSON.stringify(jetzt.optionen)}`);
    }
    else {
      const gr = (label: string) => z.gruppen.find((g) => g.label === label);
      const lm = gr("Smoke lm"), zwei = gr("Smoke zwei"), aus = gr("Smoke aus");
      const texte = (g?: { optionen: Array<{ text: string }> }) => (g ? g.optionen.map((o) => o.text).join("|") : "");
      const gruppenOk = !!lm && !!zwei && !!aus && texte(lm) === "Default (qwen-smoke)|qwen-smoke|lm-zwei" && texte(zwei) === "Default (z-eins)|z-eins|z-zwei"
        && aus.optionen.some((o) => o.disabled && o.wert === "" && /not reachable|nicht erreichbar/i.test(o.text));
      const waehle = await cdp.evaluate<boolean>(`
        const s = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
        const o = [...s.querySelectorAll("optgroup")].filter((g) => g.label === "Smoke zwei").flatMap((g) => [...g.querySelectorAll("option")]).find((x) => x.textContent === "z-zwei");
        if (!o) return false;
        s.value = o.value; s.dispatchEvent(new Event("change", { bubbles: true })); return true;`);
      const nach = await pollUntil<{ text: string }>(cdp, `
        const w = ${P}.settings.choice; const s = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
        return w && w.endpointId === "zwei" && w.model === "z-zwei" ? { text: s.selectedOptions[0] ? s.selectedOptions[0].textContent : "" } : null;`, 10_000, 250).catch(() => null);
      const gespeichert = await gespeicherteWahl();
      record(GR1, gruppenOk && waehle && nach !== null && nach.text === "z-zwei" && JSON.stringify(gespeichert) === JSON.stringify({ endpointId: "zwei", model: "z-zwei" }) && flach.gruppen.length === 0 && /Automatic|Automatisch/i.test(z.erste),
        `ohne Manager ${flach.gruppen.length} Gruppen (Optionen ${JSON.stringify(flach.alle)}) · mit Manager ${z.gruppen.map((g) => `${g.label}[${g.optionen.map((o) => o.text + (o.disabled ? " (gesperrt)" : "")).join(", ")}]`).join(" · ")} · erste Option „${z.erste}“ · nach der Wahl: gewaehlt ${waehle ? "ja" : "NEIN"}, gezeigt „${nach?.text ?? "?"}“, data.json ${JSON.stringify(gespeichert)}`);
    }

    // GR2
    const vorWaise = await warte(`z.text === "z-zwei"`, 5000);
    if (vorWaise === null) unmeasured(GR2, "die Wahl z-zwei war vor dem Abschalten nicht gezeigt (GR1 hat sie nicht gesetzt): die Ausgangslage fehlt");
    else {
      const a1 = await fakeManagerAendere(cdp, { enabled: { zwei: false } });
      if ("fehler" in a1) throw new Vorbedingung(a1.fehler);
      await neuAufloesen();
      const w = await warte(`z.warn && z.wert === "" && /Automatic|Automatisch/i.test(z.text)`, 10_000);
      const waehrend = await gespeicherteWahl();
      await fakeManagerAendere(cdp, { enabled: { zwei: true } });
      await neuAufloesen();
      const zurueck = await warte(`z.text === "z-zwei" && !z.warn`, 10_000);
      if (w === null) record(GR2, false, `nach dem Abschalten von „zwei“ zeigte die Zeile kein Warnzeichen mit „Automatisch“ (vorher gezeigt „${vorWaise.text}“, Warnzeichen ${String(vorWaise.warn)}) · data.json ${JSON.stringify(waehrend)}`);
      else record(GR2, !vorWaise.warn && /switched off|abgeschaltet/i.test(w.warnText) && /zwei/.test(w.warnText) && JSON.stringify(waehrend) === JSON.stringify({ endpointId: "zwei", model: "z-zwei" }) && zurueck !== null,
        `vorher „${vorWaise.text}“ ohne Warnzeichen · abgeschaltet: gezeigt „${w.text}“, Warnzeichen „${w.warnText}“, data.json ${JSON.stringify(waehrend)} · wieder an: ${zurueck === null ? "Wahl NICHT zurueck" : `gezeigt „${zurueck.text}“, ohne Warnzeichen`}`);
    }

    // GR3
    const vorAbo = await warte(`z.gruppen.length === 3`, 5000);
    if (vorAbo === null) unmeasured(GR3, "vor der Aenderung standen nicht drei Gruppen: die Ausgangslage fehlt");
    else {
      await cdp.evaluate(`window.__tmGr3 = document.querySelector(${JSON.stringify(ZEILE_SELECT)}); return true;`);
      const a2 = await fakeManagerAendere(cdp, { entferne: ["aus"] });
      if ("fehler" in a2) throw new Vorbedingung(a2.fehler);
      const nach = await warte(`z.gruppen.length === 2 && !z.gruppen.some((g) => g.label === "Smoke aus")`, 8000);
      const gleich = await cdp.evaluate<boolean>(`const r = document.querySelector(${JSON.stringify(ZEILE_SELECT)}) === window.__tmGr3; delete window.__tmGr3; return r;`);
      record(GR3, a2.hoerer >= 1 && a2.gemeldet >= 1 && nach !== null && gleich,
        `Hoerer am Manager ${a2.hoerer}, gemeldet ${a2.gemeldet} · Gruppen vorher ${vorAbo.gruppen.length}, nachher ${nach === null ? "unveraendert/anders" : String(nach.gruppen.length)} (soll 2, ohne „Smoke aus“) · dieselbe Zeile (select) ${String(gleich)}, Panel nicht neu geoeffnet`);
    }
  } finally {
    await cdp.evaluate(`const m = window.__tmMut; if (m) { if (m.e) ${P}.llm.endpoints = m.e; if (m.s) ${P}.llm.subscribe = m.s; delete window.__tmMut; } delete window.__tmGr3; ${P}.settings.endpoints = ${JSON.stringify(vor.endpoints)}; ${P}.settings.choice = ${JSON.stringify(vor.choice)}; await ${P}.saveSettings(); return true;`).catch(() => undefined);
    await fakeManagerAus(cdp).catch(() => undefined);
    await cdp.evaluate(`${P}.llm.invalidate(); return true;`).catch(() => undefined);
    await stub.stop();
  }
}


// --- Abschnitt: Redline (Kontrast und Bild, obsidian-kit 0.89.0, Welle 34) -------------------------------------------
/** RD1: Die Trefferzeile steht in der Vorschau (`renderRedline`). Hier wird eine Probezeile mit denselben Klassen in das Panel gesetzt (die Farben stammen allein aus der `styles.css`), der Kontrast von
 *  Streichung und Einfuegung gegen den wirksamen Grund gemessen (Pixel einer Canvas-Flaeche, damit `color-mix()` jedes Format haben darf), hell und dunkel, und mit `$SHOT_DIR` ein Bild je Thema
 *  aufgenommen. Gegenprobe des Treibers: `--mutation redline` setzt die alte dunkle Einfuegung (80 statt 75 Prozent, gemessen 4,41) ein, der Punkt muss rot werden. */
async function abschnittRedline(cdp: Cdp): Promise<void> {
  const [RD1] = ABSCHNITTE.Redline!;
  const war = await cdp.evaluate<boolean>(`return document.body.classList.contains("theme-dark");`);
  const thema = (dunkel: boolean) => themaSetzen(cdp, dunkel);
  try {
    // Ein Dialog aus einem früheren Abschnitt dunkelte das Bild ab (gemessen 2026-12-25): schließen und beim Namen nennen.
    const verdeckt = await cdp.evaluate<string[]>(`return [...document.querySelectorAll(".modal-container")].map((m) => (m.querySelector(".modal-title")?.textContent || m.className).trim());`);
    await alleDialogeZu(cdp);
    await closeExtraLeaves(cdp);
    await panelOeffnen(cdp);
    const da = await pollUntil<boolean>(cdp, `return document.querySelector('.workspace-leaf-content[data-type="${VIEW_TYPE}"] .view-content') ? true : null;`, 8000, 200);
    if (da !== true) throw new Vorbedingung("kein Panel (.view-content) fuer die Redline-Probe");
    await cdp.evaluate(`
      const host = document.querySelector('.workspace-leaf-content[data-type="${VIEW_TYPE}"] .view-content');
      const probe = host.createDiv({ cls: "transmute-hit-probe" });
      const z = (cls) => { const r = probe.createDiv({ cls: "okit-redline " + cls });
        r.createSpan({ text: "Du kannst die Datei " }); r.createSpan({ cls: "okit-redline-del", text: "alte Schreibweise" }); r.createSpan({ text: " und weitere Treffer lesen." }); return r; };
      z("transmute-before");
      const r2 = probe.createDiv({ cls: "okit-redline transmute-after" });
      r2.createSpan({ text: "Du kannst die Datei " }); r2.createSpan({ cls: "okit-redline-ins", text: "neue Schreibweise" }); r2.createSpan({ text: " und weitere Treffer lesen." });
      probe.scrollIntoView({ block: "center" });
      return true;`);
    if (MUTATION_GR === "redline") await cdp.evaluate(`const st = document.createElement("style"); st.id = "tm-mut-redline"; st.textContent = ".theme-dark .okit-redline-ins { color: color-mix(in srgb, var(--color-blue) 80%, var(--text-normal)); }"; document.head.appendChild(st); return true;`);
    const messe = (dunkel: boolean) => cdp.evaluate<{ del: number; ins: number; delStrich: string; insStrich: string; grund: string; delFarbe: string; insFarbe: string }>(`
      const px = (css) => { const c = document.createElement("canvas"); c.width = c.height = 1; const x = c.getContext("2d", { willReadFrequently: true }); x.clearRect(0, 0, 1, 1); x.fillStyle = css; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 }; };
      const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
      const grund = (el) => { for (let e = el; e; e = e.parentElement) { const c = px(getComputedStyle(e).backgroundColor); if (c.a > 0.99) return c; } return px("white"); };
      const kontrast = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
      const del = document.querySelector(".transmute-hit-probe .okit-redline-del"), ins = document.querySelector(".transmute-hit-probe .okit-redline-ins");
      const g = grund(del), cd = getComputedStyle(del), ci = getComputedStyle(ins);
      return { del: kontrast(px(cd.color), g), ins: kontrast(px(ci.color), grund(ins)), delStrich: cd.textDecorationLine, insStrich: ci.textDecorationLine, grund: "rgb(" + g.r + "," + g.g + "," + g.b + ")", delFarbe: cd.color, insFarbe: ci.color };`);
    const werte: Record<string, Awaited<ReturnType<typeof messe>>> = {};
    for (const dunkel of [false, true]) {
      await thema(dunkel);
      await new Promise((r) => setTimeout(r, 300));
      werte[dunkel ? "dunkel" : "hell"] = await messe(dunkel);
      if (process.env.SHOT_DIR) {
        mkdirSync(process.env.SHOT_DIR, { recursive: true });
        const box = await boxOf(cdp, ".transmute-hit-probe", 12);
        if (box) writeFileSync(join(process.env.SHOT_DIR, `redline-${dunkel ? "dunkel" : "hell"}.png`), await capture(cdp, box, 3));
      }
    }
    const ok = Object.values(werte).every((w) => w.del >= 4.5 && w.ins >= 4.5 && /line-through/.test(w.delStrich) && /underline/.test(w.insStrich));
    const text = (k: string) => { const w = werte[k]!; return `${k}: Streichung ${w.del.toFixed(2)} (${w.delFarbe}, ${w.delStrich}), Einfuegung ${w.ins.toFixed(2)} (${w.insFarbe}, ${w.insStrich}) gegen ${w.grund}`; };
    record(RD1, ok, `${text("hell")} · ${text("dunkel")}${verdeckt.length > 0 ? ` · vorher offen: ${verdeckt.join(", ")}` : ""}${MUTATION_GR === "redline" ? " · MUTATION redline (dunkle Einfuegung 80 statt 75 Prozent)" : ""}`);
  } finally {
    await thema(war).catch(() => undefined);
    await cdp.evaluate(`document.querySelector(".transmute-hit-probe")?.remove(); document.getElementById("tm-mut-redline")?.remove(); return true;`).catch(() => undefined);
  }
}

/** G1: Das globale Modell ist abgeloest (Welle 17). Ein Altwert in der data.json steht nach dem Laden in der
 *  Endpunkt-Zeile, der Altschluessel ist aus der Datei verschwunden, die Einstellungen kennen weder eine Zeile
 *  „Model“ noch die Zeilenoption „global model“. Gegenprobe: mit dem Build von vor Welle 17 schlaegt er fehl. */
async function abschnittGlobalesModell(cdp: Cdp): Promise<void> {
  const NAME = "G1 Altwert wandert in die Zeile, kein globales Modell in den Einstellungen";
  const ALTWERT = "smoke-altmodell";
  const NAME2 = "G2 Panel-Modellwahl (ueber das Dropdown der Modellzeile) schreibt in die aktive Zeile, Automatisch leert sie";
  const pfad = `.obsidian/plugins/${PLUGIN_ID}/data.json`;
  const vor = await cdp.evaluate<string | null>(`
    return (await app.vault.adapter.exists(${JSON.stringify(pfad)})) ? await app.vault.adapter.read(${JSON.stringify(pfad)}) : null;
  `);
  try {
    const roh = vor === null ? {} : (JSON.parse(vor) as Record<string, unknown>);
    const alt = { ...roh, endpoints: [{ url: "http://127.0.0.1:1234" }], model: ALTWERT };
    await cdp.evaluate(`
      await app.vault.adapter.write(${JSON.stringify(pfad)}, ${JSON.stringify(JSON.stringify(alt))});
      await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)});
      await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)});
      return true;
    `);
    const ergebnis = await tabLesen<{ zeilenModell: unknown; hatAltschluessel: boolean; text: string; namen: string[] }>(cdp, `
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      const gespeichert = JSON.parse(await app.vault.adapter.read(${JSON.stringify(pfad)}));
      return { zeilenModell: p.settings.endpoints[0]?.model, hatAltschluessel: "model" in gespeichert || "model" in p.settings, text: tab.containerEl.textContent ?? "", namen: [...tab.containerEl.querySelectorAll(".setting-item-name")].map((n) => (n.textContent ?? "").trim()) };
    `);
    if (ergebnis === null) { unmeasured(NAME, "kein Einstellungs-Tab unter app.setting.pluginTabs gefunden"); return; }
    const keineOption = !/global model/i.test(ergebnis.text);
    const keineZeile = !ergebnis.namen.includes("Model");
    record(NAME, ergebnis.zeilenModell === ALTWERT && !ergebnis.hatAltschluessel && keineOption && keineZeile,
      `Zeilen-Modell „${String(ergebnis.zeilenModell)}“ (erwartet „${ALTWERT}“), Altschluessel ${ergebnis.hatAltschluessel ? "noch da" : "weg"}, Option „global model“ ${keineOption ? "weg" : "noch da"}, Zeile „Model“ ${keineZeile ? "weg" : "noch da"}`);
    // G2 ueber das Dropdown der Modellzeile (Kit): kein direkter `llm.setModel` mehr, der das Panel nie beruehrt haette.
    const stubG2 = await startLlmStub({ models: ["panel-wahl-smoke", "anderes-modell"] });
    try {
      await cdp.evaluate(`
        const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
        p.settings.endpoints = [{ url: ${JSON.stringify(stubG2.url)}, model: "anderes-modell" }];
        p.settings.choice = {};
        await p.saveSettings();
        p.llm.invalidate();
        await p.llm.resolve({ force: true });
        return true;
      `);
      if (!(await zeileOeffnen(cdp, "panel-wahl-smoke"))) { record(NAME2, false, "Die Modellzeile mit den Modellen des Stubs kam in 10 s nicht ins Panel"); return; }
      await zeileWaehlen(cdp, "panel-wahl-smoke");
      const gewaehlt = await pollUntil<{ gewaehlt: unknown; inUse: string }>(cdp, `
        const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
        return p.settings.endpoints[0]?.model === "panel-wahl-smoke" ? { gewaehlt: p.settings.endpoints[0].model, inUse: p.llm.modelInUse() } : null;
      `, 6_000, 200);
      await zeileWaehlen(cdp, "");
      const geleert = await pollUntil<{ geleert: unknown; inUseLeer: string; zeile: string }>(cdp, `
        const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
        return (p.settings.endpoints[0]?.model ?? "") === "" ? { geleert: p.settings.endpoints[0]?.model, inUseLeer: p.llm.modelInUse(), zeile: document.querySelector(".okit-model-bar-select")?.value ?? "?" } : null;
      `, 6_000, 200);
      record(NAME2, gewaehlt !== null && gewaehlt.gewaehlt === "panel-wahl-smoke" && gewaehlt.inUse === "panel-wahl-smoke" && geleert !== null && geleert.zeile === "",
        `Zeile nach Wahl „${String(gewaehlt?.gewaehlt ?? "nicht umgestellt")}“, modelInUse „${gewaehlt?.inUse ?? "-"}“; nach Automatisch Zeile „${String(geleert?.geleert ?? "")}“, modelInUse „${geleert?.inUseLeer ?? "-"}“, Dropdown „${geleert?.zeile ?? "nicht umgestellt"}“`);
    } finally {
      await stubG2.stop().catch(() => undefined);
    }
  } finally {
    await cdp.evaluate(`
      await app.vault.adapter.write(${JSON.stringify(pfad)}, ${JSON.stringify(vor ?? "{}")});
      await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)});
      await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)});
      return true;
    `).catch(() => undefined);
  }
}

/** Die Denk-Steuerung der Modellzeile (Kit `thinking-control` in der Zeile, seit 0.73.0 immer ein Dropdown mit den Stufen des Modells; der Knopf gilt nur ausserhalb der Zeile). Gelesen wird das `<select>`:
 *  Eintraege (Wert = Stufe), gewaehlter Wert, Sperre und `aria-label`. */
interface DenkSteuerung { da: boolean; werte: string[]; wert: string; disabled: boolean; aria: string }
const denkLese = (cdp: Cdp): Promise<DenkSteuerung> => cdp.evaluate(`
  const s = document.querySelector(".okit-model-bar .okit-thinking-control select");
  return { da: !!s, werte: s ? [...s.options].map((o) => o.value) : [], wert: s ? s.value : "", disabled: s ? s.disabled : true, aria: s ? (s.getAttribute("aria-label") ?? "") : "" };
`);
/** Waehlt eine Stufe wie ein Nutzer (Wert setzen, `change`). */
const denkWaehle = (cdp: Cdp, stufe: string): Promise<unknown> => cdp.evaluate(`
  const s = document.querySelector(".okit-model-bar .okit-thinking-control select");
  s.value = ${JSON.stringify(stufe)}; s.dispatchEvent(new Event("change", { bubbles: true })); return true;
`);
const denkStufe = (cdp: Cdp): Promise<string | null> => cdp.evaluate(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.request.thinking.structured ?? null;`);

/** Setzt den Endpunkt auf einen Stub mit LM-Studio-Pfad (sonst kennt die Verbindung kein Backend und die Modellzeile zeigt keine Stufenwahl), das Modell `modell`, und oeffnet das Panel frisch. */
async function denkPanel(cdp: Cdp, url: string, modell: string): Promise<boolean> {
  await cdp.evaluate(`
    const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    p.settings.endpoints = [{ url: ${JSON.stringify(url)}, model: ${JSON.stringify(modell)} }];
    p.settings.choice = {};
    p.settings.request.thinking.structured = "off";
    await p.saveSettings();
    p.llm.invalidate();
    await p.llm.resolve({ force: true });
    for (const l of app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})) l.detach();
    return true;
  `);
  await panelOeffnen(cdp);
  return (await pollUntil<boolean>(cdp, `return document.querySelector(".okit-model-bar .okit-thinking-control select") ? true : null;`, 10_000, 200).catch(() => null)) === true;
}

/** D1: Die Denk-Steuerung in der Modellzeile ist der Kit-Baustein (Dropdown mit den Stufen des Modells); eine Wahl schreibt `request.thinking.structured`, die Anzeige folgt, „aus“ gilt wieder.
 *  Lokales Modell mit LM-Studio-Pfad (Familie aus dem Namen: Qwen, „aus“ moeglich). Der Vorwert wird zurueckgesetzt. */
async function abschnittDenken(cdp: Cdp): Promise<void> {
  const NAME = ABSCHNITTE.Denken![0]!;
  await closeExtraLeaves(cdp);
  const vorher = await cdp.evaluate<{ eps: unknown; choice: unknown; stufe: unknown }>(`const s = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings; return { eps: s.endpoints, choice: s.choice, stufe: s.request.thinking.structured ?? null };`);
  const stub = await startLlmStub({ models: ["qwen3-8b"], kontext: { geladen: 4096 }, standard: { text: "{}" } });
  try {
    if (!(await denkPanel(cdp, stub.url, "qwen3-8b"))) { unmeasured(NAME, "keine Denk-Steuerung (.okit-thinking-control select) in der Modellzeile, obwohl der Stub einen LM-Studio-Pfad hat"); return; }
    await bereichWaehlen(cdp, "Whole note");
    const aus = await denkLese(cdp);
    await denkWaehle(cdp, "low");
    await new Promise((r) => setTimeout(r, 500));
    const an = await denkLese(cdp);
    const stufeAn = await denkStufe(cdp);
    await denkWaehle(cdp, "off");
    await new Promise((r) => setTimeout(r, 500));
    const wieder = await denkLese(cdp);
    const stufeAus = await denkStufe(cdp);
    record(NAME, aus.werte.includes("off") && aus.werte.includes("low") && aus.wert === "off" && an.wert === "low" && stufeAn === "low" && wieder.wert === "off" && stufeAus === "off" && !aus.disabled,
      `Stufen ${JSON.stringify(aus.werte)}; Ausgang ${aus.wert}; nach Wahl low: Anzeige ${an.wert}, gespeichert ${String(stufeAn)}; nach Wahl off: Anzeige ${wieder.wert}, gespeichert ${String(stufeAus)}`);
    await denkenOhneAus(cdp);
  } finally {
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vorher.eps)}; p.settings.choice = ${JSON.stringify(vorher.choice)};
      if (${JSON.stringify(vorher.stufe)} === null) delete p.settings.request.thinking.structured; else p.settings.request.thinking.structured = ${JSON.stringify(vorher.stufe)};
      await p.saveSettings(); p.llm.invalidate();
      return true;
    `).catch(() => undefined);
    await stub.stop().catch(() => undefined);
  }
}

/** D2: Ein Modell der Familie gpt-oss kennt kein „aus“ (seit code-kit 0.65.0 sendet „aus“ dort `minimal`): das Dropdown bietet statt „aus“ die niedrigste Stufe `minimal` an, ein gespeichertes „aus“
 *  wird darauf gebracht, die Steuerung bleibt bedienbar, eine Wahl schreibt. Das Modell steht in der Endpunkt-Zeile, der Vorwert wird zurueckgesetzt. */
async function denkenOhneAus(cdp: Cdp): Promise<void> {
  const NAME = ABSCHNITTE.Denken![1]!;
  const stub = await startLlmStub({ models: ["gpt-oss-20b"], kontext: { geladen: 4096 }, standard: { text: "{}" } });
  try {
    if (!(await denkPanel(cdp, stub.url, "gpt-oss-20b"))) { unmeasured(NAME, "keine Denk-Steuerung (.okit-thinking-control select) in der Modellzeile fuer gpt-oss-20b mit LM-Studio-Pfad"); return; }
    const aus = await denkLese(cdp);
    // Abnahme am Bild (nicht Teil der Bilanz): die Modellzeile mit der niedrigsten Stufe, Ablage ueber $SHOT_DIR.
    if (process.env.SHOT_DIR) {
      const box = await boxOf(cdp, ".okit-prompt-panel .okit-model-bar", 0);
      mkdirSync(process.env.SHOT_DIR, { recursive: true });
      writeFileSync(join(process.env.SHOT_DIR, "thinking-gpt-oss.png"), await capture(cdp, box ?? undefined));
    }
    await denkWaehle(cdp, "low");
    await new Promise((r) => setTimeout(r, 500));
    const an = await denkLese(cdp);
    const stufe = await denkStufe(cdp);
    record(NAME, !aus.werte.includes("off") && aus.werte[0] === "minimal" && aus.wert === "minimal" && !aus.disabled && aus.aria !== "" && an.wert === "low" && stufe === "low" && !an.disabled,
      `Stufen ${JSON.stringify(aus.werte)} (kein „off“, niedrigste „minimal“); Ausgang ${aus.wert} (gesperrt: ${aus.disabled}, aria-label „${aus.aria}“); nach Wahl low: Anzeige ${an.wert}, gespeichert ${String(stufe)}`);
  } finally {
    await stub.stop().catch(() => undefined);
  }
}

/** H1: Die Hilfe-Zeile ist die ERSTE Zeile im Einstellungs-Tab (UI-STANDARD §8), mit Text-Knopf
 *  und bug-Icon. Gelesen am geoeffneten Tab. */
async function abschnittHilfe(cdp: Cdp): Promise<void> {
  const r = await tabLesen<{ tab: boolean; name: string; buttons: number; bug: boolean }>(cdp, `
    const first = tab.containerEl.querySelector(".setting-item");
    if (!first) return { tab: true, name: "", buttons: 0, bug: false };
    return {
      tab: true,
      name: first.querySelector(".setting-item-name")?.textContent ?? "",
      buttons: first.querySelectorAll("button").length,
      bug: first.querySelector(".clickable-icon svg.bug, .clickable-icon [data-icon='bug'], .clickable-icon .lucide-bug") !== null,
    };
  `);
  if (r === null) { unmeasured("H1 Hilfe-Zeile ist die erste Zeile der Einstellungen", "kein Einstellungs-Tab unter app.setting.pluginTabs gefunden"); return; }
  const ok = (r.name === "Help" || r.name === "Hilfe") && r.buttons === 1 && r.bug;
  record("H1 Hilfe-Zeile ist die erste Zeile der Einstellungen", ok, `erste Zeile „${r.name}“, ${r.buttons} Text-Knopf, bug-Icon ${r.bug ? "da" : "fehlt"}`);
}

// --- Abschnitt: Modell fuer Diagnosen ----------------------------------------

/** DM1 bis DM3: „Warum trifft das nicht?“ mit eigenem Modell (`functions["rule:diagnose"]`). Zwei Stubs mit denselben zwei Modellen: gelesen wird das
 *  `model` der Anfrage, die wirklich ankam, nicht die Einstellung. Gewaehlt wird im Feld der Einstellungen, weil die Wahl dort an den Endpunkt gebunden wird. */
async function abschnittDiagnoseModell(cdp: Cdp): Promise<void> {
  const [DM1, DM2, DM3] = ABSCHNITTE.DiagnoseModell as [string, string, string];
  const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
  const REGEL = "regel-modell", EIGEN = "diagnose-modell";
  const pfad = `${SMOKE_DIR}/notiz-diagnose.md`;
  const antwort = { text: JSON.stringify({ regex: "foo", flags: "g", replacement: "bar", explanation: "e" }) };
  const a = await startLlmStub({ models: [REGEL, EIGEN], antwort: () => antwort });
  const b = await startLlmStub({ models: [REGEL, EIGEN], antwort: () => antwort });
  type Stub = typeof a;
  const modelle = (stub: Stub): string[] => stub.anfragen().filter((x) => x.route === "chat").map((x) => String((x.json as { model?: unknown } | null)?.model));
  const vorher = await cdp.evaluate<string>(`const s = ${P}.settings; return JSON.stringify({ endpoints: s.endpoints, choice: s.choice, functions: s.functions });`);
  const verbinde = (stub: Stub): Promise<unknown> => cdp.evaluate(`
    const p = ${P};
    p.settings.endpoints = [{ url: ${JSON.stringify(stub.url)}, model: ${JSON.stringify(REGEL)} }];
    p.settings.choice = {};
    await p.saveSettings();
    p.llm.invalidate();
    await p.llm.resolve({ force: true });
    return true;
  `);
  const gespeichert = (): Promise<string> => cdp.evaluate<string>(`return JSON.stringify(${P}.settings.functions?.["rule:diagnose"] ?? null);`);
  /** Ein Muster ohne Treffer tippen, „Warum trifft das nicht?“ klicken; liefert die Modelle der Anfragen, die dabei an `stub` gingen. */
  const diagnose = async (stub: Stub): Promise<string[]> => {
    const davor = modelle(stub).length;
    await dateiOeffnen(cdp, pfad);
    await regelTippen(cdp, "wege");
    if (!(await click(cdp, ".transmute-why"))) throw new Vorbedingung("Knopf „Warum trifft das nicht?“ nicht gefunden");
    const ende = Date.now() + 15_000;
    while (Date.now() < ende && modelle(stub).length === davor) await new Promise((r) => setTimeout(r, 200));
    return modelle(stub).slice(davor);
  };
  /** Das Feld in den Einstellungen: gezeigte Wahl, auf Wunsch vorher eine andere treffen. */
  const FELD = `document.querySelector("select[aria-label='Model for diagnoses'], select[aria-label='Modell für Diagnosen']")`;
  const zeile = async (waehle?: string): Promise<string | null> => {
    const e = await oeffnePluginEinstellungen(cdp, PLUGIN_ID);
    const sicht = e.sicht as Cdp;
    try {
      if (e.lage.art !== "abschnitte") await oeffneBereich(sicht, ["Connection", "Verbindung"]);
      const da = await pollUntil<boolean>(sicht, `const f = ${FELD}; return f && [...f.options].some((o) => o.value === ${JSON.stringify(EIGEN)}) ? true : null;`, 10_000, 200).catch(() => null);
      if (da !== true) return null;
      if (waehle !== undefined) {
        await sicht.evaluate(`const f = ${FELD}; f.value = ${JSON.stringify(waehle)}; f.dispatchEvent(new Event("change", { bubbles: true })); return true;`);
        await new Promise((r) => setTimeout(r, 600));
      }
      return await sicht.evaluate<string>(`const f = ${FELD}; return f.selectedOptions[0]?.textContent ?? "";`);
    } finally {
      await e.schliessen();
    }
  };
  try {
    await cdp.evaluate(`
      const p = ${JSON.stringify(pfad)}, body = ${JSON.stringify(WP_GROSS)};
      const da = app.vault.getAbstractFileByPath(p);
      if (da) await app.vault.modify(da, body); else await app.vault.create(p, body);
      delete ${P}.settings.functions;
      await new Promise((r) => setTimeout(r, 600));
      return true;
    `);
    await verbinde(a);
    const leer = await zeile();
    if (leer === null) throw new Vorbedingung("Zeile „Modell für Diagnosen“ mit den Modellen des Stubs kam in 10 s nicht");
    const ohne = await diagnose(a);
    record(DM1, /^(Same as the rule|Wie die Regel)/.test(leer) && ohne.join() === REGEL, `Zeile „${leer}“, Diagnose mit ${ohne.join(", ") || "(keine Anfrage)"}`);

    const gewaehlt = await zeile(EIGEN);
    const mit = await diagnose(a);
    const davor = modelle(a).length;
    await laufAnstossen(cdp, { chatCalls: () => a.zaehler().chat });
    const regel = modelle(a).slice(davor);
    record(DM2, mit.join() === EIGEN && regel.length > 0 && regel.every((m) => m === REGEL),
      `Zeile „${gewaehlt}“, gespeichert ${await gespeichert()}, Diagnose mit ${mit.join(", ") || "(keine Anfrage)"}, neue Regel mit ${regel.join(", ") || "(keine Anfrage)"}`);

    const vorWechsel = await gespeichert();
    await verbinde(b);
    const amNeuen = await diagnose(b);
    const nachWechsel = await gespeichert();
    await verbinde(a);
    const zurueck = await diagnose(a);
    record(DM3, amNeuen.join() === REGEL && vorWechsel !== "null" && nachWechsel === vorWechsel && zurueck.join() === EIGEN,
      `am neuen Endpunkt ${amNeuen.join(", ") || "(keine Anfrage)"}, gespeichert ${nachWechsel}, zurück am alten ${zurueck.join(", ") || "(keine Anfrage)"}`);
  } finally {
    await schliesseEinstellungen(cdp).catch(() => undefined);
    await a.stop().catch(() => undefined);
    await b.stop().catch(() => undefined);
    await cdp.evaluate(`
      const p = ${P}, alt = JSON.parse(${JSON.stringify(vorher)});
      for (const k of ["endpoints", "choice", "functions"]) { if (alt[k] === undefined) delete p.settings[k]; else p.settings[k] = alt[k]; }
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `);
    await neuBeginnen(cdp);
  }
}

// --- Abschnitt: Einstellungszeile „Review changes“ ---------------------------

/** CR1: Die Zeile liest den gespeicherten Wert bei jedem Zeichnen. Gemessen per echtem Klick, Schliessen, erneutem Oeffnen: zeigt die Zeile
 *  danach den alten Wert, glaubt der Nutzer „vor dem Schreiben“, waehrend das Plugin Marken in die Notiz schreibt. */
async function abschnittReviewZeile(cdp: Cdp): Promise<void> {
  const [CR1] = ABSCHNITTE.ReviewZeile!;
  const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
  const gespeichert = (): Promise<string> => cdp.evaluate<string>(`return ${P}.settings.changeReview;`);
  const vorher = await gespeichert();
  const KNOPF = `document.querySelector(".okit-segmented-btn[data-value='in-note']")`;
  const oeffne = async (): Promise<{ sicht: Cdp; schliessen: () => Promise<void>; aktiv: string | null }> => {
    const e = await oeffnePluginEinstellungen(cdp, PLUGIN_ID);
    const sicht = e.sicht as Cdp;
    if (e.lage.art !== "abschnitte") await oeffneBereich(sicht, ["Behaviour", "Verhalten"]);
    const aktiv = await pollUntil<string>(sicht, `return ${KNOPF}?.closest(".okit-segmented")?.querySelector("[aria-checked='true']")?.getAttribute("data-value") ?? null;`, 5_000, 200).catch(() => null);
    return { sicht, schliessen: e.schliessen, aktiv };
  };
  try {
    await cdp.evaluate(`${P}.settings.changeReview = "before-write"; await ${P}.saveSettings(); return true;`);
    const erst = await oeffne();
    const geklickt = await klickAusdruck(erst.sicht, KNOPF);
    await new Promise((r) => setTimeout(r, 500));
    const nachKlick = await gespeichert();
    await erst.schliessen();
    const zweit = await oeffne();
    await zweit.schliessen();
    if (erst.aktiv === null || !geklickt) {
      unmeasured(CR1, `die Zeile war nicht bedienbar: angezeigt ${erst.aktiv}, Klick ${geklickt}`);
    } else {
      record(CR1, erst.aktiv === "before-write" && nachKlick === "in-note" && zweit.aktiv === "in-note",
        `vor dem Klick angezeigt ${erst.aktiv}; nach dem Klick gespeichert ${nachKlick}; nach erneutem Oeffnen angezeigt ${zweit.aktiv}`);
    }
  } finally {
    await schliesseEinstellungen(cdp).catch(() => undefined);
    await cdp.evaluate(`${P}.settings.changeReview = ${JSON.stringify(vorher)}; await ${P}.saveSettings(); return true;`);
  }
}

// --- Abschnitt: Hub ----------------------------------------------------------

/** Tab-Leiste und Bibliothek (0.13.0): der Hub wird einmal gebaut, die Bibliothek zeichnet beim
 *  Oeffnen neu. Die gespeicherten Regeln stellt der Treiber selbst (und gibt sie zurueck). */
async function abschnittHub(cdp: Cdp): Promise<void> {
  const pfad = `${SMOKE_DIR}/notiz-hub.md`;
  await cdp.evaluate(`
    const p = ${JSON.stringify(pfad)};
    const body = "Zeile mit ${ALT}.\\n";
    const vorhanden = app.vault.getAbstractFileByPath(p);
    if (vorhanden) await app.vault.modify(vorhanden, body);
    else await app.vault.create(p, body);
    return true;
  `);
  await dateiOeffnen(cdp, pfad);
  const worker = await cdp.evaluate<string>(`
    return await new Promise((fertig) => {
      try {
        const url = URL.createObjectURL(new Blob(["postMessage('da')"], { type: "text/javascript" }));
        const w = new Worker(url);
        const ende = (t) => { w.terminate(); URL.revokeObjectURL(url); fertig(t); };
        w.onmessage = (e) => ende(e.data);
        w.onerror = (e) => ende("Fehler: " + e.message);
        setTimeout(() => ende("keine Antwort"), 3000);
      } catch (e) { fertig("Ausnahme: " + e.message); }
    });
  `);
  record("W1 Blob-Worker startet im Renderer (ohne ihn lehnt die Absicherung ungeprüfte Muster ab)", worker === "da", `Antwort: ${worker}`);
  const vorher = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.presets;`);
  try {
    // Eine stehende Meldung eines frueheren Abschnitts (Fenster: „the result is ready“) liegt ueber der Tab-Leiste und faengt den Klick ab (Welle 46: T2 und T3 rot).
    await clearNotices(cdp);
    await setPluginSetting(cdp, PLUGIN_ID, "presets", [{ id: "smoke-p", name: "Smoke-Regel", regex: ALT, flags: "g", replacement: NEU }]);
    // Bereich "Notiz" (Position 0) und zurueck in den Arbeitsbereich, falls ein Vorgaenger woanders stand.
    await click(cdp, ".okit-hub-tab[data-tab='work']");
    await click(cdp, ".transmute-scope-btn", 0);

    const leiste = await cdp.evaluate<{ tabs: string[]; icons: number[]; aktiv: string | null }>(`
      const tabs = [...document.querySelectorAll(".okit-hub-tab")];
      return {
        tabs: tabs.map((t) => t.getAttribute("data-tab") + ":" + (t.querySelector(".okit-hub-tab-label")?.textContent ?? "")),
        icons: tabs.map((t) => t.querySelector(".okit-hub-tab-icon")?.innerHTML.length ?? 0),
        aktiv: document.querySelector(".okit-hub-tab.is-active")?.getAttribute("data-tab") ?? null,
      };
    `);
    record(
      "T1 Hub-Leiste: drei Tabs, Icons gerendert, Arbeitsbereich aktiv",
      leiste.tabs.length === 3 && leiste.icons.every((n) => n > 0) && leiste.aktiv === "work",
      `Tabs ${leiste.tabs.join(" | ")}; Icon-HTML-Laengen ${leiste.icons.join("/")}; aktiv ${leiste.aktiv}`,
    );

    await click(cdp, ".okit-hub-tab[data-tab='library']");
    const zeilen = await cdp.evaluate<{ aktiv: string | null; name: string; muster: string; ersatz: string; knoepfe: number; sichtbar: boolean }>(`
      const row = document.querySelector(".transmute-library-row");
      const panel = document.querySelector(".transmute-library")?.closest(".okit-hub-panel");
      return {
        aktiv: document.querySelector(".okit-hub-tab.is-active")?.getAttribute("data-tab") ?? null,
        name: row?.querySelector(".transmute-library-name")?.textContent ?? "",
        muster: row?.querySelector(".transmute-library-pattern")?.textContent ?? "",
        ersatz: row?.querySelector(".transmute-library-replacement")?.textContent ?? "",
        knoepfe: row ? row.querySelectorAll("button").length : 0,
        sichtbar: !!panel && !panel.classList.contains("is-hidden"),
      };
    `);
    record(
      "T2 Bibliothek listet die gespeicherte Regel mit Ausfuehren-Knopf",
      zeilen.aktiv === "library" && zeilen.sichtbar && zeilen.name === "Smoke-Regel" && zeilen.muster === `/${ALT}/g` && zeilen.ersatz.includes(NEU.replace(/ /g, "␣")) && zeilen.knoepfe === 1,
      `aktiv ${zeilen.aktiv}, sichtbar ${zeilen.sichtbar}, „${zeilen.name}“ ${zeilen.muster}, Ersetzung „${zeilen.ersatz}“, ${zeilen.knoepfe} Knopf`,
    );

    await click(cdp, ".transmute-library-row .transmute-preset-btn");
    await cdp.evaluate("await new Promise((r) => setTimeout(r, 700)); return true;");
    const danach = await cdp.evaluate<{ aktiv: string | null; regex: string | null; ersetzung: string | null }>(`
      return {
        aktiv: document.querySelector(".okit-hub-tab.is-active")?.getAttribute("data-tab") ?? null,
        regex: document.querySelector(".transmute-regex")?.value ?? null,
        ersetzung: document.querySelector(".transmute-replacement-input")?.value ?? null,
      };
    `);
    record(
      "T3 Ausfuehren wechselt in den Arbeitsbereich und setzt die Regel",
      danach.aktiv === "work" && danach.regex === ALT && danach.ersetzung === NEU,
      `aktiv ${danach.aktiv}, Muster „${danach.regex}“, Ersetzung „${danach.ersetzung}“`,
    );

    // Höhe der Trefferliste: ans Ende der Liste gerollt, sichtbarer Anteil am Rollbereich (Ziel: mindestens die Hälfte).
    const hoehe = await cdp.evaluate<{ liste: number; sichtbar: number; bereich: number; fenster: number }>(`
      const list = document.querySelector(".transmute-hits");
      list?.scrollIntoView({ block: "start" });
      await new Promise((r) => setTimeout(r, 300));
      let box = list?.parentElement;
      while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
      const l = list?.getBoundingClientRect(), b = box?.getBoundingClientRect();
      const end = document.querySelector(".okit-prompt-panel-end")?.getBoundingClientRect();
      const unten = l && b ? Math.min(l.bottom, b.bottom, end && getComputedStyle(document.querySelector(".okit-prompt-panel-end")).position === "sticky" ? end.top : b.bottom) : 0;
      return { liste: Math.round(l?.height ?? 0), sichtbar: l && b ? Math.round(unten - Math.max(l.top, b.top)) : 0, bereich: Math.round(b?.height ?? 0), fenster: window.innerHeight };
    `);
    record(
      "T4 Trefferliste bekommt mindestens die halbe Hoehe der Seitenleiste (oder ist kuerzer als diese)",
      hoehe.bereich > 0 && hoehe.liste > 0 && (hoehe.sichtbar >= hoehe.bereich / 2 || hoehe.sichtbar >= hoehe.liste - 1),
      `Liste ${hoehe.liste}px, sichtbar ${hoehe.sichtbar}px, Rollbereich ${hoehe.bereich}px, Fenster ${hoehe.fenster}px`,
    );

    // „In Bibliothek speichern“: eine geaenderte Ersetzung wird ein neuer Eintrag.
    await setPluginSetting(cdp, PLUGIN_ID, "presets", []);
    await click(cdp, ".transmute-save-preset");
    const gespeichert = await cdp.evaluate<{ regex: string; replacement: string; name: string }[]>(`
      await new Promise((r) => setTimeout(r, 400));
      const input = document.querySelector(".modal input");
      if (input) { input.value = "Smoke-Gespeichert"; input.dispatchEvent(new Event("input")); }
      document.querySelector(".modal button.mod-cta")?.click();
      await new Promise((r) => setTimeout(r, 500));
      return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.presets;
    `);
    record(
      "T5 In Bibliothek speichern legt Muster und Ersetzung an",
      gespeichert.length === 1 && gespeichert[0]?.regex === ALT && gespeichert[0]?.replacement === NEU && gespeichert[0]?.name === "Smoke-Gespeichert",
      JSON.stringify(gespeichert),
    );

    await click(cdp, ".okit-hub-tab[data-tab='cheat']");
    const zettel = await cdp.evaluate<{ zeilen: number; imArbeitsbereich: boolean }>(`
      return {
        zeilen: document.querySelectorAll(".transmute-cheatsheet .transmute-cheat-row").length,
        imArbeitsbereich: !!document.querySelector(".transmute-panel .transmute-cheatsheet"),
      };
    `);
    record("T6 Spickzettel steht im eigenen Tab", zettel.zeilen > 10 && !zettel.imArbeitsbereich, `${zettel.zeilen} Zeilen, im Arbeitsbereich ${zettel.imArbeitsbereich}`);
  } finally {
    await setPluginSetting(cdp, PLUGIN_ID, "presets", vorher);
    await click(cdp, ".okit-hub-tab[data-tab='work']");
    await cdp.evaluate(`app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk.panelHost.startNew(); return true;`);
  }
}

// --- Abschnitt: i18n ---------------------------------------------------------

/** Sprache des Panels — fuer die Knoepfe, deren Beschriftung gelesen werden muss. */
async function panelSprache(cdp: Cdp): Promise<"de" | "en"> {
  const roh = await cdp.evaluate<string>(
    `return document.documentElement.lang || (window.localStorage && localStorage.getItem("language")) || "en";`,
  );
  return roh.startsWith("de") ? "de" : "en";
}

/** Ein fehlender Uebersetzungs-Schluessel ist in Obsidian NICHT leer: `t()` faellt auf
 *  den Schluessel zurueck, und `view.scope.vault` sieht im Panel aus wie ein String.
 *  Gesucht wird deshalb nach dem Muster, nicht nach einer Wortliste. */
async function abschnittI18n(cdp: Cdp): Promise<void> {
  const roh = await cdp.evaluate<string>(`
    const panel = document.querySelector(".transmute-panel");
    if (!panel) return "";
    const treffer = (panel.innerText.match(/\\b(view|set|error|status)\\.[a-zA-Z][a-zA-Z.]+/g) || []);
    return [...new Set(treffer)].join(", ");
  `);
  record("Panel zeigt keinen rohen Uebersetzungs-Schluessel", roh === "", roh === "" ? "sauber" : `gefunden: ${roh}`);
}

// --- Ablauf ------------------------------------------------------------------

/**
 * Ein Abschnitt, der mittendrin wirft, hinterlaesst eine **vierte** Kategorie: seine
 * restlichen Pruefpunkte sind weder gruen noch rot noch uebersprungen — sie werden nie
 * angelegt. Eine Bilanz, die ueber `checks` summiert, zaehlt sie folglich gar nicht und
 * meldet „N/N gruen"; gemeint ist „alles, was ich geschafft habe, war gruen".
 *
 * Der Absturz ist dabei laut (Stacktrace, Exit-Code), steht aber UNTER der Bilanzzeile —
 * und gelesen wird die Bilanz. Deshalb faengt jeder Abschnitt seine eigenen Ausnahmen und
 * macht daraus einen ROTEN Pruefpunkt, statt sie nach oben durchzureichen.
 *
 * Uebernommen aus vault-crews (Lesson 2026-09-02, `f174737`): dort meldete der Treiber
 * „20/20 gemessene Pruefpunkte gruen", waehrend die drei Punkte, wegen derer der Abschnitt
 * existierte, nie liefen. Dieses Repo war eines der neun ohne solchen Fang.
 */
// --- Abschnitt: Wachstumsprobe im Worker -------------------------------------

/** Beide kommen durch die festen Risikoregeln (`compileRule`), nur die Wachstumsprobe trennt sie (mit dem Kit-Modul `regex-probe` in Node nachgemessen, 2026-12-24:
 *  das erste faellt, das zweite besteht). Die Probe laeuft fuer jedes Muster: WP1 bis WP3 laden aus der Bibliothek, WP4 und WP5 tippen ueber „oder Regex selbst schreiben“. */
const WP_BOESE = "(a+)(a+)(a+)(a+)x";
const WP_HARMLOS = "(a+)(b+)(c+)(d+)x";
/** Ein zweites harmloses, noch nie bewiesenes Muster: nach einem Erfolg merkt sich das Fenster (Muster, Text) und probt nicht erneut. */
const WP_UNGEPROBT = "(d+)(c+)x";
const WP_TEXT = "Probe abcdx und aabbccddx, dazu aaaax und ddccx.\n";
const WP_ERWARTET = "Probe dcba und ddccbbaa, dazu aaaax und ddccx.\n";
const WP_STILLSTAND_MS = 100;
/** Abgelehnt an den kuenstlichen Zeilen der Wachstumsprobe. */
const WP_WAECHST = /On just \d+ characters this pattern already took \d+ ms|Schon auf \d+ Zeichen brauchte dieses Muster \d+ ms/;
/** Abgelehnt am Text der Notiz selbst; die laengste Zeile hat 3000 Zeichen (`WP_ABSATZ`). */
const WP_NICHT_FERTIG = /did not finish on this text within \d+ ms.*\(3000 characters\)|auf diesem Text nicht innerhalb von \d+ ms fertig.*\(3000 Zeichen\)/;
const WP_GETIPPT_BOESE = "(.*),(.*),(.*);";
const WP_GETIPPT_HARMLOS = "(c+)(d+)x";
/** Ein Absatz mit 3000 Zeichen, voller Kommas und ohne Semikolon: der schlechteste Fall fuer das Muster oben. */
const WP_ABSATZ = `${"eins, zwei, drei, ".repeat(200).slice(0, 3000)}\n`;
/** Ein Treffer vor und einer hinter einer Zeile von 5000 Zeichen. */
const WP_LANG = `Probe cdx.\n${"a".repeat(5000)} ccddx\n`;
/** Nur die Schreibweise steht dem Treffer im Weg, in Zeile 2. */
const WP_GROSS = "Erste Zeile.\nHier steht WEGE gross.\n";
const WP_UNGEPRUEFT = /no background worker could be started to check it|kein Hintergrundprozess starten, der es prüft/;

/** Laengste Luecke zwischen zwei Takten eines 5-ms-Zeitgebers auf dem Hauptfaden. */
async function stillstandStarten(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    const m = { max: 0, last: performance.now() };
    m.id = window.setInterval(() => { const n = performance.now(); m.max = Math.max(m.max, n - m.last); m.last = n; }, 5);
    window.__tmStall = m;
    await new Promise((r) => setTimeout(r, 50));
    m.max = 0;
    return true;
  `);
}

async function stillstandStoppen(cdp: Cdp): Promise<number> {
  return cdp.evaluate<number>(`
    await new Promise((r) => setTimeout(r, 50));
    window.clearInterval(window.__tmStall.id);
    return Math.round(window.__tmStall.max);
  `);
}

/** Alle Markdown-Dateien des Vaults samt Inhalt. */
async function vaultInhalt(cdp: Cdp): Promise<Map<string, string>> {
  return new Map(JSON.parse(await cdp.evaluate<string>(`
    const files = app.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path));
    const out = [];
    for (const f of files) out.push([f.path, await app.vault.read(f)]);
    return JSON.stringify(out);
  `)) as [string, string][]);
}

/** Was sich seit `davor` geaendert hat, auf der Platte und im Editor der offenen Notiz; leer heisst unveraendert. */
async function geaendert(cdp: Cdp, davor: ReadonlyMap<string, string>, pfad: string, erwartet: string): Promise<string[]> {
  const jetzt = await vaultInhalt(cdp);
  const kurz = (t: string | null | undefined): string => (t == null ? "(fehlt)" : `„${t.slice(0, 80)}“`);
  const out = [...new Set([...davor.keys(), ...jetzt.keys()])].filter((p) => davor.get(p) !== jetzt.get(p)).map((p) => `Platte ${p}: ${kurz(davor.get(p))} -> ${kurz(jetzt.get(p))}`);
  const puffer = await dateiPufferInhalt(cdp, pfad);
  if (puffer !== erwartet) out.push(`Editor ${pfad}: ${kurz(puffer)} statt ${kurz(erwartet)}`);
  return out;
}

const dateiBefund = (anders: readonly string[]): string => (anders.length === 0 ? "Dateien unveraendert" : `GEAENDERT: ${anders.join("; ")}`);

/** Der Editor speichert verzoegert: erst wenn die Platte den Text traegt, darf die naechste Szene die Datei neu schreiben. */
async function gespeichert(cdp: Cdp, pfad: string, text: string): Promise<boolean> {
  return (await pollUntil<boolean>(cdp, `
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(pfad)});
    return f && (await app.vault.read(f)) === ${JSON.stringify(text)} ? true : null;
  `, 10_000, 200)) === true;
}

type WpStand = { treffer: number; problem: string | null; meldung: string };

/** Ein Muster als einzige gespeicherte Regel ablegen und ueber die Bibliothek laden; wartet, bis die Runde nicht mehr auf die Probe wartet. */
async function regelLaden(cdp: Cdp, regex: string, replacement: string, messen: boolean): Promise<{ stand: WpStand | null; stillstand: number; dauer: number }> {
  await setPluginSetting(cdp, PLUGIN_ID, "presets", [{ id: "smoke-wp", name: "Smoke-Wachstum", regex, flags: "g", replacement }]);
  await clearNotices(cdp);
  await click(cdp, ".okit-hub-tab[data-tab='work']");
  await neuBeginnen(cdp);
  await click(cdp, ".transmute-scope-btn", 0);
  await click(cdp, ".okit-hub-tab[data-tab='library']");
  if (messen) await stillstandStarten(cdp);
  const start = Date.now();
  if (!(await click(cdp, ".transmute-library-row .transmute-preset-btn"))) throw new Vorbedingung("Ausfuehren-Knopf der Bibliothek nicht gefunden");
  const stand = await pollUntil<WpStand>(cdp, `
    const s = window.__tm.state(), v = s.versions[s.active];
    if (!v || v.rule.regex !== ${JSON.stringify(regex)} || v.pending === true) return null;
    return { treffer: v.hits.length, problem: v.problem?.kind ?? null, meldung: document.querySelector(".transmute-problem")?.textContent ?? "" };
  `, 10_000, 100);
  const dauer = Date.now() - start;
  return { stand: stand ?? null, stillstand: messen ? await stillstandStoppen(cdp) : 0, dauer };
}

const wpBeschreibung = (s: WpStand | null): string => (s === null ? "keine Runde nach 10 s" : `Problem ${s.problem}, ${s.treffer} Treffer, Meldung „${s.meldung}“`);

/** Ein Muster Zeichen fuer Zeichen in eine neue Handregel tippen und auf das Probeergebnis warten; `dauer` zaehlt ab dem letzten Anschlag, der Stillstand ab dem ersten. */
async function regelTippen(cdp: Cdp, regex: string): Promise<{ stand: WpStand | null; stillstand: number; dauer: number }> {
  await clearNotices(cdp);
  await click(cdp, ".okit-hub-tab[data-tab='work']");
  await neuBeginnen(cdp);
  await click(cdp, ".transmute-scope-btn", 0);
  if (!(await click(cdp, ".transmute-manual-link"))) throw new Vorbedingung("Knopf „oder Regex selbst schreiben“ nicht gefunden");
  await eingabeOeffnen(cdp);
  await stillstandStarten(cdp);
  const getippt = await cdp.evaluate<boolean>(`
    const text = ${JSON.stringify(regex)};
    for (let i = 1; i <= text.length; i++) {
      const el = document.querySelector(".transmute-regex");
      if (!el) return false;
      el.value = text.slice(0, i);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
    }
    return true;
  `);
  if (!getippt) throw new Vorbedingung("Regel-Feld verschwand beim Tippen");
  const start = Date.now();
  const stand = await pollUntil<WpStand>(cdp, `
    const s = window.__tm.state(), v = s.versions[s.active];
    if (!v || v.rule.regex !== ${JSON.stringify(regex)} || v.pending === true) return null;
    return { treffer: v.hits.length, problem: v.problem?.kind ?? null, meldung: document.querySelector(".transmute-problem")?.textContent ?? "" };
  `, 15_000, 50);
  const dauer = Date.now() - start;
  return { stand: stand ?? null, stillstand: await stillstandStoppen(cdp), dauer };
}

/** Ein getipptes Muster ohne Treffer diagnostizieren lassen: Befund im Fenster und in der Anfrage an den LLM-Stub. */
async function diagnosePruefen(cdp: Cdp, pfad: string, schreiben: (text: string) => Promise<unknown>, name: string): Promise<void> {
  const MODELL = "stub-modell";
  const stub = await startLlmStub({ models: [MODELL], antwort: () => ({ text: "Es liegt an der Schreibweise.", model: MODELL }) });
  const vor = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.endpoints;`);
  try {
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = [{ url: ${JSON.stringify(stub.url)}, model: ${JSON.stringify(MODELL)} }];
      await p.saveSettings();
      p.llm.invalidate();
      await p.llm.resolve({ force: true });
      return true;
    `);
    await schreiben(WP_GROSS);
    await dateiOeffnen(cdp, pfad);
    const getippt = await regelTippen(cdp, "wege");
    if (!(await click(cdp, ".transmute-why"))) throw new Vorbedingung("Knopf „Warum trifft das nicht?“ nicht gefunden");
    const zeile = await pollUntil<string>(cdp, `
      return [...document.querySelectorAll(".transmute-finding")].map((e) => e.textContent).find((t) => /upper- and lowercase|Groß- und Kleinschreibung/.test(t)) ?? null;
    `, 20_000, 200);
    const anfrage = stub.letzte("chat")?.body ?? "";
    const imFenster = /(Line|Zeile) 2\b/.test(zeile ?? "");
    const inAnfrage = /lowercase are ignored.{0,12}in line 2\./.test(anfrage);
    record(name, getippt.stand?.treffer === 0 && getippt.stand.problem === null && imFenster && inAnfrage,
      `${wpBeschreibung(getippt.stand)}; Befund „${zeile ?? "(keiner)"}“; Anfrage nennt ihn=${inAnfrage}`);
  } finally {
    await stub.stop().catch(() => undefined);
    await cdp.evaluate(`
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.settings.endpoints = ${JSON.stringify(vor)};
      await p.saveSettings();
      p.llm.invalidate();
      return true;
    `);
  }
}

async function abschnittWachstum(cdp: Cdp): Promise<void> {
  const [WP1, WP2, WP3, WP4, WP5, WP6, WP7] = ABSCHNITTE.Wachstum as [string, string, string, string, string, string, string];
  const pfad = `${SMOKE_DIR}/notiz-wachstum.md`;
  const schreiben = (text: string = WP_TEXT): Promise<unknown> => cdp.evaluate(`
    const p = ${JSON.stringify(pfad)}, body = ${JSON.stringify(text)};
    const vorhanden = app.vault.getAbstractFileByPath(p);
    if (vorhanden) await app.vault.modify(vorhanden, body);
    else await app.vault.create(p, body);
    await new Promise((r) => setTimeout(r, 600));
    return true;
  `);
  const vorher = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.presets;`);
  try {
    await schreiben();
    await dateiOeffnen(cdp, pfad);

    // Gegenprobe des Messgeraets: ein absichtlich 300 ms belegter Hauptfaden muss zu sehen sein, sonst sagt „unter 100 ms“ nichts.
    await stillstandStarten(cdp);
    await cdp.evaluate(`const t = performance.now(); while (performance.now() - t < 300); return true;`);
    const geeicht = await stillstandStoppen(cdp);

    const davor = await vaultInhalt(cdp);
    const boese = await regelLaden(cdp, WP_BOESE, "y", true);
    const bleibt = await geaendert(cdp, davor, pfad, WP_TEXT);
    if (geeicht < 250) unmeasured(WP1, `Stillstandsmessung sieht einen 300-ms-Block nur als ${geeicht} ms`);
    else record(WP1,
      boese.stand?.problem === "too-slow" && boese.stand.treffer === 0 && WP_WAECHST.test(boese.stand.meldung) && boese.stillstand < WP_STILLSTAND_MS && bleibt.length === 0,
      `${wpBeschreibung(boese.stand)}; laengster Stillstand ${boese.stillstand} ms (Eichblock ${geeicht} ms), Ergebnis nach ${boese.dauer} ms; ${dateiBefund(bleibt)}`);

    const harmlos = await regelLaden(cdp, WP_HARMLOS, "$4$3$2$1", false);
    await anwendenKlicken(cdp);
    await pruefDialogBestaetigen(cdp);
    const danach = await dateiPufferInhalt(cdp, pfad);
    record(WP2, harmlos.stand?.problem === null && harmlos.stand.treffer === 2 && danach === WP_ERWARTET, `${wpBeschreibung(harmlos.stand)}; Notiz „${danach}“`);

    if (danach !== null && !(await gespeichert(cdp, pfad, danach))) throw new Vorbedingung("die Notiz aus WP2 steht nach 10 s nicht auf der Platte");
    await schreiben();
    await dateiOeffnen(cdp, pfad);
    const davorOhne = await vaultInhalt(cdp);
    await cdp.evaluate(`window.__tmWorker = window.Worker; window.Worker = function () { throw new Error("smoke: kein Worker"); }; return true;`);
    try {
      const ohne = await regelLaden(cdp, WP_UNGEPROBT, "y", false);
      const still = await geaendert(cdp, davorOhne, pfad, WP_TEXT);
      record(WP3, ohne.stand?.problem === "unchecked" && ohne.stand.treffer === 0 && WP_UNGEPRUEFT.test(ohne.stand.meldung) && still.length === 0,
        `${wpBeschreibung(ohne.stand)}; ${dateiBefund(still)}`);
    } finally {
      await cdp.evaluate(`window.Worker = window.__tmWorker; delete window.__tmWorker; return true;`);
    }

    await schreiben(WP_ABSATZ);
    await dateiOeffnen(cdp, pfad);
    const davorGetippt = await vaultInhalt(cdp);
    const getippt = await regelTippen(cdp, WP_GETIPPT_BOESE);
    const unveraendert = await geaendert(cdp, davorGetippt, pfad, WP_ABSATZ);
    if (geeicht < 250) unmeasured(WP4, `Stillstandsmessung sieht einen 300-ms-Block nur als ${geeicht} ms`);
    else record(WP4,
      getippt.stand?.problem === "too-slow" && getippt.stand.treffer === 0 && WP_NICHT_FERTIG.test(getippt.stand.meldung) && getippt.stillstand < WP_STILLSTAND_MS && unveraendert.length === 0,
      `${wpBeschreibung(getippt.stand)}; laengster Stillstand ${getippt.stillstand} ms, Ablehnung ${getippt.dauer} ms nach dem letzten Anschlag; ${dateiBefund(unveraendert)}`);

    await schreiben();
    await dateiOeffnen(cdp, pfad);
    const leicht = await regelTippen(cdp, WP_GETIPPT_HARMLOS);
    if (geeicht < 250) unmeasured(WP5, `Stillstandsmessung sieht einen 300-ms-Block nur als ${geeicht} ms`);
    else record(WP5, leicht.stand?.problem === null && leicht.stand.treffer === 2 && leicht.stillstand < WP_STILLSTAND_MS,
      `${wpBeschreibung(leicht.stand)}; Treffer ${leicht.dauer} ms nach dem letzten Anschlag; laengster Stillstand ${leicht.stillstand} ms`);

    await schreiben(WP_LANG);
    await dateiOeffnen(cdp, pfad);
    const lang = await regelTippen(cdp, WP_GETIPPT_HARMLOS);
    const abgeschnitten = await count(cdp, ".transmute-warning");
    record(WP6, lang.stand?.problem === null && lang.stand.treffer === 2 && abgeschnitten === 0, `${wpBeschreibung(lang.stand)}; Warnzeilen ${abgeschnitten}`);

    await diagnosePruefen(cdp, pfad, schreiben, WP7);
  } finally {
    await setPluginSetting(cdp, PLUGIN_ID, "presets", vorher);
    await click(cdp, ".okit-hub-tab[data-tab='work']");
    await neuBeginnen(cdp);
  }
}

async function abschnitt(name: string, lauf: () => Promise<void>): Promise<void> {
  if (NUR !== undefined && NUR !== null && name !== NUR) return;
  try {
    await lauf();
  } catch (fehler) {
    const grund = fehler instanceof Error ? fehler.message.split("\n")[0] : String(fehler);
    // Ein Abschnittsfehler ist kein Befund am Prueflings, sondern eine Messung, die nicht
    // stattgefunden hat: die noch offenen Punkte des Abschnitts zaehlen als „nichts gemessen".
    offeneUnmeasured(name, fehler instanceof Vorbedingung ? grund : `Abschnitt „${name}" abgebrochen: ${grund}`);
  }
}

// --- Abschnitt: Modellzeile (Kit-Baustein im Panel) ---------------------------------------------------

const ZEILE_SELECT = ".okit-model-bar .okit-model-bar-select";

/** Panel frisch oeffnen (Blatt zu, neu auf) und warten, bis die Modellzeile `erwartet` als Option fuehrt. */
async function zeileOeffnen(cdp: Cdp, erwartet: string): Promise<boolean> {
  await closeExtraLeaves(cdp);
  // Das Panel-Blatt der Seitenleiste bleibt von `closeExtraLeaves` unberuehrt und traegt seine Liste vom Oeffnen: zu, damit ein frisches Panel
  // gegen den jetzigen Endpunkt baut (Gattung des Zustandslecks, slide-deck `d5bad02`; wie D2).
  await cdp.evaluate(`
    for (const l of app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})) l.detach();
    app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].llm.invalidate();
    return true;
  `);
  await panelOeffnen(cdp);
  const da = await pollUntil<boolean>(cdp, `
    const sel = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
    return sel && [...sel.options].some((o) => o.value === ${JSON.stringify(erwartet)} || o.value.endsWith("\u0001" + ${JSON.stringify(erwartet)})) ? true : null;
  `, 10_000, 200);
  if (da !== true) {
    const stand = await cdp.evaluate<string>(`
      const sel = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
      return JSON.stringify({ leaves: app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)}).length, host: !!document.querySelector(".okit-prompt-panel .okit-model-bar"),
        optionen: sel ? [...sel.options].map((o) => o.value) : null, erwartet: ${JSON.stringify(erwartet)} });
    `);
    console.log(`  Modellzeile nicht wie erwartet: ${stand}`);
  }
  return da === true;
}

/** Eine Option des Dropdowns waehlen, wie es ein Nutzer tut (Wert setzen, `change`). */
async function zeileWaehlen(cdp: Cdp, wert: string): Promise<void> {
  await cdp.evaluate(`
    const sel = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
    // Mit Gruppen (Kit 0.87.0) tragen die Eintraege kodierte Werte (Endpunkt, Trenner, Modell): gewaehlt wird der Eintrag, dessen Modell passt; "" ist „Automatisch“.
    const o = ${JSON.stringify(wert)} === "" ? [...sel.options].find((x) => x.value === "") : [...sel.options].find((x) => x.value === ${JSON.stringify(wert)} || x.value.endsWith("\u0001" + ${JSON.stringify(wert)}));
    sel.value = o ? o.value : ${JSON.stringify(wert)};
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  `);
}

/** MZ1–MZ4: die Modellzeile im Panel (Kit `buildModelBar`). Die Zeile steht AUSSERHALB des Bereichs, den `renderPanel` bei jedem
 *  Voll-Draw leert (MZ2 misst das), ist waehrend der Erzeugung gesperrt (MZ3) und liest die Familie fuer den Denk-Knopf aus der
 *  Quelle, nicht aus dem Modellnamen (MZ4). Das Panel loest nur beim Oeffnen auf: nach jeder Aenderung am Manager Blatt zu und neu auf. */
async function abschnittModellzeile(cdp: Cdp): Promise<void> {
  const [MZ1, MZ2, MZ3, MZ4] = ABSCHNITTE.Modellzeile!;
  const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
  const draft = { regex: "foo", flags: "", replacement: "bar", explanation: "e" };
  const vor = await cdp.evaluate<{ endpoints: unknown; choice: unknown; request: unknown }>(`const s = ${P}.settings; return { endpoints: s.endpoints, choice: s.choice, request: s.request };`);
  const stellWieder = (): Promise<unknown> => cdp.evaluate(`
    const p = ${P};
    p.settings.endpoints = ${JSON.stringify(vor.endpoints)};
    p.settings.choice = ${JSON.stringify(vor.choice)};
    p.settings.request = ${JSON.stringify(vor.request)};
    await p.saveSettings();
    p.llm.invalidate();
    return true;
  `).catch(() => undefined);
  const stub = await startLlmStub({
    models: ["mz-a", "mz-b"], verzoegerungMs: 2500, standard: { text: JSON.stringify(draft) },
  });
  try {
    // ---- MZ1: Fake-Manager mit zwei Modellen
    await fakeManagerEin(cdp, stub.url);
    await cdp.evaluate(`${P}.settings.choice = {}; await ${P}.saveSettings(); ${P}.llm.invalidate(); return true;`);
    if (!(await zeileOeffnen(cdp, MANAGER_CHOICE_MODEL))) {
      record(MZ1, false, "Die Modellzeile mit den Modellen des Managers kam in 10 s nicht ins Panel");
    } else {
      const start = await cdp.evaluate<{ texte: string[]; werte: string[] }>(`
        const sel = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
        return { texte: [...sel.options].map((o) => o.textContent), werte: [...sel.options].map((o) => o.value) };
      `);
      await zeileWaehlen(cdp, MANAGER_CHOICE_MODEL);
      const gewaehlt = await pollUntil<{ choice: unknown; inUse: string }>(cdp, `
        const p = ${P};
        // Mit Gruppen (Kit 0.87.0) schreibt setChoice die Wahl, dann loest die Verbindung neu auf: modelInUse() zieht erst danach nach, beides gehoert zur Bedingung.
        return p.settings.choice?.model === ${JSON.stringify(MANAGER_CHOICE_MODEL)} && p.llm.modelInUse() === ${JSON.stringify(MANAGER_CHOICE_MODEL)} ? { choice: p.settings.choice.model, inUse: p.llm.modelInUse() } : null;
      `, 6_000, 200);
      await zeileWaehlen(cdp, "");
      const leer = await pollUntil<{ choice: unknown }>(cdp, `
        const p = ${P};
        return (p.settings.choice?.model ?? "") === "" ? { choice: p.settings.choice?.model ?? "" } : null;
      `, 6_000, 200);
      start.werte = start.werte.map((v) => { const i = v.lastIndexOf("\u0001"); return v.startsWith("\u0001") && i > 0 ? v.slice(i + 1) : v; });   // kodierte Werte der Gruppen auf das Modell gekuerzt
      const auto = start.texte[start.werte.indexOf("")] ?? "";
      record(MZ1,
        start.werte.includes(MANAGER_DEFAULT_MODEL) && start.werte.includes(MANAGER_CHOICE_MODEL) && auto.includes(MANAGER_DEFAULT_MODEL)
          && gewaehlt !== null && gewaehlt.inUse === MANAGER_CHOICE_MODEL && leer !== null,
        `Optionen ${JSON.stringify(start.texte)}; Automatisch „${auto}“; nach Wahl choice.model „${String(gewaehlt?.choice ?? "nicht gesetzt")}“ (modelInUse „${gewaehlt?.inUse ?? "-"}“); nach Automatisch choice.model „${String(leer?.choice ?? "nicht geleert")}“`);
    }
    await fakeManagerAus(cdp);

    // ---- MZ2 + MZ3: lokaler Endpunkt auf dem Stub
    await cdp.evaluate(`
      const p = ${P};
      p.settings.endpoints = [{ url: ${JSON.stringify(stub.url)}, model: "mz-a" }];
      p.settings.choice = {};
      await p.saveSettings();
      p.llm.invalidate();
      await p.llm.resolve({ force: true });
      return true;
    `);
    if (!(await zeileOeffnen(cdp, "mz-b"))) {
      for (const n of [MZ2, MZ3]) record(n!, false, "Die Modellzeile mit den Modellen des Stubs kam in 10 s nicht ins Panel");
    } else {
      // Sichtpruefung (Regel 12, nicht Teil der Bilanz): die Zeile hell und dunkel, in der breiten und der schmalen (280 px) Seitenleiste. Nur mit $SHOT_DIR.
      if (process.env.SHOT_DIR) {
        mkdirSync(process.env.SHOT_DIR, { recursive: true });
        const war = await cdp.evaluate<boolean>(`return document.body.classList.contains("theme-dark");`);
        for (const breite of [520, 280]) {
          await cdp.evaluate(`const r = app.workspace.rightSplit; if (r && typeof r.setSize === "function") r.setSize(${breite}); return true;`);
          await new Promise((r) => setTimeout(r, 500));
          for (const dunkel of [false, true]) {
            await themaSetzen(cdp, dunkel);
            await new Promise((r) => setTimeout(r, 300));
            const box = await boxOf(cdp, `.workspace-leaf-content[data-type="${VIEW_TYPE}"]`, 8);
            if (box) writeFileSync(join(process.env.SHOT_DIR, `mz-${dunkel ? "dunkel" : "hell"}-${breite}.png`), await capture(cdp, box, 2));
          }
        }
        await themaSetzen(cdp, war);
      }
      // MZ2 — ein Voll-Draw: Bereich wechseln. Die Zeile markieren und fokussieren; ein Feld im gezeichneten Bereich als Gegenprobe markieren.
      await zeileWaehlen(cdp, "mz-b");
      await pollUntil<boolean>(cdp, `return ${P}.llm.modelInUse() === "mz-b" ? true : null;`, 6_000, 200);
      await cdp.evaluate(`
        const sel = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
        sel.__mz2 = 1; sel.focus();
        document.querySelector(".transmute-scope").__mz2 = 1;
        return true;
      `);
      // Der Voll-Draw kommt ohne Klick (ein echter Mausklick nimmt den Fokus selbst): `draw()` der View, wie bei jedem Phasenwechsel der Sitzung.
      await cdp.evaluate(`app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)})[0].view.panel.refreshControls(); const h = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].desk.panelHost; h.setSession({ ...h.session() }); return true;`);
      await new Promise((r) => setTimeout(r, 400));
      const nachDraw = await cdp.evaluate<{ gleich: boolean; fokus: boolean; wert: string; feldErsetzt: boolean }>(`
        const sel = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
        const feld = document.querySelector(".transmute-scope");
        return { gleich: !!sel && sel.__mz2 === 1, fokus: !!sel && document.activeElement === sel, wert: sel?.value ?? "", feldErsetzt: !!feld && feld.__mz2 !== 1 };
      `);
      record(MZ2, nachDraw.gleich && nachDraw.fokus && nachDraw.wert === "mz-b" && nachDraw.feldErsetzt,
        `nach dem Voll-Draw: Zeile ${nachDraw.gleich ? "dasselbe Element" : "NEU GEBAUT"}, Fokus ${nachDraw.fokus ? "bleibt" : "VERLOREN"}, Wahl „${nachDraw.wert}“; Gegenprobe (Bereichswahl im gezeichneten Bereich): ${nachDraw.feldErsetzt ? "ersetzt, der Draw lief" : "NICHT ersetzt, der Draw lief nicht"}`);

      // MZ3 — ein Lauf mit 2,5 s Verzoegerung: waehrenddessen gesperrt, danach bedienbar.
      await cdp.evaluate(`await window.__tm.generate("Smoke-Test: ersetze foo", "foo bar"); return true;`);
      const waehrend = await pollUntil<{ phase: string; gesperrt: boolean; knopf: boolean }>(cdp, `
        const st = window.__tm.state();
        const sel = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
        const rf = document.querySelector(".okit-model-bar-refresh");
        return st.phase === "generating" && sel ? { phase: st.phase, gesperrt: sel.disabled, knopf: !!rf && rf.disabled } : null;
      `, 6_000, 100);
      const danach = await pollUntil<{ phase: string; gesperrt: boolean }>(cdp, `
        const st = window.__tm.state();
        const sel = document.querySelector(${JSON.stringify(ZEILE_SELECT)});
        return st.phase !== "generating" && sel ? { phase: st.phase, gesperrt: sel.disabled } : null;
      `, 20_000, 200);
      record(MZ3, waehrend !== null && waehrend.gesperrt && waehrend.knopf && danach !== null && !danach.gesperrt,
        `waehrend der Erzeugung (${waehrend?.phase ?? "nie generating gesehen"}): Dropdown ${waehrend?.gesperrt ? "gesperrt" : "NICHT gesperrt"}, Neu laden ${waehrend?.knopf ? "gesperrt" : "NICHT gesperrt"}; danach (${danach?.phase ?? "kein Ende"}): ${danach === null ? "-" : danach.gesperrt ? "BLEIBT gesperrt" : "bedienbar"}`);
    }

    // ---- MZ4: Familie aus der Quelle (Claude via Manager, Modellname ohne Familie) gegen denselben Namen ohne Familie und gegen ein lokales Modell
    // Der Fake-Manager traegt die Familie seit Dach 2a29f88 (`family` am Endpunkt, landet in `models[].family` des Standardmodells). Der Alias nennt keine Familie:
    // steht „Thinking: lowest level“ da, hat der Knopf die Familie der Quelle gelesen (`familySource: "manager"`) und nicht den Namen geraten. Gegenprobe: derselbe Name ohne `family`.
    const ALIAS = "alias-ohne-familie";
    const LOKAL = "mz-a";
    // Der Denk-Knopf zeichnet sich nach der ersten Aufloesung neu (Familie): `erwartet` wartet, bis das Label so lautet, sonst gilt der letzte Stand.
    // Die Denk-Steuerung der Zeile ist seit Kit 0.73.0 ein Dropdown mit den Stufen des Modells; ohne bekannte Familie (und ohne LM-Studio-Pfad) gibt es keine Steuerung. `erwartet` wartet, bis sie
    // (nicht) da ist: sie zeichnet sich nach der ersten Aufloesung neu (Familie).
    const label = async (erwartet: boolean | null): Promise<DenkSteuerung> => {
      let stand = await denkLese(cdp);
      for (let i = 0; i < 32 && erwartet !== null && stand.da !== erwartet; i++) {
        await new Promise((r) => setTimeout(r, 250));
        stand = await denkLese(cdp);
      }
      return stand;
    };
    const claude = await startLlmStub({
      anbieter: "anthropic", schluessel: CLAUDE_SCHLUESSEL,
      models: [{ id: ALIAS, capabilities: { effort: { supported: true }, thinking: { types: { adaptive: { supported: true } } } } }],
      standard: { text: JSON.stringify(draft), model: ALIAS },
    });
    const quelle = (): Promise<{ familie: string | null; herkunft: string }> => cdp.evaluate(`
      const src = ${P}.llm.source();
      return { familie: src.family, herkunft: src.familySource };
    `);
    const endpunkt = (family?: string): FakeEndpunkt => ({
      id: "fake-claude", label: "Claude API", url: claude.url, models: [ALIAS], defaultModel: ALIAS, configModel: "default",
      provider: "anthropic", backend: "anthropic", apiKey: CLAUDE_SCHLUESSEL, hasSecret: true, transport: "anthropic",
      ...(family !== undefined ? { family } : {}),
    });
    let mitManager: DenkSteuerung | null = null;
    let quelleMit: { familie: string | null; herkunft: string } | null = null;
    let ohneFamilie: DenkSteuerung | null = null;
    let quelleOhne: { familie: string | null; herkunft: string } | null = null;
    let ohneManager: DenkSteuerung | null = null;
    let zeileDa = true;
    try {
      await cdp.evaluate(`${P}.settings.request.thinking = { ...(${P}.settings.request.thinking ?? {}), structured: "off" }; await ${P}.saveSettings(); return true;`);
      await installFakeManager(cdp, {
        pluginId: MANAGER_PLUGIN_ID,
        endpunkte: [endpunkt("claude")],
        invalidiere: [PLUGIN_ID],
      });
      await cdp.evaluate(`${P}.settings.choice = {}; await ${P}.saveSettings(); ${P}.llm.invalidate(); await ${P}.llm.resolve({ force: true }); return true;`);
      zeileDa = await zeileOeffnen(cdp, ALIAS);
      if (zeileDa) {
        // Der Denk-Knopf zeichnet sich nach der Aufloesung neu (Familie): kurz warten, bis das Label steht.
        mitManager = await label(true);
        quelleMit = await quelle();
      }
      await fakeManagerAus(cdp);
      // Gegenprobe: derselbe Name, derselbe Anbieter, aber ohne `family` am Endpunkt: der Name verraet nichts, der Knopf bleibt bei „Thinking off“.
      await installFakeManager(cdp, { pluginId: MANAGER_PLUGIN_ID, endpunkte: [endpunkt()], invalidiere: [PLUGIN_ID] });
      await cdp.evaluate(`${P}.settings.choice = {}; await ${P}.saveSettings(); ${P}.llm.invalidate(); await ${P}.llm.resolve({ force: true }); return true;`);
      if (await zeileOeffnen(cdp, ALIAS)) {
        await new Promise((r) => setTimeout(r, 1500));
        ohneFamilie = await label(false);
        quelleOhne = await quelle();
      } else zeileDa = false;
      await fakeManagerAus(cdp);
      await cdp.evaluate(`
        const p = ${P};
        p.settings.endpoints = [{ url: ${JSON.stringify(stub.url)}, model: ${JSON.stringify(LOKAL)} }];
        p.settings.choice = {};
        await p.saveSettings();
        p.llm.invalidate();
        await p.llm.resolve({ force: true });
        return true;
      `);
      if (await zeileOeffnen(cdp, LOKAL)) {
        // Gegenprobe: ohne Familie bleibt es bei „Thinking off“; die Zeit gibt der Aufloesung Gelegenheit, es zu aendern.
        await new Promise((r) => setTimeout(r, 1500));
        ohneManager = await label(false);
      } else zeileDa = false;
    } finally {
      await claude.stop().catch(() => undefined);
    }
    record(MZ4,
      zeileDa && mitManager !== null && mitManager.da && !mitManager.werte.includes("off") && mitManager.werte.length > 0 && mitManager.aria !== ""
        && quelleMit?.familie === "claude" && quelleMit.herkunft === "manager"
        && ohneFamilie !== null && !ohneFamilie.da && quelleOhne !== null && quelleOhne.familie === null
        && ohneManager !== null && !ohneManager.da,
      `${zeileDa ? "" : "Die Modellzeile kam in 10 s nicht ins Panel. "}Claude via Manager, Alias „${ALIAS}“ mit family „claude“: ${mitManager?.da ? `Stufenwahl ${JSON.stringify(mitManager.werte)} ohne „off“, gewaehlt ${mitManager.wert}, aria-label „${mitManager.aria.slice(0, 70)}“` : "keine Stufenwahl"}, Quelle family ${quelleMit?.familie ?? "null"}/${quelleMit?.herkunft ?? "-"}; ` +
      `derselbe Alias ohne family: ${ohneFamilie?.da ? `Stufenwahl ${JSON.stringify(ohneFamilie.werte)} (soll fehlen)` : "keine Stufenwahl"}, Quelle family ${quelleOhne?.familie ?? "null"}/${quelleOhne?.herkunft ?? "-"}; lokales Modell „${LOKAL}“ ohne Manager und ohne LM-Studio-Pfad: ${ohneManager?.da ? `Stufenwahl ${JSON.stringify(ohneManager.werte)} (soll fehlen)` : "keine Stufenwahl"}`);
  } catch (e) {
    for (const n of ABSCHNITTE.Modellzeile!) if (!bilanz.eintraege().some((x) => x.name === n)) unmeasured(n, `Messung abgebrochen: ${(e as Error).message}`);
  } finally {
    await fakeManagerAus(cdp).catch(() => undefined);
    await stellWieder();
    await stub.stop().catch(() => undefined);
  }
}

async function main(): Promise<void> {
  lehneLaunchAb(args, "obsidian-transmute");
  // attachTo statt Cdp.attach: Obsidian gibt dem Einstellungen-Fenster denselben
  // Vault-Namen im Titel, ein Titel-Filter waere also mehrdeutig (und sprachabhaengig).
  // Das Kriterium ist die Sache selbst — nur das Hauptfenster traegt einen Workspace.
  if (!Number.isInteger(PORT) || PORT <= 0) {
    throw new Error("--port <port> ist Pflicht (Zweitinstanz, siehe Kopf dieser Datei); kein Standardport.");
  }
  const cdp = await attachTo("workspace", PORT, VAULT);
  if (!cdp) throw new Error(`Kein Obsidian-Hauptfenster auf Port ${PORT} fuer Vault ${VAULT}.`);

  // Vorwert AUSSERHALB des try: sonst haengt die Wiederherstellung daran, dass der Lauf sauber zu Ende geht — und genau dann
  // tut er es nicht. Es ist ein Schnappschuss ALLER Einstellungen (die Abschnitte stellen Endpunkte, Wahl und Schwellen um; eine
  // einzelne Zuruecknahme je Feld liesse bei einem Abbruch mitten in einem Abschnitt Reste stehen).
  let vorwerte: string | null = null;

  // Alles, was dieser Lauf am Wirt veraendert, raeumt EIN Schritt zurueck: der Normalweg im `finally` (`zustand.schliesse()`),
  // Ctrl-C/SIGTERM ueber das Abbruch-Modul der Brücke (Hauptzweig gesperrt, dieser Schritt darf noch senden, danach Bilanz, Exit
  // 130). Angemeldet VOR der ersten Mutation, idempotent, wartet im Abbruch nicht. Die Stub-Server auf der Node-Seite enden mit dem Prozess.
  const zustandZurueck = async (): Promise<void> => {
    await fakeManagerAus(cdp).catch(() => undefined);
    await cdp.evaluate(`
      if (window.__smokeOrigOpen) { window.open = window.__smokeOrigOpen; delete window.__smokeOrigOpen; delete window.__smokeOpenUrls; }
      return true;
    `).catch(() => undefined);
    await releaseAlwaysOnTop(cdp).catch(() => undefined);
    if (vorwerte !== null) {
      await cdp.evaluate(`
        const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
        if (!p) return false;
        p.settings = JSON.parse(${JSON.stringify(vorwerte)});
        await p.saveSettings();
        p.llm?.invalidate?.();
        return true;
      `).catch(() => undefined);
    }
    langerLaufWeg();
    if (!KEEP && vorwerte !== null) {
      await buehneAbbauen(cdp).catch(() => undefined);
      // Die Snapshots dieses Laufs gehoeren nicht in den Vault des Nutzers.
      await cdp.evaluate(`
        const root = app.vault.configDir + "/plugins/${PLUGIN_ID}/snapshots";
        if (await app.vault.adapter.exists(root)) await app.vault.adapter.rmdir(root, true);
        return true;
      `).catch(() => undefined);
    }
  };
  const zustand = beimAbbruch(zustandZurueck, "Smoke-Zustand zurücksetzen");

  try {
    // Fenster nach vorn — ueber die ZENTRALE Fassung, nicht ueber eine eigene.
    //
    // Hier stand bis zum 2026-09-02 ein lokales `fensterNachVorn`: `bringToFront` plus
    // `osascript activate`, dreimal, danach Abbruch. Das ist die aeltere Linie, die
    // niemand nachgezogen hat — `requireVisible` eskaliert seit dem 2026-08-24 ueber
    // `show()/moveTop()/focus()` bis `setAlwaysOnTop`, und genau die zweite Stufe traegt
    // den haeufigsten Alltagsfall: ein Fenster, das ein anderes VOLLSTAENDIG verdeckt.
    // Gemessen an diesem Repo am 2026-09-02: bei vier offenen Obsidian-Fenstern brach die
    // lokale Fassung ab („Fenster bleibt im Hintergrund"), waehrend nichts kaputt war.
    //
    // Zweiter Unterschied, der denselben Lauf killt: die lokale Fassung verlangte
    // `document.hasFocus()`. Das ist strenger als noetig — laeuft der Treiber aus einem
    // Terminal, hat das Fenster den Tastaturfokus nicht, obwohl es sichtbar ist und der
    // DOM einwandfrei misst. `requireVisible` prueft `visibilityState`, und das ist die
    // Bedingung, an der die Timer-Drosselung tatsaechlich haengt.
    await requireVisible(cdp);

    // Vertrauensdialog, Restricted Mode und Aktivierung: ueber die zentrale Fassung. `pluginIds`
    // sind `manifest.id`s (hier `transmute`), `nurVault` der Name des Staging-Vaults.
    const vorbereitung = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: VAULT, sprache: "en" });
    console.log(`Instanz: ${vorbereitung.hinweis}`);
    const aktiv = await cdp.evaluate<boolean>(
      `return !!app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];`,
    );
    if (!aktiv) throw new Error(`Plugin „${PLUGIN_ID}" ist in diesem Vault nicht aktiv (${vorbereitung.hinweis}).`);

    // Laeuft dieser Lauf gegen den eigenen Stand? `manifest.version` ist dafuer strukturell
    // blind — Store-Build und Repo-Build tragen dieselbe Nummer. Am 2026-08-30 standen
    // deshalb 69 von 150 gruenen Pruefpunkten einer ganzen Runde auf unbelegtem Code, und
    // der 25/25-Lauf dieses Repos vom 28.08. war einer davon.
    //
    // Der Pfad kommt aus der LAUFENDEN Instanz, nicht aus einer Konvention: der Treiber
    // dockt per --vault an ein beliebiges Fenster an, ein konfigurierter Pfad pruefte
    // sonst eine Datei, die mit dem Lauf nichts zu tun hat (Lesson 2026-09-02).
    const ort = await cdp.evaluate<{ basePath: string; configDir: string }>(`
      return { basePath: app.vault.adapter.basePath, configDir: app.vault.configDir };
    `);
    langDirAbs = join(ort.basePath, LANG_DIR);
    langerLaufWeg(); // Rest eines abgebrochenen Laufs: ein `finally` erreicht einen Abbruch nicht (.claude/rules/staging-vaults.md)
    const herkunft = requireEigenerBuild(
      join(ort.basePath, ort.configDir, "plugins", PLUGIN_ID, "main.js"),
      join(process.cwd(), "main.js"),
    );
    console.log(`Build im Vault: ${herkunft.art} (sha1 ${"sha1" in herkunft ? herkunft.sha1.slice(0, 12) : "?"}…)`);

    vorwerte = await cdp.evaluate<string>(`return JSON.stringify(app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings);`);

    // Schwelle unter die Zahl der Buehnen-Notizen: der Bestaetigungsdialog soll kommen.
    await setPluginSetting(cdp, PLUGIN_ID, "confirmThreshold", 3);

    await buehneAufbauen(cdp);
    await closeExtraLeaves(cdp);
    await panelOeffnen(cdp);

    const offen = await cdp.evaluate<number>(
      `return app.workspace.getLeavesOfType(${JSON.stringify(VIEW_TYPE)}).length;`,
    );
    record("Panel laesst sich oeffnen", offen > 0, `${offen} Panel-Blatt/Blaetter`);
    if (offen === 0) throw new Error("Panel nicht offen — die weiteren Punkte messen sonst nichts.");

    // Obsidian indexiert einen frisch geoeffneten Vault asynchron: der erste Durchlauf
    // sah 1065 von 4002 Notizen. Warten, bis die Zahl steht — sonst misst der
    // Abbruch-Punkt an einem Viertel des Vaults und ist zu schnell durch.
    let kandidaten = 0;
    for (let i = 0; i < 30; i++) {
      const jetzt = await cdp.evaluate<number>(`return app.vault.getMarkdownFiles().length;`);
      if (jetzt === kandidaten && jetzt > 0) break;
      kandidaten = jetzt;
      await new Promise((r) => setTimeout(r, 1000));
    }
    console.log(`Vault: ${kandidaten} Notizen`);

    if (NUR !== undefined && NUR !== null) {
      if (!(NUR in ABSCHNITTE)) throw new Error(`--nur kennt den Abschnitt „${NUR}“ nicht. Es gibt: ${Object.keys(ABSCHNITTE).join(", ")}`);
      for (const [name, punkte] of Object.entries(ABSCHNITTE)) if (name !== NUR) for (const p of punkte) skipped(p, `--nur ${NUR}`);
    }
    await abschnitt("Umfang", () => abschnittUmfang(cdp));
    // Die Vorschau ist das Tor zu drei weiteren Abschnitten — ihr Ergebnis wird gebraucht,
    // ein Absturz darf es aber nicht zu `true` machen.
    let vorschau = false;
    await abschnitt("Vorschau", async () => { vorschau = await abschnittVorschau(cdp); });
    if (vorschau) {
      let undo = false;
      await abschnitt("Anwenden", async () => { undo = await abschnittAnwenden(cdp); });
      if (undo) await abschnitt("Rueckgaengig", () => abschnittRueckgaengig(cdp));
      await abschnitt("Unvollstaendig", () => abschnittUnvollstaendig(cdp));
    }
    await abschnitt("Datei-Anwenden", () => abschnittDateiAnwenden(cdp));
    await abschnitt("Pruefen", () => abschnittPruefen(cdp));
    await abschnitt("Staende", () => abschnittStaende(cdp));
    await abschnitt("Laeufe", () => abschnittLaeufe(cdp));
    await abschnitt("OffenesFenster", () => abschnittOffenesFenster(cdp));
    await abschnitt("Fenster", () => abschnittFenster(cdp));
    await abschnitt("Hub", () => abschnittHub(cdp));
    await abschnitt("Wachstum", () => abschnittWachstum(cdp));
    await abschnitt("Abbruch", () => abschnittAbbruch(cdp));
    await abschnitt("Setter", () => abschnittSetter(cdp));
    await abschnitt("llm-lab", () => abschnittLlmLab(cdp));
    await abschnitt("Verbindung", () => abschnittVerbindung(cdp));
    await abschnitt("Schluesselbindung", () => abschnittSchluesselbindung(cdp));
    await abschnitt("Gemma", () => abschnittGemma(cdp));
    await abschnitt("Linkschutz", async () => { await abschnittLinkschutz(cdp); await abschnittLinkschutzHaertung(cdp); });
    await abschnitt("Pflicht", () => abschnittPflicht(cdp));
    await abschnitt("ReviewZeile", () => abschnittReviewZeile(cdp));
    await abschnitt("Manager", () => abschnittManager(cdp));
    await abschnitt("Apple Intelligence", () => abschnittApple(cdp));
    await abschnitt("Claude", () => abschnittClaude(cdp));
    await abschnitt("DiagnoseModell", () => abschnittDiagnoseModell(cdp));
    await abschnitt("Hilfe", () => abschnittHilfe(cdp));
    await abschnitt("Denken", () => abschnittDenken(cdp));
    await abschnitt("Modellzeile", () => abschnittModellzeile(cdp));
    await abschnitt("Gruppen", () => abschnittGruppen(cdp));
    await abschnitt("Redline", () => abschnittRedline(cdp));
    await abschnitt("Globales Modell", () => abschnittGlobalesModell(cdp));
    await abschnitt("i18n", () => abschnittI18n(cdp));
  } finally {
    // Nimmt zurueck, was dieser Lauf veraendert hat (auch `requireVisible` in seiner letzten Stufe) — derselbe Schritt wie beim Abbruch.
    await zustand.schliesse();
    // Nach einem Abbruch beendet das Modul den Prozess selbst (Bilanz, Exit 130).
    if (!istAbgebrochen()) {
      cdp.close();
      // Die Soll-Liste ist der Nenner; `abschluss()` setzt Exit 1 bei Rot oder „nichts gemessen".
      bilanz.abschluss();
    }
  }
}

runDriver(main);
