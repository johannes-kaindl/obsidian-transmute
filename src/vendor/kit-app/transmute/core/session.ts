// vendored from obsidian-kit@0.166.0, src/apps/transmute/core/session.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die Nachschaerf-Sitzung als Zustandsmaschine: die duenne Huelle ueber den reinen Schritten (`./steps`) fuer die Befehle am Obsidian-CLI (`obsidian/cli`). Bewusst obsidian-frei.
import { activeRound, selectRound, type Rounds } from "../../../kit/rounds";
import {
  acceptRiskRounds, applyFixRounds, canDiagnose, diagnoseVersion, editRounds, generateRule, manualRounds, refineRule, revalidateVersion,
  selectAllRound, setDiagnosis, settleDiagnosis, toggleRound, versionAt,
  type Revalidation, type RuleOutcome, type StepDeps, type StepOptions,
} from "./steps";
import type { RuleDraft, Version } from "./types";

export { versionAt, type CompleteFeature, type Revalidation } from "./steps";
export type SessionDeps = StepDeps;
export type SessionOptions = StepOptions;

export type SessionState =
  | { phase: "idle" }
  | { phase: "generating" }
  | { phase: "preview"; versions: readonly Version[]; active: number }
  | { phase: "error"; messageKey: string; args: string[]; raw: string | null };

/**
 * Warum sich der Zustand geaendert hat. Die View waehlt danach zwischen Voll- und Teil-Draw: ein
 * Voll-Draw leert den Container und zieht damit das Eingabefeld unter dem Cursor weg.
 */
export type ChangeReason = "edit" | "full";

export class TransmuteSession {
  private current: SessionState = { phase: "idle" };
  private readonly listeners: ((state: SessionState, reason: ChangeReason) => void)[] = [];
  private versions: readonly Version[] = [];
  /** Der Text, auf dem die Treffer der Vorschau stehen. */
  private text = "";

  constructor(
    private readonly deps: SessionDeps,
    private readonly options: () => SessionOptions,
  ) {}

  get state(): SessionState {
    return this.current;
  }

  onChange(cb: (state: SessionState, reason: ChangeReason) => void): void {
    this.listeners.push(cb);
  }

  reset(): void {
    this.versions = [];
    this.set({ phase: "idle" });
  }

  /** Die Runden der Vorschau, oder null ausserhalb. */
  private get rounds(): Rounds<Version> | null {
    return this.current.phase === "preview" ? { rounds: this.current.versions, active: this.current.active } : null;
  }

  /** Der Stand, der gerade gezeigt wird — oder null ausserhalb der Vorschau. */
  get activeVersion(): Version | null {
    const rounds = this.rounds;
    return rounds === null ? null : activeRound(rounds);
  }

  /** Einen Schritt auf die Runden der Vorschau anwenden; dasselbe Objekt zurueck heisst: nichts geschah. */
  private step(next: (rounds: Rounds<Version>) => Rounds<Version>, reason?: ChangeReason): void {
    const before = this.rounds;
    if (before === null) return;
    const after = next(before);
    if (after === before) return;
    this.show(after, reason);
  }

  private show(rounds: Rounds<Version>, reason?: ChangeReason): void {
    this.versions = rounds.rounds;
    this.set({ phase: "preview", versions: rounds.rounds, active: rounds.active }, reason);
  }

  selectVersion(index: number): void {
    this.step((r) => selectRound(r, index));
  }

  startManual(): void {
    this.show(manualRounds(this.deps));
  }

  editRule(patch: Partial<RuleDraft>, text: string): void {
    this.text = text;
    this.step((r) => editRounds(r, patch, text, this.deps, this.options()), "edit");
  }

  acceptRisk(text: string): void {
    this.text = text;
    this.step((r) => acceptRiskRounds(r, text, this.deps, this.options()), "edit");
  }

  toggle(index: number): void {
    this.step((r) => toggleRound(r, index));
  }

  setAll(value: boolean): void {
    this.step((r) => selectAllRound(r, value));
  }

  revalidate(text: string): Revalidation {
    const version = this.activeVersion;
    return version === null ? { kind: "changed" } : revalidateVersion(version, this.text, text, this.deps, this.options());
  }

  async generate(instruction: string, text: string, target = ""): Promise<void> {
    this.versions = [];
    this.text = text;
    this.set({ phase: "generating" });
    this.land(await generateRule(instruction, { text, target }, this.deps, this.options()));
  }

  async refine(refinement: string, text: string, target = ""): Promise<void> {
    const rounds = this.rounds ?? { rounds: this.versions, active: -1 };
    this.text = text;
    this.set({ phase: "generating" });
    this.land(await refineRule(rounds, refinement, { text, target }, this.deps, this.options()));
  }

  private land(out: RuleOutcome): void {
    if (!out.ok) {
      this.set({ phase: "error", messageKey: out.messageKey, args: out.args, raw: out.raw });
      return;
    }
    this.show(out.rounds);
  }

  /** Kein `phase: "generating"`: der Ladezustand ersetzte das ganze Panel und naehme den Stand mit, um den es geht. */
  async diagnose(text: string): Promise<void> {
    const state = this.current;
    if (state.phase !== "preview") return;
    const index = state.active;
    const version = versionAt(state.versions, index);
    if (!canDiagnose(version)) return;
    this.step((r) => setDiagnosis(r, index, { kind: "running" }), "edit");
    const diagnosis = await diagnoseVersion(version, { text }, this.deps, this.options());
    this.step((r) => settleDiagnosis(r, index, version.rule.regex, diagnosis), "edit");
  }

  applyFix(text: string): void {
    this.text = text;
    this.step((r) => applyFixRounds(r, text, this.deps, this.options()));
  }

  private set(state: SessionState, reason: ChangeReason = "full"): void {
    this.current = state;
    for (const cb of this.listeners) cb(state, reason);
  }
}
