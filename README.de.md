# Transmute

> [🇬🇧 English](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/README.md) · 🇩🇪 Deutsch

**Beschreibe in normaler Sprache, was ersetzt werden soll — ein lokales LLM schreibt die Regex, du prüfst jeden Treffer, bevor irgendetwas geschrieben wird.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/LICENSE-DOCS) [![Release](https://img.shields.io/github/v/release/johannes-kaindl/obsidian-transmute?label=release)](https://github.com/johannes-kaindl/obsidian-transmute/releases) ![Platform](https://img.shields.io/badge/platform-Obsidian%201.16.2%2B%20·%20desktop%20%26%20mobile-7c3aed)

<p align="center"><img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/hero-clip.webp" width="800" alt="Die Notiz Party guests neben dem Transmute-Panel (Oberfläche englisch aufgenommen): Der Auftrag „Put first names first“ geht mit Preview ab, drei Treffer erscheinen mit ihren Ersetzungen, und nach Apply und Apply all stehen in der Notiz Robin Lee, Sam Kaya und Alex Novak."></p>

<p align="center">Sagen, was sich ändern soll, jeden Treffer prüfen, dann anwenden. Das Muster kommt von einem lokalen Modell (<code>qwen4-35b-a3b</code>); es brauchte hier 1,2 Sekunden, der Clip hält zum Lesen länger an und lässt das Rollen im Panel weg.</p>

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/vault-scope.png" width="512" alt="Bereich „Ganzer Vault“, nach Ordner gefiltert, mit den Treffern nach Datei gruppiert und einer aufgeklappten Datei">

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/library.png" width="450" alt="Der Tab „Bibliothek“ des Panels: drei gespeicherte Regeln, je mit Muster, Ersetzung und Ausführen-Knopf (Bildschirmfoto der englischen Oberfläche)">

## Funktionen

- **Suchen & Ersetzen in natürlicher Sprache.** Beschreibe die Änderung in eigenen Worten; ein lokales OpenAI-kompatibles LLM (oder Claude über den LLM Endpoint Manager) macht daraus einen regulären Ausdruck, eine Ersetzung und eine Klartext-Erklärung.
- **Vorschau, bevor irgendetwas geschrieben wird.** Jeder Treffer wird vorher/nachher mit „Ersetzen“ und „Behalten“ gezeigt — nur ersetzte Treffer werden geschrieben (im ganzen Vault hat jeder Treffer eine Checkbox).
- **Erst prüfen, dann ein Undo-Schritt.** „Anwenden“ zeigt jede Änderung noch einmal; geschrieben wird über den Editor, **Cmd+Z** macht es in einem Schritt rückgängig, und die Notiz wird vorher als Stand gesichert.
- **Nachschärfen.** Mit einer Anschluss-Anweisung wie „aber nicht in Codeblöcken“ weiterarbeiten.
- **Bereichs-Kontrolle:** ganze Notiz oder Auswahl, der Standard ist einstellbar.
- **In der Notiz prüfen.** Steht „Änderungen prüfen“ auf „In der Notiz“, schreibt „Anwenden“ die Änderungen als Marken in die Notiz, und du entscheidest dort darüber.
- **Eine Bibliothek gespeicherter Regeln.** Mit „In Bibliothek speichern“ behältst du eine Regel; der Tab „Bibliothek“ im Panel listet deine gespeicherten Regeln; ein Klick auf „Ausführen“ lädt eine Regel für die aktuelle Notiz oder Auswahl und zeigt die Vorschau, ohne das Modell zu fragen.
- **Vergangene Aufträge (ab Werk an).** Jeder Auftrag liegt samt Regel als Datei in deinem Vault (`Transmute/History`), die neuesten 50; der Verlaufs-Knopf neben „Neu“ übernimmt Auftrag oder Regel wieder, auch in die Bibliothek. In den Dateien steht, was du gefragt hast und was zurückkam. Die Zahl stellst du in den Einstellungen ein, mit 0 wird nichts aufbewahrt.
- **Modellagnostisch.** Kein Modellname ist hartkodiert, Endpunkte lokal oder gehostet, Reasoning-Modelle werden behandelt.
- **Sicher gegen ausufernde Muster.** Erzeugte Muster prüft eine statische Heuristik, bevor sie laufen.
- **Zweisprachige Oberfläche** (Englisch, Deutsch).

Alle Funktionen im Einzelnen: [Funktionen und Verwendung](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/features-and-usage.de.md).

## Voraussetzungen

- **Obsidian 1.16.2+** (Desktop oder Mobile).
- **Ein OpenAI-kompatibler lokaler Server** (z. B. [LM Studio](https://lmstudio.ai) oder [Ollama](https://ollama.com)) mit einem geladenen Chat-fähigen Modell. Neu bei lokalen LLMs? Die **[Anleitung für den lokalen LLM-Aufbau](https://jkaindl.de/uplink/llm-setup/)** führt einmal komplett durch Server, Modell und mobilen Zugriff. Endpunkt und Modell werden in den Plugin-Einstellungen konfiguriert — mit einem lokalen Server verlässt nichts die Maschine.
- **Optional: Claude (Anthropic).** Mit dem Plugin **LLM Endpoint Manager** und einem Claude-Eintrag darin kann Transmute statt eines lokalen Modells Claude nutzen; dann gehen die Anweisung, eine Textprobe (die offene Notiz, wenn sie im Umfang liegt, sonst bis zu die ersten drei Notizen des Umfangs mit ihren Pfaden, begrenzt durch „Text sample sent to the model“, standardmäßig 2000 Zeichen) und beim Verfeinern deine früheren Anweisungen und Regeln sowie bis zu drei Trefferzeilen an Anthropic. Ein vault-weiter Lauf schickt dieselbe Art Probe, nicht den ganzen Vault, ebenso **Warum trifft das nicht?**. Transmute sieht einen Claude-Eintrag nur über den Manager, und bei der Wahl „Automatisch“ gewinnt der erste erreichbare, aktivierte Chat-Eintrag in der Reihenfolge der Manager-Liste, ein Claude-Eintrag über deinem lokalen wird also zuerst genommen; wähle deinen lokalen Endpunkt ausdrücklich in den Einstellungen oder schiebe ihn in der Liste des Managers nach oben, um lokal zu bleiben. Die feste Temperatur 0 eines Laufs wird an Claude nicht gesendet (die API lehnt sie ab), „gleiche Eingabe, gleiche Regel“ ist dort also nicht gesichert.

## Installation

### Community-Plugins (empfohlen)

**Transmute** in **Einstellungen → Community-Plugins → Durchsuchen** suchen, dann **Installieren** und **Aktivieren**.

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/settings.png" width="600" alt="Die Plugin-Einstellungen: die Endpunkt-Liste mit Erreichbarkeits-Status je Zeile, Modellwahl und die Verhaltens-Optionen">


### Manuell

`main.js`, `manifest.json` und `styles.css` aus dem [letzten Release](https://github.com/johannes-kaindl/obsidian-transmute/releases) nach `<vault>/.obsidian/plugins/transmute/` legen, dann unter **Settings → Community plugins** aktivieren. Oder lade `transmute.zip` aus dem Release — es enthält genau diese Dateien — und entpacke es nach `.obsidian/plugins/`; mit `checksums.sha256` prüfst du den Download.

### From source

```bash
git clone https://git.jkaindl.de/jkaindl/obsidian-transmute
cd obsidian-transmute
npm install
npm run build   # → main.js
```

Danach `main.js`, `manifest.json` und `styles.css` nach `<vault>/.obsidian/plugins/transmute/` kopieren und Obsidian neu laden.

## Verwendung

1. Das Plugin auf den lokalen Server ausrichten und ein Modell laden — Endpunkt und Modell stehen unter **Einstellungen → Community-Plugins → Transmute** (siehe die [Einstellungs-Tabelle](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/features-and-usage.de.md#konfiguration)).
2. Das Panel über das Ribbon-Icon **„Transmute“** oder den Command **„Seitenleiste öffnen“** öffnen.
3. Einen Bereich wählen: **„Ganze Notiz“**, **„Auswahl“** oder **„Ganzer Vault“**.
4. Die Änderung beschreiben, z. B. *„Daten wie 26.09.2026 in 2026-09-26 umwandeln“*, und **„Vorschau“** klicken.
5. Die Treffer prüfen, Unerwünschtes abwählen, bei Bedarf nachschärfen.
6. **„Anwenden“** klicken und **„Änderungen prüfen“** bestätigen — **Cmd+Z** macht es in einem Schritt rückgängig; ein vault-weiter Lauf sichert vorher einen Stand und bietet **„Rückgängig machen“** an.

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/preview.png" width="600" alt="Das Transmute-Panel neben einer Notiz: Muster, Ersetzung und jeder Treffer mit Vorher- und Nachher-Zeile, jeder einzeln abwählbar">

Der ganze Weg und alle Einstellungen: [Funktionen und Verwendung](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/features-and-usage.de.md).

## Kommandozeile

Das Plugin ergänzt die Kommandozeile von Obsidian um eigene Befehle (sie wird in den allgemeinen Einstellungen von Obsidian eingeschaltet; Obsidian 1.16.2 braucht das Plugin ohnehin). Sie laufen als `obsidian <befehl>`, arbeiten gegen die laufende Desktop-App und antworten auf Englisch. **Alle lesen nur.** Einen Befehl, der eine Regel anwendet, gibt es nicht: Du prüfst jeden Treffer, bevor irgendetwas geschrieben wird, und das geschieht im Panel.

Ein Plugin-Befehl in einem Vault, der nicht der Standard-Vault ist, wird nur mit `vault=<Name>` **vor** dem Befehl erreicht; ohne das antwortet das CLI `Error: Command … not found`. Für Skripte `format=json` anhängen und in der Antwort `ok` lesen: Der Exit-Code des CLI ist auch bei Fehlern 0 (`obsidian-shell run` macht aus einer solchen Antwort Exit-Code 20).

| Befehl | Parameter | Was er tut |
|---|---|---|
| `transmute:status` | | Nennt die Befehle und einige Einstellungen und Anzahlen; keine Endpunkt-Adresse, keinen Schlüssel |
| `transmute:presets` | `limit=` | Listet die gespeicherten Regeln: Kennung, Name, Muster, Flags, Ersetzung |
| `transmute:candidates` | `folder=` oder `all` (ohne beides: der ganze Vault); `no-subfolders`, `tag=`, `field=` mit `field-value=`, `limit=` | Listet die Notizen eines Umfangs mit den Filtern des Panels; führt keine Regel aus |
| `transmute:preview` | `path=` oder `file=`; `regex=`; `flags=`, `replacement=`, `allow-risky`, `limit=` | Zeigt jeden Treffer eines Musters in einer Notiz und was ihn ersetzen würde |
| `transmute:preset-preview` | `id=`; `path=` oder `file=`; `allow-risky`, `limit=` | Dasselbe für eine gespeicherte Regel |
| `transmute:preview-vault` | `regex=`; `folder=` oder `all` (ohne beides: der ganze Vault); `flags=`, `replacement=`, `no-subfolders`, `tag=`, `field=` mit `field-value=`, `allow-risky`, `limit=`, `files=` | Zeigt die Treffer eines Musters in einem Ordner oder im ganzen Vault, mit den Filtern des Panels |

`path=` ist ein genauer Pfad ab der Vault-Wurzel, `file=` wird wie ein Wikilink aufgelöst. Muster und Ersetzung für die Shell in Anführungszeichen setzen; Backslashes und `$1` kommen so an, wie getippt. Treffer werden bis `limit=` gelistet (ohne Angabe 50), `count` ist die Zahl aller Treffer.

```text
$ obsidian transmute:preset-preview id=rule-old path=shelf/Garden.md
3 matches of /old (\w+)/g in shelf/Garden.md. Nothing was written.
line 6: "old rose" -> "new rose" in "old rose"
line 8: "old tulip" -> "new tulip" in "old tulip and old lily"
line 8: "old lily" -> "new lily" in "old tulip and old lily"
```

Dieselbe Regel auf der Kommandozeile getippt (Antwort auf die tragenden Felder gekürzt):

```text
$ obsidian transmute:preview path=shelf/Garden.md 'regex=old (\w+)' 'replacement=new $1' format=json
{"ok":true,"effect":"none","data":{"note":"shelf/Garden.md","flags":"g","count":3,"complete":true,"hits":[{"line":6,"offset":36,"match":"old rose","replacement":"new rose", …}, …]}, …}

$ obsidian transmute:candidates folder=shelf format=json
{"ok":true,"effect":"none","data":{"count":2,"vault_notes":6,"notes":["shelf/parts/Seeds.md","shelf/Garden.md"]}, …}
```

Ein Muster, vor dem das Panel warnen würde, wird abgelehnt, ebenso eines mit mehr als 500 Treffern:

```text
$ obsidian transmute:preset-preview id=rule-risky path=shelf/Garden.md format=json
{"ok":false,"error":{"code":"refused","message":"the pattern was not run, it can hang the app (nested-quantifier)","hint":"Simplify it, or give allow-risky to run it, checked in a background worker first."}, …}
```

- **`allow-risky`** ist das „Trotzdem ausführen“ des Panels: Ein markiertes Muster läuft nur, wenn es in einem Hintergrund-Worker auf dem Text innerhalb des Zeitbudgets fertig wird.
- **Gelesen wird die gespeicherte Notiz**, nicht der Editor und keine Auswahl. Das Panel und sein Verlauf bleiben unberührt, ein Modell wird nicht gefragt.
- **Ein mehrzeiliges Muster** (Flag `s` oder `m`, oder `\n` im Muster) hat ebenfalls einen Eintrag je Treffer; `line` ist die Zeile, in der der Treffer beginnt.

## Konfiguration

**Einstellungen → Community-Plugins → Transmute** öffnen; die Einstellungen sind unter **„Connection“** und **„Behaviour“** gruppiert. Die ersten, die du anfasst:

- **Endpoints** — geordnete Liste OpenAI-kompatibler Server (lokal oder gehostet, je mit optionalem API-Schlüssel); der erste erreichbare wird genutzt. Ist das Plugin **LLM Endpoint Manager** installiert, kommen Endpunkte und Schlüssel von dort, und auch ein Claude-Eintrag des Managers ist nutzbar (der Notizinhalt geht dann an Anthropic, siehe Voraussetzungen). Die Basis-URL ohne abschließendes `/v1` eintragen. Ein Schlüssel gehört zu dem Server, für den er auf diesem Gerät eingegeben wurde (Schema, Host und Port): Zeigt die Adresse auf einen anderen Server, geht er erst dorthin, wenn du **„Use it here too“** klickst oder einen neuen eingibst.
- **Modell** (je Endpunkt-Zeile) — jede Zeile trägt ihr eigenes Modell; leer lässt den Server das geladene Modell wählen. Die Modellzeile oben im Panel (Dropdown, Aktualisieren-Taste, Denk-Schalter) schreibt in die aktive Zeile.
- **Request** — die Sampling-Werte und die Denkstufe, die gesendet werden (einklappbar). Mit dem LLM Endpoint Manager gelten die Werte des dort gewählten Modellprofils, wo du selbst keine setzt.
- **Default scope** — „Ganze Notiz“, „Auswahl“ oder „Ganzer Vault“.
- **Thinking** (im Abschnitt **Request**, auch als Schalter im Panel) — standardmäßig aus; Reasoning-fähige lokale Modelle antworten dann schneller und zuverlässiger.

Alle Einstellungen mit Standardwert und Wirkung: [Einstellungs-Tabelle](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/features-and-usage.de.md#konfiguration).

## Funktionsweise

Transmute schickt die Anweisung plus eine Textprobe des gewählten Bereichs an `/v1/chat/completions` des konfigurierten Endpunkts und verlangt genau ein JSON-Objekt — `regex`, `flags`, `replacement`, `explanation` — nie Prosa. Die Antwort wird nachsichtig geparst (Code-Fences und ein eventueller `<think>`-Block werden entfernt, das erste balancierte JSON-Objekt wird extrahiert), und bei einem Parse- oder Validierungsfehler geht genau ein Retry mit dem konkreten Fehler zurück ans Modell.

Bevor ein Muster läuft, prüft eine statische Heuristik es auf Konstrukte, die katastrophales Backtracking auslösen können — verschachtelte Quantoren, quantifizierte Alternation über gleiche oder überlappende Zweige, dasselbe Element zweimal hintereinander, unbegrenzte Rückreferenzen — und lehnt es mit einem Klartext-Grund ab, wenn es riskant aussieht (bei einem getippten oder gespeicherten Muster gibt **„Trotzdem ausführen“** es für den nächsten Schritt frei; ein getipptes Muster, das nur die Wachstumsprüfung ablehnt, hat denselben Knopf, dann entscheidet der Lauf auf deinem Text). Danach wird jedes Muster — vom Modell, aus Bibliothek oder Verlauf oder von dir getippt — in einem Hintergrund-Worker geprüft: erst, wie seine Laufzeit auf langen Zeilen wächst, dann mit einem Lauf auf deinem Text und dem Zeitbudget als Frist. Nur ein Muster, das beides schafft, läuft im Fenster; lässt sich kein Worker starten, läuft es nicht. Weitertippen verwirft die laufende Prüfung. Zeilenweise Muster laufen Zeile für Zeile unter dem Zeitbudget, egal wie lang eine Zeile ist; mehrzeilige Muster (ein `s`/`m`-Flag oder ein literales `\n` im Muster) laufen einmal gegen den ganzen Text.

In die Notiz wird erst geschrieben, wenn **„Anwenden"** geklickt wird. Dann werden nur die angehakten Treffer angewendet — in umgekehrter Reihenfolge, damit frühere Ersetzungen nie die Offsets späterer verschieben —, und das Ergebnis wird über Obsidians Editor-API geschrieben (`editor.replaceRange`), was die Änderung erst auf den normalen Undo-Stack bringt.

## Dokumentation

Neu hier? Fang mit [Getting started](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/manual/tutorial.md) an. Etwas funktioniert nicht? Siehe [Troubleshooting](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/troubleshooting.md). Der [Dokumentations-Index](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/docs/README.md) listet alles auf; er folgt dem [Diátaxis](https://diataxis.fr)-Rahmenwerk (die Doku selbst ist englisch):

- **Tutorial** — von null bis zur ersten angewendeten Ersetzung.
- **How-to-Guides** — aufgabenorientierte Rezepte (mehrere Endpunkte, eine Regel nachschärfen, rückgängig machen, eine „unsicheres Muster"-Fehlermeldung behandeln).
- **Reference** — Einstellungen, Commands, Fehlermeldungen, der JSON-Vertrag.
- **Explanation** — warum Vorschau-vor-Anwendung der Kern des Designs ist, warum es zwei Wege zurück gibt, und wie der Schutz gegen ausufernde Muster arbeitet.

Release-Notizen im [Changelog](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/CHANGELOG.md).

## Verwandtes

**[ksawl/obsidian-alchemist](https://github.com/ksawl/obsidian-alchemist)** teilt die Alchemie-/Transmutations-Bildsprache, deckt aber ein anderes Feld ab: ein allgemeines Vault-Hygiene-Toolkit. Transmute ist eng auf eine Sache fokussiert — eine Anweisung in natürlicher Sprache in eine geprüft angewendete Regex-Ersetzung zu verwandeln — und erhebt keinen Anspruch, Vault-Hygiene allgemein abzudecken.

## Mitwirken

Beiträge sind willkommen. Bitte [CONTRIBUTING.md](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/CONTRIBUTING.md) für den Workflow lesen (testgetrieben, `main` immer grün, Feature-Arbeit in `feat/<name>`, Conventional Commits) sowie [AGENTS.md](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/AGENTS.md) für Architektur und Modul-Konventionen. Das kanonische Repository liegt auf [Forgejo](https://git.jkaindl.de/jkaindl/obsidian-transmute); GitHub (`johannes-kaindl/obsidian-transmute`) ist ein Mirror.

## Lizenz

- **Code:** [AGPL-3.0-or-later](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/LICENSE). Eine kommerzielle Dual-License ist auf Anfrage verfügbar, falls die AGPL-Copyleft nicht passt.
- **Dokumentation und Text:** [CC BY-SA 4.0](https://github.com/johannes-kaindl/obsidian-transmute/blob/main/LICENSE-DOCS).

Copyright © 2026 Johannes Kaindl.
