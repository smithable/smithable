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
type Step = { op?: string; args?: Record<string, unknown> };
const wordsOf = (text: string) => text.split(/[^\p{L}\p{N}_]+/u);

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
  const dropped: { step: (typeof read.operations)[number]; says: string }[] = [];
  for (const [i, step] of read.operations.entries()) {
    if (unwritten(step)) continue;
    const result = applyOperation(rest, step.op ?? "", step.args ?? {});
    if (result.ok) {
      kept.push(step);
      rest = result.files;
    } else dropped.push({ step, says: said[i] as string });
  }
  const actions = read.operations.filter(unwritten);
  /** The action a step cannot stand without; every one of them when no single one is enough. */
  const needed = ({ op = "", args = {} }: (typeof read.operations)[number]) => {
    const enough = actions.filter((action) => {
      const added = applyOperation(rest, action.op ?? "", action.args ?? {});
      return added.ok && applyOperation(added.files, op, args).ok;
    });
    return enough.length ? enough : actions;
  };
  const beside = new Map(actions.map((action) => [action, [] as string[]]));
  for (const { step, says } of dropped)
    for (const action of needed(step)) beside.get(action)?.push(says);
  const parts = actions.map((action) => {
    const name = String(action.args?.action);
    const intent = typeof action.args?.intent === "string" ? action.args.intent.trim() : "";
    const lost = beside.get(action) ?? [];
    return {
      name,
      at: `action:${name}`,
      wants: intent.replace(/[.\s]+$/, "") || `the action "${name}"`,
      with: lost.length ? ` Left out with it: ${lost.join("; ")}.` : "",
      step: { op: action.op, args: action.args },
    };
  });
  // A part the answer itself leaves to the action, by its name, is not said a second time.
  const own = list(answer.leaves).map((leaf) => {
    const { wants, why } = (leaf ?? {}) as { wants?: unknown; why?: unknown };
    const words = wordsOf(`${wants} ${why}`);
    return { leaf, names: parts.filter(({ name }) => words.includes(name)) };
  });
  const unsaid = parts.filter((part) => !own.some(({ names }) => names.includes(part)));
  // Its work for one action is no work for another it leaves. What is built goes by "at" (buildOf),
  // so that says which one it is for; without it the steps do, and only then the words. Work that
  // says no place and names none may be for the ones left over, if there is enough of it.
  const work = list(answer.work).map((item) => ({
    item,
    ...((item ?? {}) as { does?: unknown; at?: unknown; steps?: unknown }),
  }));
  const placed = work.map(({ does, at, steps }) => {
    const aim = String(at ?? "").trim();
    if (aim) return parts.filter((part) => aim === part.at || aim === part.name);
    const made = list(steps).map((step) => (step as Step | null)?.args?.action);
    const makes = parts.filter(({ name }) => made.includes(name));
    const words = wordsOf(String(does ?? ""));
    return makes.length ? makes : parts.filter(({ name }) => words.includes(name));
  });
  const homeless = parts.filter((part) => !placed.some((names) => names.includes(part)));
  const unnamed = work.filter(
    ({ does, at }, i) =>
      !placed[i]?.length && !String(at ?? "").trim() && String(does ?? "").trim(),
  );
  const enough = unnamed.length >= homeless.filter((part) => !unsaid.includes(part)).length;
  const gone = new Set([...actions, ...dropped.map(({ step }) => step)].map(({ op }) => op));
  return {
    ...answer,
    // Its note speaks of the steps as they were.
    note: undefined,
    ...(kept.length ? { operations: kept } : { kind: "none", operations: [] }),
    // A part it says such a step does is not done; in doubt it is named again.
    settled: list(answer.settled).filter(
      (item) =>
        !list((item as { by?: unknown } | null)?.by).some((op) => gone.has(String(op).trim())),
    ),
    leaves: [
      ...own.map(({ leaf, names }) => {
        const lost = names.map((part) => part.with).join("");
        return lost
          ? {
              ...(leaf as object),
              why: `${(leaf as { why?: unknown }).why ?? ""}${lost}`,
              short: true,
            }
          : leaf;
      }),
      ...unsaid.map((part) => ({
        wants: part.wants,
        why: `It needs code that nobody has written yet: Smithable has no step of its own for it.${part.with}`,
        // Built alone, the action would have nothing that runs it.
        ...(part.with ? { short: true } : {}),
      })),
    ],
    work: [
      ...work.map(({ item }) => item),
      // Where its code goes and the step that adds it are for building the rest.
      ...(enough ? homeless.filter((part) => unsaid.includes(part)) : homeless).map(
        ({ wants, at, step }) => ({
          does: wants,
          place: "action",
          at,
          steps: [step],
        }),
      ),
    ],
  };
}
