---
plugin: transmute
bereich: internal
summary: "Die Prüfpunkte laufen gegen ein laufendes Obsidian, nicht gegen einen Mock (CORE-TEST-02 b)."
---

# GUI-Smoke — obsidian-transmute

Die Prüfpunkte laufen **gegen ein laufendes Obsidian**, nicht gegen einen Mock (CORE-TEST-02 b). Was hier steht, ist der Teil, den die 405 vitest-Tests strukturell nicht sehen können: die Naht zwischen Plugin und Host — echtes DOM, echter Vault, echte Dateien, echter Event-Loop.

Der Treiber kommt **ohne LLM aus**: die Regel wird über den Handpfad („oder Regex selbst schreiben") gesetzt. Ein Smoke, der an einem Modell hängt, misst das Modell mit.

## Fahren

Der Smoke läuft in einer **Zweitinstanz** mit eigenem Profil und eigenem Port; die reguläre Instanz wird nie beendet oder neu gestartet. `--port` ist Pflicht, und der Lauf braucht den Lock für den eigenen Port.

```bash
UD=/tmp/obs-test-obsidian-transmute; mkdir -p "$UD"
lsof -nP -iTCP:<port> -sTCP:LISTEN; pgrep -f "user-data-dir=$UD"      # beides leer
cp ~/Library/Application\ Support/obsidian/obsidian-<version>.asar "$UD"/
# $UD/obsidian.json: {"vaults":{"nt":{"path":"<Vault>","ts":<ms>,"open":true}},"language":"en"}
# <Vault> = $STAGING_VAULTS_DIR/obsidian-transmute (Default-Name des Treibers) oder ein Wegwerf-Vault (npm run lab:vault -- --out ./test-vault --notes 400)
OBSIDIAN_PLUGIN_DIR="<Vault>/.obsidian/plugins/transmute" npm run deploy
python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label obsidian-transmute --intent "GUI-Smoke" --exclusive focus --port <port> --ttl 300
/Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir="$UD" --remote-debugging-port=<port> &
npm run smoke:gui -- --port <port> [--vault <Vault-Name>]
python3 ~/.claude/hooks/obsidian-cdp-lock.py release
```

Zwei Schalter für Klick-Punkte: `--halten <ms>` hält die Maustaste zwischen Press und Release; `--klick-gegenprobe` klickt nicht, dann muss jeder klickabhängige Punkt rot oder „nichts gemessen“ werden (gemessen 2026-10-14: 29 grün, 6 rot, 15 nichts gemessen). Der Undo-Abschnitt bleibt dabei „nichts gemessen“, weil Anwenden ohne Klick kein Undo anbietet; sein Punkt verlangt zusätzlich den ersetzten Zustand vor dem Klick und ist deshalb nie trivial grün. Ctrl-C räumt über das Abbruch-Modul der Brücke auf (Einstellungen zurück, Bühne weg, Fake-Manager aus, Bilanz, Exit 130).

Vertrauensdialog, eingeschränkter Modus und Aktivierung erledigt der Treiber (`bereiteInstanzVor`). Je Messlauf ein frischer Prozess; der erste Lauf nach einer Profilanlage ist ein Aufwärmlauf. Die Bilanz hat vier Zustände (grün · rot · übersprungen · nichts gemessen); Rot und „nichts gemessen" setzen Exit 1, ein Abbruch Exit 2. Der Nenner ist die Soll-Liste `ABSCHNITTE` im Treiber.

**Nur EIN Obsidian-Fenster offen lassen.** Bei mehreren Fenstern bringt `activate` das falsche nach vorn, und Chromium drosselt Timer in `hidden` Seiten auf 1 Hz — jede Zeitmessung wird dann Unsinn. Der Treiber prüft das und bricht mit klarer Meldung ab, statt still falsch zu messen.

**Den langen Lauf erzeugt der Treiber selbst.** Der Abschnitt „Abbruch“ legt `LANG_NOTIZEN` (6000) Notizen im Ordner `_transmute-smoke-lang` des Vaults an (über `vault.create`; nur auf die Platte geschrieben kannte Obsidian unter Last nach 60 s erst 4695 davon), misst „Renderer atmet“ und „Abbrechen“ und nimmt den Ordner danach wieder weg; ein Rest eines abgebrochenen Laufs wird beim Start entfernt. Grund (Baseline Welle 32, Obsidian 1.15.1): im 411-Notizen-Staging-Vault ist der Lauf mit `[a-z]` vor der ersten 10-ms-Abfrage durch, die beiden Punkte standen seit Wochen auf „übersprungen“ und „nichts gemessen“. Kennt der Vault danach nicht alle Notizen, sind beide Punkte „nichts gemessen“ mit der Zahl der gesehenen Notizen im Grund, nie „übersprungen“. Das Anlegen dauert unter Last bis zwei Minuten (gemessen 114 s bei Load 20 bis 35). Der Staging-Vault selbst bleibt klein; ein 12.000-Notizen-Vault (`npm run lab:vault -- --out ./test-vault --notes 12000`) ist nicht mehr nötig, taugt aber weiter für Handproben.

**Der Deploy-Schritt ist nicht optional, und der Treiber verlässt sich nicht darauf.** Vor dem ersten Prüfpunkt vergleicht er die `main.js` im Vault per sha1 mit der frisch gebauten im Repo (`requireEigenerBuild` aus der zentralen Brücke) und bricht ab, wenn sie auseinanderfallen — bei einer Store-Installation ebenso wie bei einem alten Deploy.

Der Grund ist ein gemessener Fehlschlag, kein Vorsichtsprinzip: `manifest.version` ist für diese Frage **strukturell blind**, weil Store-Build und Repo-Build dieselbe Nummer tragen. Am 2026-08-30 standen deshalb workspace-weit 69 von 150 grünen Prüfpunkten auf unbelegtem Code — der 25/25-Lauf dieses Repos vom 28.08. war einer davon. Den Pfad holt der Treiber aus der **laufenden** Instanz (`app.vault.adapter.basePath`), nicht aus einer Konvention: er dockt per `--vault` an ein beliebiges Fenster an, und ein konfigurierter Pfad prüfte sonst eine Datei, die mit dem Lauf nichts zu tun hat.

## Prüfpunkte (nach Bereichen)

| Bereich | Was gemessen wird |
|---|---|
| Umfang | Umfangs-Block erscheint · Kandidatenzahl · Ordner-Filter grenzt ein · leerer Umfang meldet sich als eigener Fall · Vorschau-Knopf dann gesperrt |
| Vorschau | Handpfad ohne Modell · Dateiliste · **eingeklappt startend** · Zusammenfassung · Aufklappen · Tri-State bei teilweiser Auswahl |
| Anwenden | Bestätigungsdialog über der Schwelle · Ergebnismeldung · **die Ersetzung steht wirklich in der Datei** · Snapshot auf der Platte · Rückgängig-Knopf |
| Rückgängig | unveränderte Datei wird hergestellt · **seither bearbeitete Datei bleibt unangetastet** · übersprungene Datei wird benannt |
| Offenes Fenster (NA1 bis NA6) | **NA1, zwischen Filtern und Anwenden:** Bereich „ganzer Vault“, Filter auf ein Feld, drei Notizen passen, die Regel steht. Dann verliert eine den Feldwert, eine wird in einen anderen Ordner verschoben, eine passende kommt dazu. Vorschau berechnen und anwenden: Die herausgefallene Notiz ist Byte für Byte gleich, die neue und die verschobene sind ersetzt, die Zeile „3 von y Notizen“ stimmt. **NA2, zwischen Vorschau und zweitem Anwenden:** eine Notiz mit drei Einträgen `- [ ] Rechnung offen`, jeder mit eigenem Kunden darunter; den mittleren abwählen, den ersten in der Notiz löschen, anwenden (die Notiz wird übersprungen, die Meldung zählt sie), neue Vorschau: Der mittlere ist weiter abgewählt, der letzte angehakt; wieder anwenden ersetzt nur den letzten. **NA3, umbenannt:** zwei Notizen mit je zwei Treffern, in jeder den zweiten abwählen; die eine umbenennen und zugleich ändern, von der anderen den Ordner umbenennen, neue Vorschau: in beiden ist der zweite weiter abgewählt, Anwenden lässt ihn stehen (braucht Kit 0.171.1). **NA4, in eine andere Notiz gezogen:** in einer Notiz eine Zeile abwählen, sie ausschneiden und in eine zweite Notiz des Filters einfügen, neue Vorschau: Dort ist sie weiter abgewählt, Anwenden lässt sie stehen und ersetzt den Rest (braucht Kit 0.171.1). **NA5, offene Änderung:** „Änderungen prüfen“ auf „In der Notiz“, eine Notiz mit einem freien Treffer und einem in einer offenen Änderung; die Vorschau über den ganzen Vault zeigt den zweiten ohne Haken und nennt ihn in der Meldung, Anwenden lässt die Änderung Zeichen für Zeichen stehen (braucht Kit 0.171.2). **NA6, Notiz und Vault:** in der offenen Notiz den zweiten von drei Treffern abwählen, auf „ganzer Vault“ wechseln, Vorschau: Er ist auch dort abgewählt. Dort den dritten abwählen und zur Notiz zurück: Beide sind abgewählt, und der Lauf lässt beide stehen (braucht Kit 0.171.2). Gegenprobe: an 0.30.0 müssen NA1 und NA2 rot sein, an 0.31.1 NA3 bis NA6 (`npm run smoke:gui -- --port <port> --nur OffenesFenster`) |
| Auswahl bei gleich lautenden Zeilen (AF8) | Dreimal dieselbe Zeile, die mittlere markieren, Bereich „Auswahl“. Dann die erste löschen und anwenden: Ersetzt wird die markierte Zeile, oder es wird nichts geschrieben und das Fenster bittet, neu zu markieren. Nie ersetzt wird die dritte, die an ihren Platz gerückt ist (braucht Kit 0.171.1). Gegenprobe: an 0.31.1 rot (`--nur Fenster`) |
| Modell für Diagnosen (DM1 bis DM3) | Zwei Stub-Server mit denselben zwei Modellen, gelesen wird das `model` der angekommenen Anfrage. **DM1:** nichts gewählt, die Zeile zeigt „Wie die Regel“, die Diagnose nutzt das Modell der Regel. **DM2:** in den Einstellungen gewählt, nur die Diagnose wechselt, eine neue Regel nicht. **DM3:** anderer Endpunkt, dort gilt wieder das Modell der Regel; die Wahl bleibt gespeichert und gilt am alten Endpunkt weiter. Einzeln: `--nur DiagnoseModell` |
| Hub | Tab-Leiste mit zwei Tabs, Icons gerendert · Bibliothek listet die Regel mit Ausführen-Knopf · **Ausführen wechselt in den Arbeitsbereich und füllt die Felder** |
| Grenzen | unvollständig gemessene Datei ist gesperrt |
| Event-Loop | **Renderer atmet während des Laufs** (s. u.) |
| Einstellungen | Bereich „Vault" überlebt Setter **und** Neuladen |
| i18n | kein roher Übersetzungs-Schlüssel im Panel |
| Claude (CL1–CL3) | der Claude-Eintrag des Managers kommt nur mit Opt-in und das Plugin wählt ihn · Lauf gegen den Anthropic-Stub: `x-api-key`, `anthropic-version`, `model`, `max_tokens`, **kein `temperature` im Body**, `override-dropped` in „Letzte Anfrage“ · 529 `overloaded_error` endet im Fehlerzustand mit der Meldung der API |
| Modellzeile (MZ1–MZ4, G2) | die Zeile des Kits (`.okit-model-bar`) steht **über** dem Arbeitsbereich: Fake-Manager mit zwei Modellen → Liste, *Automatic (<Standard-Modell>)*, ein Wechsel schreibt `choice.model`, *Automatic* leert es (MZ1) · ein Voll-Draw (`draw()` der View, ohne Klick, weil ein Mausklick den Fokus selbst nimmt) lässt dasselbe Element, Fokus und Wahl stehen, das Anweisungsfeld im gezeichneten Bereich wird dabei ersetzt (MZ2) · während der Erzeugung gesperrt, danach bedienbar (MZ3, Stub mit 2,5 s Verzögerung) · Denk-Knopf: Claude via Manager „Thinking: lowest level“ mit dem Grund im `aria-label`, lokales Modell ohne Familie „Thinking off“ (MZ4) · G2 wählt über das Dropdown der Zeile in die aktive Zeile (lokaler Stub mit zwei Modellen), *Automatic* leert sie. Das Panel-Blatt wird vor jedem Öffnen geschlossen (`closeExtraLeaves` trifft es nicht, es trüge die Liste vom Öffnen). Grenze: der Fake-Manager trägt keine Familie je Endpunkt, „Familie aus der Quelle statt aus dem Modellnamen“ ist am Fake nicht messbar (der Unit-Test der View hat es mit einem Namen ohne Familie) |
| Gruppen je Endpunkt (GR1–GR3) | der zentrale Fake-Manager (`installFakeManager`, drei Endpunkte `lm`, `zwei`, `aus` unerreichbar) und `fakeManagerAendere` (`tools/obsidian-cdp/fake-manager.ts`, meldet „changed“): ohne Manager keine `optgroup`, mit Manager eine Gruppe je Endpunkt (der unerreichbare mit gesperrter Option „not reachable“), die Wahl unter dem zweiten Endpunkt schreibt `choice = { endpointId, model }` in die data.json (GR1) · der Manager schaltet `zwei` ab, neu aufgelöst: die Zeile zeigt „Automatic (…)“ mit Warnzeichen „zwei is switched off“, die gespeicherte Wahl bleibt, wieder an gilt sie wieder (GR2) · der Manager entfernt `aus` und meldet „changed“: die Zeile zeichnet sich neu (drei → zwei Gruppen), dasselbe `select`-Element, das Plugin abonniert den Manager nicht selbst (GR3). Gegenproben des Treibers: `--mutation endpoints` (die Verbindung kennt keine Endpunkte: GR1 rot, GR2/GR3 nichts gemessen) und `--mutation abo` (weder `llm.subscribe` noch `api.on` melden etwas: GR2 und GR3 rot) |
| Schlüssel je Server (Z1) | eigene Endpunkt-Liste ohne Manager, zwei Stubs auf verschiedenen Ports: Platzhalter-Schlüssel an die erste Adresse, Adresse auf die zweite geändert: die Zeile sagt „Key belongs to another server“ und bietet „Use it here too“, keine Anfrage an die neue Adresse trägt den Schlüssel; nach dem Klick kommt er an (Gegenprobe im Punkt). Der Schlüssel wird mit `secretStorage.deleteSecret` abgeräumt, auch beim Abbruch |
| Redline (RD1) | eine Probezeile mit den Klassen der Trefferzeile (`okit-redline`, `-del`, `-ins`) im Panel, Kontrast von Streichung und Einfügung gegen den wirksamen Grund (Pixel einer Canvas-Fläche, damit `color-mix()` jedes Format haben darf), hell und dunkel, je mindestens 4,5 zu 1, und beide Formen (Durchstreichen, Unterstreichen) stehen da; mit `$SHOT_DIR` ein Bild je Thema. Gemessen 2026-11-14: hell 5,30 / 7,59, dunkel 6,91 / 4,64. `--mutation redline` setzt die alte dunkle Einfügung (80 statt 75 Prozent) ein: 4,41, RD1 rot |
| Linkschutz (LK1) | der Denktext des Modells (Gemma-Stub: Denken vor `<channel|>` mit `[gekappt](javascript:…)` und `[Ziel](https://…)`) geht durch `neutralizeModelMarkdown` und den DOM-Wächter in `.transmute-reasoning-body`: der gekappte Link trägt kein `href` und hat die Farbe des Texts, keine Linie, keinen Zeiger, kein Icon und keinen Abstand rechts; der Link mit Ziel (Gegenprobe) bleibt ein Link. Die zwei Regeln in `styles.css` (`.transmute-reasoning-body a:not([href])`, Kopie von `STREAM_AREA_CSS` des Kits 0.72.0 mit eigenem Vorfahren) tragen den Punkt: ohne sie rot |
| Pflicht (P1–P2c) | die zwei Pflichtpunkte für einen wachsenden Ausgabebereich, Bausteine aus `tools/obsidian-cdp/pflichtpunkte.ts`: **Fokus-Erhalt** (P1, Tippen ins Regex-Feld behält den Fokus 1200 ms, das Panel zeichnet bei jedem Tastendruck in der Regel neu; P1b Gegenprobe mit einem Auslöser, der dem Feld den Fokus nimmt, muss P1 rot machen) und **Erreichbarkeit** (P2, Regelfelder und Aktionsknöpfe treffen sich nach `scrollIntoView` selbst, während der aufgeklappte Denktext `.transmute-reasoning-body` mit 120 Zeilen gefüllt ist und `.okit-hub-panel` rollt; P2b dasselbe im kurzen Panel, 420 px; P2c Gegenprobe ohne Rollbalken macht 3 von 5 Elementen unerreichbar). Gemessen 2026-11-03 (Obsidian 1.15.0): alle fünf grün. Der Wächter `tools/treiber_check.py` (`TREIBER-PFLICHT`) verlangt sie, weil der Treiber den Kit-Strom nennt |

### Der Prüfpunkt, um den es eigentlich geht

**„Renderer atmet während des Laufs"** zählt, wie oft der Lauf eine Nachricht (`null`) an einen `MessagePort` schickt — das ist die Makrotask-Pause des Kits (`macrotask-pause`, seit Welle 36; vorher `setTimeout(…, 0)`, das Chromium im Hintergrund drosselt) — also die UI-Freigabe **direkt**, nicht ihre Nebenwirkung. `setTimeout(…, 0)` anderer Herkunft zählt der Treiber getrennt mit (Obsidian ruft es selbst oft) und wertet es nicht. Drei Anläufe über die Nebenwirkung („laufen fremde Makrotasks?") waren allesamt irreführend: einmal maß die Drosselung mit, zweimal war der Lauf schlicht kürzer als der Freigabe-Takt. Der Punkt eicht deshalb zuerst die Timer-Kette des Fensters und meldet die Bedingungen im Ergebnis mit.

## Durchläufe

NA3 bis NA6 und AF8: noch nicht gefahren.

### 2026-12-25 — Obsidian 1.16.2, Welle 50 (Pin obsidian-kit `e6d6055` / code-kit 0.144.0, NA1 und NA2 neu) · **105 grün · 0 rot · 0 übersprungen · 0 nichts gemessen von 105**

Stand `d943541`, Zweitinstanz, frisches Profil, eigener Staging-Vault, 321 s. NA1: Kandidaten vorher „3 of 416 notes“, nach der Vorschau „3 of 417 notes“; die herausgefallene Notiz blieb Byte für Byte gleich, die neue und die verschobene wurden ersetzt. NA2: Haken der neuen Vorschau „aus, an“, der abgewählte Eintrag blieb stehen. Gegenprobe am Tag 0.30.0 mit demselben Treiber (`--nur OffenesFenster`): beide rot. NA1 schrieb dort in die herausgefallene Notiz und ließ die neue und die verschobene aus, NA2 setzte den abgewählten Haken wieder und ersetzte den falschen Eintrag.

### 2026-12-05 — Obsidian 1.15.1, Welle 42 (Runde B, Auftrags-Fenster, Pin obsidian-kit b9167d8e / code-kit 0.109.0) · **90 grün · 0 rot · 1 übersprungen · 1 nichts gemessen von 92**

Zweitinstanz, frisches Profil, frischer eigener Staging-Vault, Modelle nur als Attrappen; gleiche Bilanz bei Last um 54 (Pin 57f6c26b) und um 5 (Endpin). Ein Lauf auf einem Vault mit Resten eines abgebrochenen Bilderlaufs war 5-mal rot (9 statt 8 Dateien, 3 statt 1 Stand): der Vault muss frisch sein. Treiber auf die Naht `plugin.desk` umgestellt; neu: LK1/LK2 (Denktext und unbrauchbare Antwort bleiben Text) und AF1–AF7 (Cursor und Rollstand nach „Anwenden“ samt einem Cmd+Z, Auswahl, Strom mit „Stop“, Server ohne CORS, Schließen im Lauf mit Statusleiste, Statusleiste aus, „Denken umschalten“). LF1–LF3 (Läufe, Altlauf mit Binärdatei) grün. „Renderer atmet“ blieb ohne Messung: der Hauptstrang war nach dem Klick rund 5 s in einem Stück belegt, ohne UI-Freigabe; ein Vergleich mit Runde A unter gleicher Last steht aus. „Abbrechen beendet den Lauf“ bleibt übersprungen.

### 2026-12-05 — Obsidian 1.15.1, Welle 42 (Runde A, Pin obsidian-kit 0.130.0 / code-kit 0.108.0) · **84 grün · 0 rot · 1 übersprungen · 0 nichts gemessen von 85**

Stand `1e577ee`, Zweitinstanz, frisches Profil, eigener Staging-Vault (`lab:vault --notes 400`, `--vault`). Neu im Treiber: PR1–PR5 (Prüfdialog), ST1–ST4 (Stände), LF1–LF3 (Läufe). „Abbrechen beendet den Lauf“ bleibt übersprungen.

Zusätzlich eine einmalige Probe an einem eigenen Vault mit einem Lauf, den der Build von 0.23.0 geschrieben hat: Der neue Stand listet ihn unter „Saved runs“ und holt beide Dateien zurück. Eine Latin-1-Notiz darin hatte 0.23.0 beim Ersetzen beschädigt (Byte `fc` wurde `ef bf bd`); zurück kommt nur dieser beschädigte Text. Der neue Stand schreibt bei einem Lauf, der eine solche Notiz enthält, nichts; nach dem Abwählen läuft er über die übrigen.

### 2026-12-05 — Obsidian 1.15.1, Welle 42 (Merge des Umzugs, Pin obsidian-kit 0.128.0 / code-kit 0.106.1) · **71 grün · 0 rot · 1 übersprungen · 1 nichts gemessen von 73**

Stand `038fe5f`, Zweitinstanz, Fokus-Lock; dreimal dieselbe Bilanz bei Last 25 bis 89. „Renderer atmet“ blieb ohne Messung: der Lauf über die 6000 kleinen Notizen war vor der ersten Abfrage durch (0 Freigaben, Ergebnis stand). Vierter Lauf am selben `main.js` mit lokal vergrößerten Notizen (30 Zusatzzeilen je Notiz, Treiber danach zurückgesetzt, nicht committet): **72 grün · 0 rot · 1 übersprungen · 0 nichts gemessen**, 2 UI-Freigaben in 1260 ms. Ein Versuch mit 18 000 Notizen brach beim Anlegen an der Zeitüberschreitung ab (71/0/0/2, Last 89). CLI-Aktionen (5, Beschreibungen und Flags) und Befehle gleich dem Stand vor dem Merge.

### 2026-12-05 — Obsidian 1.15.1, Welle 42 (Umzug ins Kit, Pin obsidian-kit `50345bbc` = 0.127.0 plus App, code-kit 0.106.0) · **72 grün · 0 rot · 1 übersprungen · 0 nichts gemessen von 73**

Zweitinstanz Port 9816, Staging-Vault als Kopie `transmute-w42` (`--vault`). Gleiche Bilanz wie am 2026-11-18. Ein Lauf am Zwischenpin (kit 0.126.0) hatte „Renderer atmet“ als nichts gemessen (71/0/1/1), die Wiederholung am selben Stand 72/0/1/0. „Abbrechen“ bleibt übersprungen.

### 2026-12-05 — Obsidian 1.15.1, Welle 42 (Release 0.23.0, Kit 0.127.1) · **71 grün · 0 rot · 1 übersprungen · 1 nichts gemessen von 73**

Stand `14ab8fe`, Zweitinstanz. „Renderer atmet“ blieb ohne Messung (Lauf in 2 s nicht angelaufen; der bekannte wechselnde Punkt, `cooperative-yield`, `macrotask-pause` und `run.ts` sind in diesem Stand bis auf die Herkunftszeile unverändert). Zusätzlich eine einmalige Probe mit 12 von 12 Punkten: „Rückgängig“ nach einem vault-weiten Lauf stellt vier Notizen her; mit verändertem Vorabstand und mit verändertem Manifest erscheint die Meldung, die Ansicht bleibt bedienbar und nichts wird geschrieben; Denktext mit Link, Bild, Einbettung und Callout geht durch den Wächter. Ein erster Lauf direkt nach der Probe hatte 70 grün, 1 rot („Kandidatenzahl“): das offene Panel der Probe trug noch ihren Ordnerfilter.

### 2026-11-18 — Obsidian 1.15.1, Welle 36 (Pin obsidian-kit 0.95.0 / code-kit 0.75.0, Makrotask-Pause) · **72 grün · 0 rot · 1 übersprungen · 0 nichts gemessen von 73**

Die UI-Freigabe des Vault-Laufs ist die Kit-Pause `createMacrotaskPause` statt `setTimeout(resolve, 0)`. Gemessen in einer Zweitinstanz (Port 9763, Profil frisch, 40 aufeinanderfolgende Pausen je Arm): sichtbar 4,3 ms je `setTimeout(0)`-Pause, versteckt (Prozess per System Events versteckt, `visibilityState` hidden) 125 bis 135 ms, bei +2 s, +1 min, +5 min und +6 min gleich; die `MessageChannel`-Pause kostet in allen fünf Armen 0,005 bis 0,013 ms. Der Zähler des Punktes „Renderer atmet“ zählt jetzt Nachrichten (`null`) an einen `MessagePort`. Mutationsprobe: mit der alten `setTimeout`-Pause im Plugin ist der Punkt rot (0 UI-Freigaben in 1216 ms), mit der Kit-Pause grün (2 UI-Freigaben). Baseline davor 71 grün · 0 rot · 1 übersprungen · 1 nichts gemessen (der Punkt „Renderer atmet“ erkannte den Lauf nicht, derselbe Befund wie in den Läufen davor). „Abbrechen beendet den Lauf“ bleibt übersprungen: der Lauf ist beim Klick fertig.

### 2026-11-14 — Obsidian 1.15.1, Welle 34 (Pin obsidian-kit 0.89.0 / code-kit 0.68.0, Modellzeile mit Gruppen, Redline) · **71 grün · 0 rot · 1 übersprungen · 1 nichts gemessen von 73**

Zweitinstanz mit `--lang=en-US` (ohne den Schalter steht die Oberfläche auf Deutsch, und alle Klickpunkte fanden ihre Knöpfe nicht: 11 Rot, die keine Befunde am Plugin waren). Neu: GR1–GR3 und RD1; umgeschrieben auf den Stand des Kits: D1, D2 und MZ4 messen die Denk-Steuerung der Modellzeile als Dropdown (seit Kit 0.73.0 in der Zeile immer ein `<select>` mit den Stufen des Modells, der Knopf gilt nur außerhalb der Zeile), MZ1 und G2 wählen den Eintrag über das Modell, weil die Werte der Gruppen kodiert sind (Endpunkt, Trenner, Modell). Die zwei offenen Punkte sind dieselben wie in den Läufen davor: „Renderer atmet“ (der Lauf kam in 2 s nicht an) und „Abbrechen“ (der Lauf war beim Klick schon fertig). **Gegenproben (Port 9770, Läufe mit deutscher Oberfläche, die GR-Punkte klicken nichts):** `--mutation endpoints` gab GR1 rot, GR2 und GR3 nichts gemessen (die Ausgangslage fehlt); `--mutation abo` gab GR1 grün, GR2 und GR3 rot; `--mutation redline` gab RD1 rot (dunkle Einfügung 4,41). **Bild:** Redline hell und dunkel angesehen (Streichung und Einfügung lesbar, beide Formen sichtbar), die Probezeile trägt die echten Klassen, ist aber keine Trefferzeile aus einer Vorschau.

### 2026-11-11 — Obsidian 1.15.1, Welle 32 (Pin unverändert, `answer-retry` aus code-kit 0.63.0) · **68 grün · 0 rot · 0 übersprungen · 0 nichts gemessen von 68**

Baseline davor 66 grün · 0 rot · 1 übersprungen · 1 nichts gemessen von 68 (411 Notizen, „Renderer atmet“: Lauf in 2 s nicht angelaufen, „Abbrechen“: Lauf beim Klick fertig). Der Treiber erzeugt den langen Lauf jetzt selbst (siehe oben). Zwischenläufe: Anlegen nur auf der Platte, 6000 Notizen: einmal 68/0/0/0, einmal 66/0/0/2 (4695 von 6000 nach 60 s, beide Punkte ehrlich „nichts gemessen“); über `vault.create` 68/0/0/0 (6000 in 114 s, „Renderer atmet“: 1 UI-Freigabe in 737 ms, „Abbrechen“: 3119 ms nach dem Klick). CL3 sieht eine Anfrage am Stub statt zwei: die Sitzung fragt bei einem Endpunktfehler nicht mehr nach (`answer-retry`).

### 2026-10-26 — Obsidian 1.14.5, Welle 28 (Pin obsidian-kit 0.72.0 / code-kit 0.38.0, LK1 neu) · **61 grün · 0 rot · 1 übersprungen · 1 nichts gemessen von 63**

Baseline davor 60 grün · 0 rot · 1 übersprungen · 1 nichts gemessen von 62 (Pin 0.70.0). Die zwei Zeitpunkte-Punkte („Renderer atmet“ nicht gemessen: der Lauf kam in 2 s nicht an; „Abbrechen“ übersprungen: der Lauf war beim Klick fertig) sind in beiden Läufen gleich, unter Last. LK1 (Link-Wächter im Denktext) neu grün; Mutation (die zwei Regeln für `.transmute-reasoning-body` entfernt): LK1 rot (gekappter Link violett, unterstrichen, Zeiger, Icon, 13,5 px Abstand). Lauf mit `--exclusive all`.

### 2026-10-25 — Obsidian 1.14.5, Welle 27 (Pin obsidian-kit 0.70.0 / code-kit 0.37.5, Modellzeile des Kits) · **60 grün · 0 rot · 2 übersprungen · 0 nichts gemessen von 62**

Vorher (Baseline, Pin 0.69.1/0.36.0, HEAD `62dfabf`): 56 grün · 0 rot · 1 übersprungen · 1 nichts gemessen von 58; die zwei Punkte „Renderer atmet“ und „Abbrechen“ sind im 400-Notizen-Vault nicht messbar und wechseln je Lauf zwischen „übersprungen“ und „nichts gemessen“. MZ1–MZ4 neu, G2 läuft über das Dropdown der Zeile.

**Rot gesehen vor dem Bau**, an einer Kopie des Stands davor mit dem neuen Treiber: MZ1, MZ2, MZ3, MZ4 und G2 rot (die Zeile fehlt), 55 grün. **Mutationen, je rot:** Sperre entfernt → MZ3; Zeile in den gezeichneten Bereich gelegt → MZ1–MZ4 und G2 (D1 nichts gemessen); `update()` im Voll-Draw entfernt → MZ3; `destroy()` in `onClose` entfernt → der Unit-Test „onClose meldet die Zeile ab“ (am DOM des Treibers nicht zu sehen). `--klick-gegenprobe`: D1, D2 und alle klickabhängigen Punkte rot oder nichts gemessen; MZ1–MZ4 und G2 bleiben grün, weil sie das Dropdown über `change`-Ereignisse bedienen und nichts anklicken (ein Mausklick auf ein `<select>` wählt nichts). Sichtprüfung hell und dunkel, 520 und 280 px (bei 280 px steht der Denk-Knopf unter dem Dropdown: Verhalten des Kits).

### 2026-10-25 — Obsidian 1.14.5, Welle 26 (Pin obsidian-kit 0.69.1 / code-kit 0.36.0, Claude-Opt-in) · **56 grün · 0 rot · 2 übersprungen · 0 nichts gemessen von 58**

Vorher (Baseline, Pin 0.61.0/0.34.0, Staging-Vault `obsidian-transmute` neu mit `lab:vault --notes 400` angelegt): 53 grün · 0 rot · 1 übersprungen · 1 nichts gemessen von 55. Die zwei Punkte „Renderer atmet“ und „Abbrechen“ sind im 400-Notizen-Vault nicht messbar (der Lauf ist nach 65 bis 92 ms durch, unter dem Freigabe-Takt von 250 ms) und kamen in den späteren Läufen als „übersprungen“, im ersten Baseline-Lauf als „nichts gemessen“; wie vor Welle 20 zwei Übersprungene, kein Befund am Plugin. Neu sind CL1–CL3 (Abschnitt `Claude`): der Fake-Manager mit `transport: "anthropic"` und der Anthropic-Modus des zentralen Stubs. CL2 liest „Letzte Anfrage“ aus `display()` des Einstellungs-Tabs (`.okit-request-deviation`): „Request values not sent, the model does not accept them: temperature.“ CL3 stellt zwei 529-Antworten bereit: damals wiederholte die Sitzung einen Endpunktfehler einmal, mit nur einer Antwort kam die Regel durch und der Punkt war rot (Treiberfehler, behoben). Seit `answer-retry` (Welle 32) fragt die Sitzung bei einem Endpunktfehler nicht mehr nach: CL3 sieht eine Anfrage am Stub (vorher zwei).

Gegenprobe, jeder Punkt einzeln rot gemacht: (A) falscher Schlüssel im Fake-Manager → CL2 und CL3 rot (`invalid x-api-key`); (B) keine 529-Antwort → CL3 rot, CL1/CL2 grün; (C) `anthropic: true` aus dem Build entfernt, gebaut und deployt, frischer Prozess → CL1, CL2, CL3 rot (Backend `unknown`, 0 Anfragen am Stub, CL3 meldet „has no usable endpoint“). Danach Build und Treiber wie vorher.

### 2026-10-12 — Obsidian 1.14.4, Welle 20 (B2: Pin obsidian-kit 0.59.0, Brücke `fc71211`) · **48 grün · 0 rot · 2 übersprungen von 50**

Vorher (B1, Pin 0.57.0): 48/0/2/0 von 50. Keine Verschiebung; die Detailzeilen aller V-, M-, S-, llm-lab-, H- und G-Punkte sind bis auf die turnId identisch. `ENDPOINT_LIST_CSS` in `styles.css` neu kopiert (der Treiber prüft die Endpunkt-Zeile nicht über Kindselektoren). `settings.png` neu aufgenommen.

### 2026-10-12 — Obsidian 1.14.4, Welle 20 (B1: zentraler LLM-Stub und Fake-Manager, Brücke `fc71211`) · **48 grün · 0 rot · 2 übersprungen von 50**

Der eigene HTTP-Server des Treibers (`startFakeEndpoint`) ist eine dünne Hülle über `startLlmStub`, der Fake-Manager des Abschnitts „Manager“ kommt aus `installFakeManager`/`entferneFakeManager`. Gleiche Lage wie vorher (Port 9392, frischer Prozess), Bilanz unverändert; die Detailzeilen aller V-, M-, S- und llm-lab-Punkte sind bis auf die turnId identisch. Ein erster Lauf zeigte „Renderer atmet“ als nichts gemessen („Lauf ist in 2 s nicht angelaufen“, Abschnitt vor jedem Stub); zwei Wiederholungen mit frischem Prozess lagen wieder bei „übersprungen: Lauf nach 110 ms durch“. Der Apple-Fake (zwei Endpunkte, Transport `shortcuts`) bleibt lokal, weil `FakeEndpunkt` weder `transport` noch `shortcut` noch den `list`-Filter `transports` kennt.

### 2026-10-12 — Obsidian 1.14.4, Welle 20 (Bibliothek-Tab im Hub) · **48 grün · 0 rot · 2 übersprungen von 50**

Vorher (frischer Prozess nach Aufwärmlauf, Port 9392): 45 grün · 0 rot · 2 übersprungen von 47. Neu sind die drei Hub-Punkte T1–T3; sonst hat sich nichts verschoben (die zwei Übersprungenen sind weiter „Renderer atmet“/„Abbrechen“: der Lauf war nach 83 ms durch). Der erste Lauf mit T3 war **rot** (Muster- und Ersetzungsfeld leer nach „Ausführen“): `editRule` meldet „edit“ und zeichnet die Regel-Felder nicht neu; das gab es schon bei der alten Preset-Knopfzeile. Behoben mit einem Voll-Draw vor dem Tab-Wechsel, Unit-Test mit Mutationsprobe in beide Richtungen.

### 2026-10-09 — Obsidian 1.14.4, Welle 15 (Verbindungs-Tausch auf `createLlmConnection`) · **43 grün · 0 rot · 1 übersprungen von 44**

Vorher (frischer Prozess nach Aufwärmlauf): 39 grün · 0 rot · 1 übersprungen von 40. Der Aufwärmlauf im selben Fenster direkt nach dem Vertrauensdialog zeigte 31 grün · 5 rot (Bestätigungsdialog, Anwenden, Snapshot, Rückgängig) und zählt nicht. Neu sind V1–V4: V1 der Transport sieht den Platzhalter statt `Bearer …`, die Regel kommt im Original an (der Fake-Endpunkt spiegelt den Platzhalter in `regex`), V2 der Schlüssel steht nach `resolve({ force: true })` nicht mehr in `data.json` (stattdessen `secretId`) und erreicht den Server trotzdem als `Authorization`-Kopf, V3 die Anfrage trägt `stream: false` und `temperature: 0`, V4 derselbe Weg mit einem mehrzeiligen PEM-Block, `JSON.parse` gelingt und das Original ist da.

Gegenprobe: mit `restoreContent: "text"` statt `"json"` ist V4 **rot** (`JSON.parse: Bad control character in string literal`), V1–V3 bleiben grün. Der Treiber ruft `p.llm.invalidate()` und `p.llm.resolve()` statt der alten `p.resolver`/`isShortcutsEndpoint()`. Der eine übersprungene Punkt („Renderer atmet“) ist der Vorbestand der Baseline.

### 2026-10-01 — Obsidian 1.14.3, Welle 14 (Apple-Intelligence-Endpunkt) · **39 grün · 0 rot · 1 übersprungen von 40**

Vorher (frischer Prozess nach Aufwärmlauf): 34 grün · 0 rot · 1 übersprungen von 35. Neu sind S1–S5: S1 der Fake-Manager liefert den Apple-Endpunkt nur bei Opt-in (misst den Fake selbst), S2 das Dropdown zeigt „Apple Intelligence (on-device)“, S3 die Wahl macht `isShortcutsEndpoint()` wahr und der Hinweis zu den Grenzen steht im Tab, S4 ein Lauf öffnet die `shortcuts://`-URL mit dem Namen und dem Nutzertext (`window.open` **vor** dem Anstoß gestubbt, im `finally` zurückgebaut), S5 die Zeitüberschreitung (Kurzbefehl-Frist 3 s, kein Callback) endet im Fehlerzustand mit dem Schlüssel `error.shortcut.timeout`.

Gegenprobe: ohne `transports: ["http", "shortcuts"]` im Settings-Tab sind S2–S5 **rot** (35 grün · 4 rot), S1 bleibt grün. Ein echter Rundlauf (die Kurzbefehle-App antwortet) ist nur am Gerät möglich und bewusst kein Prüfpunkt. Der eine übersprungene Punkt („Renderer atmet“) ist der Vorbestand der Baseline.

### 2026-08-16 — Obsidian 1.13.7, Vault mit 12.002 Notizen · **25/25**

Erster Lauf des Treibers. **Zwei echte Fehler gefunden, die 403 grüne Unit-Tests nicht sahen** — beide an derselben Stelle: dem Versprechen, dass ein vault-weiter Lauf abbrechbar ist.

1. **Die UI-Freigabe stand hinter einem `continue`.** In `runOverFiles` lagen Fortschritt und `yieldToUi` am Schleifenende — hinter dem `continue` für „zu viele Treffer". Ein Muster wie `[a-z]` reißt die Obergrenze in *jeder* Datei, also wurde die Oberfläche **nie** freigegeben: ausgerechnet im teuersten Fall war der Abbrechen-Knopf Dekoration. Behoben durch eine `else`-Kette ohne `continue`; zwei Regressionstests (`vault-run.test.ts`) decken beide Ausprägungen ab (Obergrenze, unlesbare Datei).
2. **Jeder Fortschritt zeichnete die komplette Trefferliste neu.** Bei 11.770 betroffenen Dateien kostet das mehr als der Lauf selbst und blockiert genau die Oberfläche, die der Fortschritt informieren soll. `renderVaultBody` lässt die Liste während des Laufs jetzt weg — inhaltlich ohnehin richtig, solange es kein vollständiges Ergebnis gibt.

**Gegenprobe** (zweimal gefahren, der Schritt, der den Smoke gültig macht):

| Ausgebaut | Erwartet rot | Gemessen |
|---|---|---|
| `yieldToUi` im Lauf-Aufruf | „Renderer atmet" | **24/25** — genau dieser Punkt, 0 statt 1 Freigabe |
| Schutz in `restoreSnapshot` | „bearbeitete Datei bleibt unangetastet" + „übersprungene wird benannt" | **23/25** — genau diese zwei |

Übersprungen: **„Abbrechen beendet den Lauf"** — ein Klick von außen kommt bei diesen Laufzeiten immer zu spät. Der Mechanismus dahinter ist über die UI-Freigabe abgedeckt; der Klickpfad selbst bleibt Handarbeit.

Nicht automatisiert (bewusst): ob die Liste *gut aussieht*, ob Abstände stimmen, ob sich das Aufklappen flüssig anfühlt. Dafür bleibt die Hand-Runde.
