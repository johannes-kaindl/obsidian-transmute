---
plugin: transmute
bereich: internal
summary: "Aufbau des Plugins, zum Nachschlagen."
---

# Architektur von obsidian-transmute

Aufbau des Plugins, zum Nachschlagen. Was beim Arbeiten beißt, steht im Kern der `AGENTS.md` und in `.claude/rules/`; das Warum in `decisions.md`.

## Schichten und Verzeichnisse

Seit Welle 42 trägt dieses Repo keinen eigenen Code außer `src/main.ts`: Die App liegt im Kit (`obsidian-kit/src/apps/transmute/`, Tests `tests/apps/transmute/`) und ist hier vendort. Geändert wird im Kit, dann Tag, Pin in `tools/kit-sync.json`, `sh tools/sync-kit.sh`, `npm run styles`, `npm run gate`. Der Kern `core/` der App ist rein (`npm run check:pure` misst die vendorte Kopie).

```
src/
├── main.ts                    extends Plugin, ruft mountTransmute (mehr nicht)
└── vendor/                    nie von Hand ändern
    ├── kit-app/transmute/     die App (SSOT im Kit)
    │   ├── index.ts           mountTransmute(plugin); Naht für Treiber: settings · llm · desk · saveSettings
    │   ├── strings.ts         EN kanonisch, DE
    │   ├── styles.ts          TRANSMUTE_CSS → styles.css (npm run styles)
    │   ├── core/
    │   │   ├── llm/           prompt · response (Regel/Diagnose lesen, JSON aus code-kit llm-json) · client
    │   │   ├── regex/         compile (allowRisky, über code-kit user-regex) · execute (Zeitbudget + maxHits) ·
    │   │   │                  probe (Kanarienvogel) · relax (Lockerungs-Sonden) · evaluate ← der EINE Ausführungspfad
    │   │   ├── vault/         scope (Kandidaten) · run (Lauf) · selection (zwei Ebenen) · apply · sample · state · labels
    │   │   ├── presets/       eingebaute Presets (remove-newlines)
    │   │   ├── anchor.ts      sameMatches (gleiche Ersetzungen in Vorschau und Anwendung)
    │   │   ├── cheatsheet.ts  statische Regex-Referenz
    │   │   ├── types.ts       gemeinsame Typen
    │   │   ├── session.ts     Zustandsmaschine inkl. Handpfad
    │   │   └── settings.ts    Typ + Defaults · MAX_HITS
    │   └── obsidian/          app (Verdrahtung, llm = createLlmConnection) · settings-tab · view · view-render ·
    │                          vault-render · editor-io · vault-io · snapshot-io · confirm-modal · cli
    ├── kit/                   gevendorte pure Kit-Module
    └── kit-obsidian/          gevendorte Kit-Module, die `obsidian` importieren
```

Der Struktur-Vertrag zum Modell (JSON, einmaliger Retry) und die Safety-Bausteine (Backtracking-Guard, Warnschwelle, Snapshot) stehen im Kern der `AGENTS.md` bzw. in `.claude/rules/llm-anbindung.md`.
