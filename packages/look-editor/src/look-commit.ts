import type { LookReady } from "@smithable/core";

/** Where one preview frame is on its way to showing a saved look. */
type Milestone = "iframe-loaded" | "awake-seen" | "hello-sent" | "ready-rejected";
const readyPhases = [
  "hydration",
  "generation",
  "generation-timeout",
  "stale-css",
  "verify",
] as const;
const readyStatuses = ["ready", "sign-in", "denied", "unavailable", "error"] as const;
type Phase =
  | (typeof readyPhases)[number]
  | (typeof readyStatuses)[number]
  | "bound"
  | "confirming"
  | "waiting-for-generation";
type CommitStep = {
  milestones: Set<Milestone>;
  phase?: Phase;
  /** Loaded once more after it rendered CSS of an earlier generation. */
  retried?: boolean;
  /** Put in the place of a frame that never began to load. */
  replacement?: boolean;
};

export const NOT_CONFIRMED =
  "Saved, but the matching preview did not become ready. The draft is kept; reconnect before continuing.";

/**
 * An Apply waiting for every live frame to show the saved generation (T3026). Frames are
 * followed as they are: one replaced while the save waits is dropped, its replacement taken
 * in, so the commit waits on what is on screen. Its failure line names each frame's last step.
 */
export class LookCommit<F> {
  readonly steps = new Map<F, CommitStep>();
  readonly confirmed = new Set<F>();
  constructor(
    readonly generation: string,
    readonly started: number,
  ) {}
  /** True when the frame is new to this commit and has to be loaded at the saved generation. */
  track(frame: F): boolean {
    if (this.steps.has(frame) || this.confirmed.has(frame)) return false;
    this.steps.set(frame, { milestones: new Set() });
    return true;
  }
  milestone(frame: F, event: Milestone) {
    this.steps.get(frame)?.milestones.add(event);
  }
  ready(frame: F, reply: LookReady) {
    this.step(
      frame,
      readyPhases.find((phase) => phase === reply.detail?.phase) ??
        readyStatuses.find((status) => status === reply.status) ??
        "error",
    );
  }
  step(frame: F, phase: Phase) {
    const step = this.steps.get(frame);
    if (step) step.phase = phase;
  }
  /** A frame whose CSS was older than its endpoint's generation is loaded once more, not twice. */
  retry(frame: F): boolean {
    const step = this.steps.get(frame);
    if (!step || step.retried || step.phase !== "stale-css") return false;
    step.retried = true;
    step.phase = undefined;
    step.milestones.clear();
    return true;
  }
  /** Nothing has been heard of this frame since it was loaded, and it is not a replacement itself. */
  silent(frame: F): boolean {
    const step = this.steps.get(frame);
    return !!step && !step.phase && !step.milestones.size && !step.replacement;
  }
  replaces(frame: F) {
    const step = this.steps.get(frame);
    if (step) step.replacement = true;
  }
  /**
   * Follows the frames on screen: one gone is not waited for, one new is (the caller loads it).
   * True when every frame on screen showed the saved generation; never with none confirmed.
   */
  follow(onScreen: F[]): { settled: boolean; fresh: F[] } {
    for (const frame of [...this.steps.keys(), ...this.confirmed])
      if (!onScreen.includes(frame)) this.steps.delete(frame) || this.confirmed.delete(frame);
    const fresh = onScreen.filter((frame) => this.track(frame));
    return { settled: this.steps.size === 0 && this.confirmed.size > 0, fresh };
  }
  revoke(frame: F) {
    if (this.confirmed.delete(frame)) this.track(frame);
  }
  done(frame: F): boolean {
    if (!this.steps.delete(frame)) return false;
    this.confirmed.add(frame);
    return this.steps.size === 0;
  }
  /** One bounded line made from fixed codes and elapsed time. */
  failure(now: number): string {
    const frames = [...this.steps.values()].map(({ phase, milestones }) => {
      if (phase) return phase;
      const waiting = milestones.has("iframe-loaded") ? "waiting-for-ready" : "waiting-for-load";
      return [waiting, ...milestones].join(", ");
    });
    const line = `${NOT_CONFIRMED} After ${((now - this.started) / 1000).toFixed(1)} s: ${frames.join("; ") || "no frame"}.`;
    return line.length > 600 ? `${line.slice(0, 599)}…` : line;
  }
}
