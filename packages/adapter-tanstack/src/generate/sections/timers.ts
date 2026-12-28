import { hasOutbox } from "../../outgoing.js";
import type { SectionGenerator } from "../../shared.js";
import { timerStepsTestModule } from "../../timer-step-tests.js";
import { customTimers, timerStepsModule } from "../../timer-steps.js";
import { timersModule, timersTestModule } from "../../timers.js";
import { generated } from "../file.js";

export const timers: SectionGenerator = {
  // What the app does on a clock (docs/design/timed-actions.md): the minute's tick.
  kit: [
    { files: ["src/kit/clock.ts"], used: ({ ir }) => ir.timers.length > 0 },
    { files: ["src/kit/timer-work.server.ts"], used: ({ ir }) => customTimers(ir).length > 0 },
  ],
  files: ({ ir, t }) =>
    ir.timers.length
      ? [
          generated("src/generated/timers.server.ts", timersModule(ir, t)),
          generated("src/generated/timers.test.ts", timersTestModule(ir)),
          ...customTimers(ir)
            .slice(0, 1)
            .flatMap((timer) => [
              generated("src/generated/timer-steps.server.ts", timerStepsModule()),
              generated(
                "src/generated/timer-steps.test.ts",
                timerStepsTestModule(ir, timer, hasOutbox(ir)),
              ),
            ]),
        ]
      : [],
};
