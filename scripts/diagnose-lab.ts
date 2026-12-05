/**
 * Diagnose-Lab — der LLM-Pfad von „Warum trifft das nicht?" gegen einen echten Endpunkt,
 * ohne Obsidian und ohne Plugin-Rebuild.
 *
 * Muster: `vim-dojo/scripts/debrief-lab.mjs` (Dach-REGISTRY, „Prompt-Iterations-Lab").
 * AGENTS.md nennt es als den vorgesehenen Weg für Prompt-Arbeit — nicht über
 * Plugin-Rebuilds tunen.
 *
 * Es prüft genau das, was 261 Unit-Tests **nicht** können: ob ein echtes Modell den
 * JSON-Vertrag hält, in der verlangten Sprache antwortet, die Messung der Sonden nicht
 * überschreibt — und ob es die Erlaubnis annimmt, KEINEN Reparaturvorschlag zu machen.
 *
 * Der erste Lauf (2026-07-30) hat einen Befund geliefert, den das Gate nicht sah:
 * qwen3.6-35b erklärte ein nicht treffendes `^` mit dem YAML-Frontmatter am Dateianfang.
 * Plausibel und falsch — `runRule` läuft zeilenweise. Seither nennt der Prompt den
 * Ausführungsmodus.
 *
 *   npm run lab:diagnose
 *   npm run lab:diagnose -- --model google/gemma-4-e2b
 *   npm run lab:diagnose -- --endpoint http://127.0.0.1:11434 --thinking
 *   npm run lab:diagnose -- --note "$VAULT/_transmute-smoke/0.4.0-testtext.md"
 */
import { readFileSync } from "node:fs";
import { toCompleteResult } from "../src/vendor/kit-app/transmute/core/llm/client";
import { normalizeEndpoint } from "../src/vendor/kit/endpoint";
import { authHeaders } from "../src/vendor/kit/endpoint_config";
import { extractModelIds } from "../src/vendor/kit/endpoint_diagnostics";
import { suppressParams } from "../src/vendor/kit/reasoning";
import { createChatClient, type SseTransport } from "../src/vendor/kit-obsidian/chat-client";
import { buildDiagnosePrompt } from "../src/vendor/kit-app/transmute/core/llm/prompt";
import { parseDiagnoseResponse } from "../src/vendor/kit-app/transmute/core/llm/response";
import { probeRelaxations, type ProbeKind } from "../src/vendor/kit-app/transmute/core/regex/relax";
import { defineStrings, setLang, type Lang } from "../src/vendor/kit/i18n";
import type { RuleDraft } from "../src/vendor/kit-app/transmute/core/types";
import { TRANSMUTE_STRINGS } from "../src/vendor/kit-app/transmute/strings";

defineStrings(TRANSMUTE_STRINGS);

/**
 * Der Testtext gehört ins Skript, nicht in eine Vault-Notiz.
 *
 * Eine Notiz ist kein stiller Ort: Beim ersten Lauf hatte ein Linter die vier Leerzeichen
 * der `loose-space`-Zeile auf eins zusammengezogen — der Test prüfte danach nichts mehr.
 * Über `--note` lässt sich trotzdem gegen eine echte Notiz messen.
 */
const BUILT_IN_TEXT = [
  "Eine Zeile ohne Testwort.",
  "Hier steht KATZE in Grossbuchstaben.",
  "In dieser Zeile steht hund nicht am Anfang.",
  "Hier klebt xmausx ohne Wortgrenze zusammen.",
  "Hier stehen rot    blau mit vier Leerzeichen dazwischen.",
].join("\n");

const rule = (regex: string, flags = ""): RuleDraft => ({
  regex,
  flags,
  replacement: "ERSATZ",
  explanation: "",
});

/** Jeder Fall löst genau eine Sonde aus — die Wörter sind verschieden, damit sich die
 *  Fälle nicht gegenseitig treffen. Fall 5 ist der wichtigste: dort darf das Modell
 *  nichts erfinden. */
const CASES: { name: string; rule: RuleDraft; expect: ProbeKind[] }[] = [
  { name: "1 · Gross/klein", rule: rule("katze"), expect: ["ignore-case"] },
  { name: "2 · Anker", rule: rule("^hund"), expect: ["no-anchors"] },
  { name: "3 · Wortgrenze", rule: rule("\\bmaus\\b"), expect: ["no-boundaries"] },
  { name: "4 · Leerzeichen", rule: rule("rot blau"), expect: ["loose-space"] },
  { name: "5 · nichts dergleichen", rule: rule("giraffe"), expect: [] },
];

/** Node-Ersatz fuer den Obsidian-Transport: fetch statt requestUrl, Antwortkoerper als ein Chunk. */
const chatTransport: SseTransport = {
  async postStream(url, body, headers, onChunk, signal) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
    });
    onChunk(await res.text());
    return res.status;
  },
};
const nodeClock = {
  now: () => Date.now(),
  setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms) as unknown as number,
  clearTimeout: (id: number) => globalThis.clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
};

/** Modell-Liste per fetch (das Plugin laedt sie ueber die Verbindung, die es ohne Obsidian nicht gibt). */
async function listModels(endpoint: string, apiKey: string | undefined): Promise<string[]> {
  const res = await fetch(`${normalizeEndpoint(endpoint)}/v1/models`, { headers: authHeaders(apiKey), signal: AbortSignal.timeout(180000) });
  if (!res.ok) return [];
  try {
    return extractModelIds(JSON.parse(await res.text()));
  } catch {
    return [];
  }
}

function flag(name: string): string | null {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? null : (process.argv[at + 1] ?? null);
}

async function main(): Promise<void> {
  const endpoint = flag("endpoint") ?? "http://127.0.0.1:1234";
  const apiKey = flag("api-key") ?? undefined;
  const lang = (flag("lang") ?? "de") as Lang;
  const thinking = process.argv.includes("--thinking");
  const note = flag("note");
  const text = note === null ? BUILT_IN_TEXT : readFileSync(note, "utf8");

  // Die Zielsprache steht im Prompt, statt erraten zu werden — hier wird geprüft, ob das
  // beim echten Modell auch ankommt.
  setLang(lang);

  const chatClient = createChatClient({ transport: chatTransport, clock: nodeClock, nonStreamTimeoutMs: 180000 });
  const client = {
    complete: async (messages: ReturnType<typeof buildDiagnosePrompt>, model: string) =>
      toCompleteResult(
        await chatClient.complete({
          endpoint: { url: endpoint, ...(apiKey ? { apiKey } : {}) },
          model,
          messages,
          params: { temperature: 0, ...suppressParams(!thinking) },
          stream: false,
        }),
        false,
      ),
  };

  const models = flag("model") !== null ? [flag("model") as string] : await listModels(endpoint, apiKey);
  const chat = models.filter((id) => !id.includes("embed"));
  if (chat.length === 0) {
    console.log(`Kein Modell erreichbar unter ${endpoint} — läuft der Server?`);
    process.exitCode = 1;
    return;
  }

  console.log(`Endpunkt: ${endpoint} · Sprache: ${lang}${thinking ? " · Denken AN" : ""}`);
  console.log(`Text: ${note ?? "eingebaut"}\n`);
  text.split("\n").forEach((line, i) => console.log(`  ${String(i + 1).padStart(2)} | ${line}`));

  for (const model of chat) {
    console.log(`\n${"=".repeat(78)}\nMODELL: ${model}\n${"=".repeat(78)}`);

    for (const testCase of CASES) {
      const findings = probeRelaxations(testCase.rule, text, {
        budgetMs: 1000,
        maxHits: 500,
        now: () => Date.now(),
      });
      const kinds = findings.map((f) => f.kind);
      const ok = kinds.length === testCase.expect.length && testCase.expect.every((k) => kinds.includes(k));
      const seen = findings.map((f) => `${f.kind}@${f.line === null ? "viele" : f.line + 1}`).join(", ");

      console.log(`\n── ${testCase.name}  /${testCase.rule.regex}/`);
      console.log(`   Sonden: ${ok ? "OK" : "ABWEICHUNG"}  erwartet [${testCase.expect.join(", ")}]  bekommen [${seen}]`);

      const started = Date.now();
      const res = await client.complete(buildDiagnosePrompt(testCase.rule, findings, text, ""), model);
      const secs = ((Date.now() - started) / 1000).toFixed(1);

      if (!res.ok) {
        console.log(`   FEHLER nach ${secs}s · thoughtOnly=${res.thoughtOnly ?? false}`);
        console.log(`   ${res.error.slice(0, 200).replace(/\n/g, " ")}`);
        continue;
      }

      const parsed = parseDiagnoseResponse(res.content);
      const asJson = res.content.includes("diagnosis");
      console.log(`   Antwort nach ${secs}s · ${asJson ? "JSON" : "PROSA (Fallback)"}`);
      console.log(`   ${parsed.text.replace(/\n/g, " ").slice(0, 300)}`);
      console.log(
        `   fix: ${parsed.fix === null ? "null" : `/${parsed.fix.regex}/${parsed.fix.flags} → ${parsed.fix.replacement}`}`,
      );
    }
  }
}

void main();
