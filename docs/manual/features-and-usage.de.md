---
plugin: transmute
bereich: reference
summary: "Alle Funktionen von Transmute im Einzelnen und der ganze Weg durch das Panel von der ersten Anweisung bis „Anwenden“, mit allen Einstellungen."
---

# Funktionen und Verwendung

Alle Funktionen von Transmute im Einzelnen und der ganze Weg durch das Panel von der ersten Anweisung bis **„Anwenden“**, mit allen Einstellungen. Diese Seite ist wörtlich aus der README hierher verlegt worden; die README behält eine Kurzfassung. Die Handbuch-Seiten sind englisch; diese Datei ist die deutsche Fassung der beiden verlegten Abschnitte.

## Funktionen

- **Suchen & Ersetzen in natürlicher Sprache.** Tippe, was sich ändern soll (z. B. „Daten wie 26.09.2026 in 2026-09-26 umwandeln"), und ein lokales OpenAI-kompatibles LLM macht daraus eine JavaScript-Regex, ein Ersetzungsmuster und eine Ein-Satz-Erklärung in Klartext, was das Muster trifft.
- **Vorschau, bevor irgendetwas geschrieben wird.** Jeder Treffer wird zeilenweise vorher/nachher gezeigt, mit „Ersetzen" und „Behalten". Nichts ändert sich in der Notiz, bis du **„Anwenden"** klickst — und nur ersetzte Treffer werden geschrieben.
- **Erst prüfen, dann ein Undo-Schritt.** „Anwenden“ zeigt jede Änderung noch einmal im Dialog „Änderungen prüfen“. Geschrieben wird über den Editor, **Cmd+Z macht es in einem Schritt rückgängig**, und vorher wird die ganze Notiz als Stand gesichert („Stände dieser Datei“).
- **Iteratives Nachschärfen.** Nicht ganz richtig? Tippe eine Anschluss-Anweisung wie „aber nicht in Codeblöcken" und klicke **„Nachschärfen"** — das Plugin schickt den Gesprächsverlauf *und* die bisher gefundenen echten Treffer zurück ans Modell, damit es sieht, was falsch lief.
- **Bereichs-Kontrolle.** Läuft auf der ganzen Notiz oder auf der aktuellen Auswahl; der Standard ist in den Einstellungen konfigurierbar.

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/vault-scope.png" width="512" alt="Bereich „Ganzer Vault“, nach Ordner gefiltert, mit den Treffern nach Datei gruppiert und einer aufgeklappten Datei">

- **Modellagnostisch per Design.** Es ist nirgends ein Modellname hartkodiert. Die Modell-Liste wird live aus `GET /v1/models` des Endpunkts gelesen; leer gelassen entscheidet der Server, welches geladene Modell genutzt wird.
- **Geordnete Endpunkt-Fallback-Liste.** Mehrere OpenAI-kompatible Server konfigurieren (mit dem LLM Endpoint Manager auch Claude: dann geht die Textprobe an Anthropic, und bei „Automatisch“ wird ein Claude-Eintrag über deinem lokalen zuerst genommen); das Plugin probiert sie der Reihe nach und nutzt den ersten erreichbaren, mit Ein-Klick-Presets für LM Studio und Ollama und einem Erreichbarkeits-Status pro Zeile.
- **Reasoning-Modelle korrekt behandelt.** `<think>`-Blöcke werden abgetrennt, bevor die JSON-Antwort geparst wird, und wo der Server es unterstützt, wird Reasoning aktiv unterdrückt — Thinker-Modelle antworten dadurch schneller und die Gedankenkette landet nicht in der Notiz.
- **Das Muster selbst bearbeiten.** Regex, Ersetzung und Flags sind direkt im Panel editierbar, und die Vorschau rechnet nach einer kurzen Tippause neu. Eine von Hand geänderte Regel wird ein eigener Verlaufseintrag („Bearbeitet"), die Fassung des Modells bleibt also erhalten und ist einen Klick entfernt. `g` wird angezeigt, aber nicht angeboten — es ist immer an, und ein Schalter, der nichts schaltet, wäre eine Lüge.

<img src="https://raw.githubusercontent.com/johannes-kaindl/obsidian-transmute/main/docs/images/rule-editor.png" width="512" alt="Muster, Ersetzung und Flags als editierbare Felder, darunter der aufgeklappte Regex-Spickzettel">

- **Ein außer Kontrolle geratenes Muster wird abgefangen, bevor es läuft.** Jedes Muster wird von einer statischen Heuristik geprüft (verschachtelte Quantoren, quantifizierte Alternation, unbegrenzte Rückreferenzen) und dann, auch ein getipptes, in einem Hintergrund-Worker (Wachstum auf langen Zeilen, dann dein Text innerhalb des Zeitbudgets). Lässt sich kein Worker starten, läuft es nicht.
- **Tolerant gegenüber unsauberer Modell-Ausgabe.** Die Antwort des Modells wird nachsichtig geparst — Code-Fences werden entfernt, das erste balancierte JSON-Objekt wird extrahiert — und bei einem Parse- oder Validierungsfehler geht genau ein Retry mit dem konkreten Fehler zurück ans Modell, bevor eine klare Fehlermeldung erscheint.
- **Zweisprachige Oberfläche.** Englisch ist kanonisch; die Oberfläche folgt Obsidians Spracheinstellung und liefert eine vollständige deutsche Übersetzung.

### Im Detail

Transmute schließt eine Lücke, die Obsidian offen lässt: Die eingebaute Suche ist read-only, und die bestehenden Regex-Plugins (Regex Find/Replace, Search and Replace Regex, Apply Patterns) setzen alle voraus, dass man bereits weiß, wie man eine Regex schreibt. Transmute lässt die Änderung stattdessen in eigenen Worten beschreiben. Ein Ribbon-Icon (`replace`, Label „Transmute") und der Command **„Seitenleiste öffnen"** öffnen ein Panel in der Sidebar: Bereich wählen, Änderung beschreiben, **„Vorschau"** klicken — das Muster des Modells wird kompiliert, auf katastrophales Backtracking geprüft und gegen den Text ausgeführt — nie blind. Die gefundenen Treffer werden hervorgehoben angezeigt; einzelne Treffer an- oder abwählen (oder **„Alle auswählen"** / **„Keinen auswählen"** nutzen), die Anweisung beliebig oft nachschärfen, und erst schreiben, wenn alles passt.

## Verwendung

1. Das Plugin auf den lokalen Server ausrichten (siehe [Konfiguration](#konfiguration) weiter unten) und sicherstellen, dass ein Modell geladen ist.
2. Auf das Ribbon-Icon **„Transmute"** klicken (oder den Command **„Seitenleiste öffnen"** ausführen), um das Panel in der Sidebar zu öffnen.
3. Einen Bereich wählen: **„Ganze Notiz"** oder **„Auswahl"**.
4. Die Änderung im Anweisungsfeld beschreiben, z. B. *„Daten wie 26.09.2026 in 2026-09-26 umwandeln"*, und **„Vorschau"** klicken.
5. Die Vorschau prüfen: das erzeugte Muster, seine Klartext-Erklärung, und jeder Treffer mit Vorher/Nachher-Zeile und den Knöpfen **„Ersetzen“** und **„Behalten“**.
6. Nicht ganz richtig? Eine Anschluss-Anweisung im Nachschärf-Feld eintippen (z. B. *„aber nicht in Codeblöcken"*) und **„Nachschärfen"** klicken — das Modell sieht die vorherigen Runden und die tatsächlich erzeugten Treffer.
7. **„Anwenden“** klicken und den Dialog **„Änderungen prüfen“** bestätigen; einzelne Änderungen lassen sich dort noch ablehnen. Die angenommenen werden geschrieben und landen in Obsidians normalem Undo-Stack — **Cmd+Z** macht sie in einem Schritt rückgängig.

   Lieber in der Notiz selbst entscheiden? Unter **Einstellungen → Transmute → „Änderungen prüfen“** auf **„In der Notiz“** stellen: „Anwenden“ schreibt die Änderungen als Markierungen, und **„Änderungen in dieser Notiz prüfen“** zeigt je Änderung eine Karte. Eine Regel, die funktioniert hat, lässt sich darunter mit **„In der Bibliothek speichern“** behalten.

### Konfiguration

**Einstellungen → Community-Plugins → Transmute** öffnen. Die Einstellungen sind unter **„Connection"** und **„Behaviour"** gruppiert.

| Einstellung | Default | Wirkung |
|---|---|---|
| **Endpoints** | `["http://127.0.0.1:1234"]` | Geordnete Liste OpenAI-kompatibler Server, der Reihe nach probiert; der erste erreichbare wird genutzt. Mit dem LLM Endpoint Manager kommen die Endpunkte von dort, auch ein Claude-Eintrag ist nutzbar (die Textprobe geht dann an Anthropic, die Temperatur 0 eines Laufs wird an Claude nicht gesendet; bei „Automatisch“ gewinnt der erste erreichbare, aktivierte Chat-Eintrag in der Reihenfolge der Manager-Liste, wähle deinen lokalen Endpunkt ausdrücklich oder schiebe ihn nach oben, um lokal zu bleiben). Ein-Klick-Presets für LM Studio und Ollama, dazu ein Erreichbarkeits-Status pro Zeile und ein „Test connection"-Button. API-Schlüssel liegen im Schlüsselbund von Obsidian, nicht in der `data.json`. Ein Schlüssel gehört zu dem Server, für den er auf diesem Gerät eingegeben wurde; nach einem Wechsel auf einen anderen Server bietet die Zeile „Use it here too“. |
| **Modell** (je Endpunkt-Zeile) | `""` (leer) | Welches Modell die Zeile anfragt. Leer lässt den Server entscheiden, welches geladene Modell genutzt wird. Die Modellzeile oben im Panel (Dropdown aus `/v1/models` des aktiven Endpunkts, Aktualisieren-Taste, Denk-Schalter) schreibt in die aktive Zeile. |
| **Modell für Diagnosen** | Wie die Regel | Welches Modell „Warum trifft das nicht?“ beantwortet. Die Wahl gilt nur an dem Endpunkt, an dem du sie getroffen hast. |
| **Request** | Denken aus | Einklappbarer Abschnitt mit den Sampling-Werten und der Denkstufe, die gesendet werden, je Modus. Mit dem LLM Endpoint Manager gelten die Werte des dort gewählten Modellprofils, wo du selbst keine setzt. Transmute nutzt den Modus **Structured**. Die Temperatur geht immer mit `0` hinaus, unabhängig davon, was dieser Abschnitt zeigt. Die erste Antwort darf bis zu 15 Minuten dauern, solange ein Modell lädt; ein Zeitlimit gibt es nicht mehr als Einstellung. |
| **Default scope** | `file` (Ganze Notiz) | Mit welchem Bereich eine neue Regel startet — „Ganze Notiz" oder „Auswahl". Pro Lauf im Panel umschaltbar. |
| **Text sample sent to the model** | `2000` (Zeichen) | Wie viel Text des Bereichs zusammen mit der Anweisung mitgeschickt wird, damit das Modell sieht, worauf es trifft. |
| **Time budget for running the pattern (ms)** | `2000` | Ein Muster, das beim zeilenweisen Durchlauf länger als dieses Budget läuft, wird abgebrochen; die bis dahin gefundenen Treffer werden mit einem Hinweis angezeigt. |
| **Thinking** (Abschnitt Request, Schalter im Panel) | aus | Ob Reasoning-fähige lokale Modelle vor der Antwort denken. Aus schickt die Unterdrückungs-Parameter der Modellfamilie (und trennt `<think>`-Blöcke aus der Antwort ohnehin ab) — die Modelle antworten dadurch schneller und zuverlässiger. Auch im Panel umschaltbar. |

**Endpoint-Tipp:** die Base-URL **ohne** abschließendes `/v1` eintragen — der Client hängt `/v1` selbst an (ein abschließendes `/v1` wird ohnehin automatisch entfernt, beide Formen funktionieren also).

---

Zurück zum [Handbuch-Index](index.md) oder zur [Projekt-README](../../README.de.md).
