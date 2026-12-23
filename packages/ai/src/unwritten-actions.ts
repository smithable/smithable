// An action whose code nobody has written (docs/design/honest-plan.md §3): a model proposes it, and
// a timer that runs it, as if that did what was asked; applied, nothing happens until somebody
// writes the code. So the step does no part of a request. It is taken out of the plan as a part that
// needs custom code, by what the action is in the app and never by its words.
import { applyOperation, type ProjectFiles, validateSpec } from "@smithable/core";
import { operationsOf } from "./answer-operations.js";
import type { PlanAnswer } from "./honest-plan.js";

const customActions = (files: ProjectFiles) => {
  const { ir } = validateSpec(
    { path: "smithable.yml", text: files.spec },
    { plugins: files.plugins },
  );
  return new Set(ir?.actions.filter((action) => action.custom).map(({ name }) => name));
};

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * The answer with each new action that has no code named in `leaves`, with the steps that cannot
 * stand without it, and the other steps as its operations. An answer whose steps do not all apply
 * comes back as it is: that is for its repair.
 */
export function withoutUnwritten<
  A extends PlanAnswer & { kind?: string; operations?: unknown; note?: string },
>(files: ProjectFiles, answer: A): A {
  const read = operationsOf(answer);
  if ("problem" in read || !read.operations.some(({ op }) => op === "addAction")) return answer;
  const said: string[] = [];
  let after = files;
  for (const { op = "", args = {} } of read.operations) {
    const result = applyOperation(after, op, args);
    if (!result.ok) return answer;
    said.push(result.description);
    after = result.files;
  }
  const before = customActions(files);
  const added = [...customActions(after)].filter((name) => !before.has(name));
  const unwritten = (step: (typeof read.operations)[number]) =>
    step.op === "addAction" && added.includes(String(step.args?.action));
  if (!read.operations.some(unwritten)) return answer;
  let rest = files;
  const kept: typeof read.operations = [];
  const beside: string[] = [];
  for (const [i, step] of read.operations.entries()) {
    if (unwritten(step)) continue;
    const result = applyOperation(rest, step.op ?? "", step.args ?? {});
    if (result.ok) {
      kept.push(step);
      rest = result.files;
    } else beside.push(said[i] as string);
  }
  // A part the answer itself leaves to the action, by its name, is not said a second time.
  const own = list(answer.leaves).map((leaf) => {
    const { wants, why } = (leaf ?? {}) as { wants?: unknown; why?: unknown };
    return `${wants} ${why}`.split(/[^\p{L}\p{N}_]+/u);
  });
  const parts = read.operations.filter(unwritten).map(({ op, args }) => {
    const name = String(args?.action);
    const intent = typeof args?.intent === "string" ? args.intent.trim() : "";
    return {
      wants: intent.replace(/[.\s]+$/, "") || `the action "${name}"`,
      said: own.some((words) => words.includes(name)),
      // Where its code goes and the step that adds it, for building the rest. Not with a step left
      // out beside it: the action alone would be built, and nothing would run it.
      build: beside.length ? {} : { at: `action:${name}`, steps: [{ op, args }] },
    };
  });
  const work = list(answer.work);
  return {
    ...answer,
    // Its note speaks of the steps as they were.
    note: undefined,
    ...(kept.length ? { operations: kept } : { kind: "none", operations: [] }),
    leaves: [
      ...list(answer.leaves),
      ...parts
        .filter(({ said }) => !said)
        .map(({ wants }) => ({
          wants,
          why: `It needs code that nobody has written yet: Smithable has no step of its own for it.${beside.length ? ` Left out with it: ${beside.join("; ")}.` : ""}`,
        })),
    ],
    work: [
      ...work,
      ...parts
        .filter(({ said }) => !said || !work.length)
        .map(({ wants, build }) => ({ does: wants, place: "action", ...build })),
    ],
  };
}
