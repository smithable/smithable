import type { LookReadyDetail } from "@smithable/core";

/** Where one preview frame is on its way to showing a saved look. */
export type CommitStep = {
  label: string;
  path: string;
  phase: string;
  detail?: LookReadyDetail;
  /** Loaded once more after it rendered CSS of an earlier generation. */
  retried?: boolean;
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
  track(frame: F, label: string, path: string): boolean {
    if (this.steps.has(frame) || this.confirmed.has(frame)) return false;
    this.steps.set(frame, { label, path, phase: "reloading" });
    return true;
  }
  step(frame: F, phase: string, detail?: LookReadyDetail) {
    const step = this.steps.get(frame);
    if (!step) return;
    step.phase = phase;
    if (detail) step.detail = detail;
  }
  /** A frame whose CSS was older than its endpoint's generation is loaded once more, not twice. */
  retry(frame: F): boolean {
    const step = this.steps.get(frame);
    if (!step || step.retried || step.detail?.phase !== "stale-css") return false;
    step.retried = true;
    step.phase = "reloading";
    return true;
  }
  /**
   * Follows the frames on screen: one gone is not waited for, one new is (the caller loads it).
   * True when every frame on screen showed the saved generation; never with none confirmed.
   */
  follow(onScreen: F[], label: (frame: F) => [string, string]): { settled: boolean; fresh: F[] } {
    for (const frame of [...this.steps.keys(), ...this.confirmed])
      if (!onScreen.includes(frame)) this.steps.delete(frame) || this.confirmed.delete(frame);
    const fresh = onScreen.filter((frame) => this.track(frame, ...label(frame)));
    return { settled: this.steps.size === 0 && this.confirmed.size > 0, fresh };
  }
  revoke(frame: F, label: string, path: string) {
    if (this.confirmed.delete(frame)) this.steps.set(frame, { label, path, phase: "navigated" });
  }
  done(frame: F): boolean {
    if (!this.steps.delete(frame)) return false;
    this.confirmed.add(frame);
    return this.steps.size === 0;
  }
  /** One bounded line: no tickets, no keys, generations shortened. */
  failure(now: number): string {
    const short = (g: string | undefined) => (g ? (g.split(":").pop() ?? g).slice(0, 8) : "none");
    const frames = [...this.steps.values()].map((s) => {
      const d = s.detail;
      const seen = d
        ? `, ${d.hydrated ? "hydrated" : "not hydrated"}, CSS ${short(d.css)}, endpoint ${short(d.endpoint)}`
        : "";
      return `${s.label} ${s.path}: ${s.phase}${seen}`;
    });
    const line = `${NOT_CONFIRMED} After ${((now - this.started) / 1000).toFixed(1)} s, expected ${short(this.generation)}: ${frames.join("; ") || "no frame"}.`;
    return line.length > 600 ? `${line.slice(0, 599)}…` : line;
  }
}
