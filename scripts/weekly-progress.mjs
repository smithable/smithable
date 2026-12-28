// A line as each property starts and ends, so a run that is cut short says where it was (the
// weekly long run; vitest.config.ts loads this when FC_PROGRESS is set). Written to the file
// descriptor itself: the properties are synchronous, and a reporter's message waits for them.
import { writeSync } from "node:fs";
import { afterEach, beforeEach } from "vitest";

const say = (what, task) =>
  writeSync(
    2,
    `property ${what} ${new Date().toISOString()} ${task.file.name} > ${task.fullTestName}\n`,
  );

beforeEach(({ task }) => say("start", task));
afterEach(({ task }) => say("done", task));
