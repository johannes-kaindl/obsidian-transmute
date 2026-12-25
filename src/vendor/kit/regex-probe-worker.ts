// vendored from code-kit@0.148.1, src/ts/web/regex-probe-worker.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** `probeGrowth` (`pure/regex-probe`) with every run in a worker that is terminated after a time limit:
 *  `probeGrowthInWorker(rule, { timeoutMs, maxLineChars?, sampleBudgetMs?, patternBudgetMs?, corpus? })`.
 *
 *  Why: on the thread of the window the probe blocks it for the sum of its runs (seen: 0.5 to 0.8 s when the patterns of a file were loaded), and one
 *  run that does not return never gives it back. The lines, budgets and verdict are those of `probeGrowth` (`growthSteps`); the worker only times one
 *  run per message.
 *
 *  ── The contract ──
 *  - `ProbeResult`, or `"no-worker"` when the worker could not be started (the constructor threw, or an error or the time limit came before it reported
 *    ready). The caller treats the pattern as refused and does not fall back to `probeGrowth`: a pattern that passes the fixed risk rules can hold the
 *    main thread for over 10 s (`(?=.{300})(.*)(.*)(.*)(.*)(.*)=`).
 *  - **Fail closed once it has started:** the time limit, an error of the worker or an answer that is no time give `ok: false`, never `ok: true`.
 *    After the time limit `ms` is `timeoutMs` and `sampleChars` the length of the line that was running.
 *  - `timeoutMs` covers the whole call, the start and the messages included, so it has to lie well above `patternBudgetMs` (default 1000), or a
 *    harmless pattern is refused.
 *  - `signal`: an abort ends the call with `"aborted"` and terminates the worker; that says nothing about the pattern. With a signal that is already aborted no
 *    worker is started.
 *  - One worker per call, terminated before the promise settles. Never rejects.
 *  - A pattern that does not compile gives `ok: true` as in `probeGrowth`, without a worker.
 *
 *  Not measured: the start and the termination in Obsidian (desktop build, iOS / Android web view). */
import { effectiveFlags, type RegexRule } from "./regex-compile";
import { growthSteps, type GrowthOptions, type ProbeResult, type ProbeStep } from "./regex-probe";
import { makeBlobWorker } from "./blob-worker";
import type { RegexWorkerHandle, RegexWorkerTimers } from "./regex-worker";

export interface ProbeWorkerOptions extends Omit<GrowthOptions, "now"> {
  timeoutMs: number;
  /** Ends the call early, for a pattern that is no longer wanted (typed over). */
  signal?: AbortSignal | undefined;
  /** Default: `makeBlobWorker(source, { name: "regex-probe-worker" })`. */
  makeWorker?: (source: string) => RegexWorkerHandle;
  /** Default: the timers of `window`. */
  timers?: RegexWorkerTimers;
}

/** The script of the worker: plain JavaScript, self-contained. `{ ready: true }` once, then `{ ms }` or `{ failed: true }` per message. */
export const PROBE_WORKER_SOURCE = `
self.onmessage = function (event) {
  var job = event.data;
  try {
    var flags = job.all ? job.flags.replace("y", "") : job.flags;
    var re = new RegExp(job.source, flags);
    var byCodePoint = flags.indexOf("u") >= 0 || flags.indexOf("v") >= 0;
    var before = performance.now();
    if (job.all) {
      var hits = 0;
      var m;
      while (hits++ <= 1000 && (m = re.exec(job.input)) !== null) {
        if (m[0].length === 0) re.lastIndex += byCodePoint && job.input.codePointAt(re.lastIndex) > 65535 ? 2 : 1;
      }
    } else {
      re.exec(job.input);
    }
    self.postMessage({ ms: performance.now() - before });
  } catch (e) {
    self.postMessage({ failed: true });
  }
};
self.postMessage({ ready: true });
`;

const windowTimers: RegexWorkerTimers = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
};

const blobWorker = (source: string): RegexWorkerHandle => {
  // A `Worker` types its handlers with `MessageEvent`; only the members of the handle are used.
  const worker: unknown = makeBlobWorker(source, { name: "regex-probe-worker" });
  return worker as RegexWorkerHandle;
};

export function probeGrowthInWorker(rule: RegexRule, opts: ProbeWorkerOptions & { signal?: undefined }): Promise<ProbeResult | "no-worker">;
export function probeGrowthInWorker(rule: RegexRule, opts: ProbeWorkerOptions): Promise<ProbeResult | "no-worker" | "aborted">;
export function probeGrowthInWorker(rule: RegexRule, opts: ProbeWorkerOptions): Promise<ProbeResult | "no-worker" | "aborted"> {
  const { signal } = opts;
  if (signal?.aborted === true) return Promise.resolve("aborted");
  const steps = growthSteps(rule, opts);
  const first = steps.next();
  if (first.done) return Promise.resolve(first.value);
  let worker: RegexWorkerHandle;
  try {
    worker = (opts.makeWorker ?? blobWorker)(PROBE_WORKER_SOURCE);
  } catch {
    return Promise.resolve("no-worker");
  }
  const timers = opts.timers ?? windowTimers;
  const flags = effectiveFlags(rule.flags);
  return new Promise((resolve) => {
    let done = false;
    let ready = false;
    let step: ProbeStep = first.value;
    const onAbort = (): void => finish("aborted");
    const finish = (result: ProbeResult | "no-worker" | "aborted"): void => {
      if (done) return;
      done = true;
      timers.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      resolve(result);
    };
    const refuse = (ms: number): void =>
      finish(ready ? { ok: false, ms, sampleChars: step.input.length - 1, longestLine: (opts.maxLineChars ?? 4000) - 1 } : "no-worker");
    const send = (): void => {
      try {
        worker.postMessage({ source: rule.regex, flags, input: step.input, all: step.all });
      } catch {
        refuse(0);
      }
    };
    const timer = timers.setTimeout(() => refuse(opts.timeoutMs), opts.timeoutMs);
    signal?.addEventListener("abort", onAbort);
    worker.onerror = () => refuse(0);
    worker.onmessage = (event) => {
      if (done) return; // a message that was already on its way
      const data = event.data as { ready?: boolean; ms?: unknown } | null;
      if (!ready) {
        if (data?.ready !== true) return refuse(0);
        ready = true;
        return send();
      }
      const ms = data?.ms;
      if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return refuse(0);
      const next = steps.next(ms);
      if (next.done) return finish(next.value);
      step = next.value;
      send();
    };
    if (signal?.aborted === true) onAbort(); // aborted while the worker was made
  });
}
