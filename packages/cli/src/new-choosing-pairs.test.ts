import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { offeredChoosing, settledChoosing } from "@smithable/ai";
import {
  actionAccess,
  applyOperations,
  article,
  humanize,
  lowerLabel,
  type ModelIR,
  modelAccess,
  type ProjectFiles,
  readAccess,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { brief } from "@smithable/index";
import { expect, test } from "vitest";
import { settledRoles } from "./new-roles.js";

const examples = fileURLToPath(new URL("../../../examples/", import.meta.url));
const parsed = (files: ProjectFiles) => {
  const { ir } = validateSpec({ path: "smithable.yml", text: files.spec });
  const { auth } = validateAuth({ path: "smithable.auth.yml", text: files.auth ?? "" }, ir);
  if (!ir || !auth) throw Error("not valid");
  const text = files.content ?? "";
  const { content } = validateContent({ path: "smithable.content.yml", text }, ir);
  const word = (m: ModelIR) => lowerLabel(content?.models[m.name]?.label ?? humanize(m.name));
  return { ir, auth, content, word };
};

/** What a role can do to everyone's records: each a right that works, on a kind it sees all of. */
function powers(files: ProjectFiles, role: string) {
  const { ir, auth, word } = parsed(files);
  const has = ({ roles }: { roles: string[] }) => roles.includes(role);
  return ir.models
    .filter((k) => has(readAccess(k, ir.models, auth)))
    .flatMap((k) => {
      const may = modelAccess(k, auth);
      const kind = word(k);
      return [
        { does: "see", kind },
        ...(has(may.write) ? [{ does: "change", kind }] : []),
        ...(has(may.delete) ? [{ does: "delete", kind }] : []),
        ...ir.actions
          .filter((a) => !a.custom && a.on === k.name && has(actionAccess(a, auth, ir.models)))
          .map((a) => {
            const ends = !a.custom && !a.add?.length && a.set.length === 1 ? a.set[0] : undefined;
            const to = ends && "value" in ends ? lowerLabel(humanize(String(ends.value))) : "";
            return { does: "run", kind, name: a.name, to };
          }),
        ...ir.models
          .filter(
            (m) =>
              has(modelAccess(m, auth).create) &&
              m.fields.some(
                ({ type, byApp }) =>
                  !byApp && type.kind === "relation" && !type.many && type.model === k.name,
              ),
          )
          .map((m) => ({ does: "add", kind, name: word(m) })),
      ];
    });
}
type Power = ReturnType<typeof powers>[number] & { name?: string; to?: string };

/** Whether a sentence the owner was shown, or said yes to, names a power. */
function isNamed({ does, kind, name = "", to }: Power, told: string[], saw: boolean): boolean {
  const some = (...words: string[]) => told.some((t) => words.every((w) => t.includes(w)));
  if (does === "see")
    return some(`every ${kind} `) || some(`every ${kind},`) || some(`every ${kind}?`);
  if (does === "run")
    return (
      !!to &&
      (some(`see every ${kind}`, `mark it as ${to}?`) || some(`see every ${kind}`, ` to ${to}?`))
    );
  if (does === "add") {
    const one = article(name);
    return (
      some(`add ${one} to any ${kind}`) ||
      some(`To add ${one},`, `every ${kind} whole`) ||
      // Already seen: the yes to adding it is enough.
      (saw && some(`To add ${one},`)) ||
      told.some((t) =>
        t.split(". ").some((s) => s.includes(`every ${kind}, to choose`) && s.includes(one)),
      )
    );
  }
  return false;
}

/** Every order of every choice among a few questions; of many, a few telling ones. */
function orders(count: number): number[][] {
  const all = [...Array(count).keys()];
  if (count > 3)
    return [all, [...all].reverse(), all.filter((i) => i % 2), all.filter((i) => !(i % 2))];
  const from = (left: number[]): number[][] => [
    [],
    ...left.flatMap((i) => from(left.filter((j) => j !== i)).map((rest) => [i, ...rest])),
  ];
  return from(all);
}

const names = readdirSync(examples, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name);
let questions = 0;
let prepared = 0;
const RIGHTS = ["", "actions", "write and delete"];

// The promise of the questions, whatever they are made of (T7335): over every role and kind of the
// example apps, with somebody responsible for each record of the kind.
test.each(names)(
  "%s: whatever is answered, in any order, no role gets what no sentence named",
  (name) => {
    const text = (file: string) => {
      try {
        return readFileSync(join(examples, name, file), "utf8");
      } catch {
        return undefined;
      }
    };
    const words = text("smithable.content.yml");
    const source = {
      spec: text("smithable.yml") ?? "",
      auth: text("smithable.auth.yml")?.replace(/^defaultAccess: .*$/m, "defaultAccess: private"),
      // Without its words where they send mail: a closed app may not mail what its roles cannot read.
      content: words && /^outgoing:/m.test(words) ? undefined : words,
      ux: text("smithable.ux.yml"),
    } as ProjectFiles;
    if (!source.auth || !/^roles:/m.test(source.auth)) return;
    const { ir, auth } = parsed(source);
    // Each kind added alone; and, once for each sort of right, by a role that adds everything and
    // holds that right on what it cannot see.
    for (const { name: role } of auth.roles.filter((r) => r.name !== "admin"))
      for (const [i, kind] of ir.models.entries())
        for (const [adds, rights] of [
          [[kind.name], ""],
          ...(i < RIGHTS.length ? [[["all"], RIGHTS[i]] as const] : []),
        ] as const) {
          const label = `${role} / ${kind.name} / adds ${adds} / ${rights}`;
          const grant = (what: string, list: readonly string[]) => ({
            op: "grant",
            args: { role, what, names: [...list] },
          });
          // What a kind refuses (a message's model links to nobody) is left out of its own pair.
          let base = source;
          for (const step of [
            ...(/users: manage/.test(source.spec)
              ? [{ op: "setSignUp", args: { who: "invited" } }]
              : []),
            { op: "addField", args: { model: kind.name, field: "minder", type: "User" } },
            { op: "addField", args: { model: kind.name, field: "stage", type: "begun | over" } },
            {
              op: "addAction",
              args: {
                action: "wrapUp",
                on: kind.name,
                // Every second one does more than bring it to its end: no yes may give that.
                set: { stage: "over", ...(i % 2 ? { minder: "" } : {}) },
              },
            },
          ]) {
            const done = applyOperations(base, [step]);
            if (!done.ok) continue;
            base = done.files;
            if (step.op === "addAction") prepared += 1;
          }
          const drafted = applyOperations(base, [
            { op: "grant", args: { role, what: "none" } },
            grant("pages", ["all"]),
            grant("create", adds),
            ...(rights === "actions" ? [grant("actions", ["all"])] : []),
            ...(rights === "write and delete"
              ? [grant("write", [kind.name]), grant("delete", ["all"])]
              : []),
          ]);
          if (!drafted.ok) throw Error(`${label}: ${drafted.message}`);
          const { spec, auth: rules = "", content, ux } = drafted.files;
          const settled = settledRoles(
            {
              "smithable.yml": spec,
              "smithable.auth.yml": rules,
              ...(content ? { "smithable.content.yml": content } : {}),
              ...(ux ? { "smithable.ux.yml": ux } : {}),
            },
            [],
          );
          const closed = { ...drafted.files, auth: settled.files["smithable.auth.yml"] };
          const before = powers(closed, role).map((p) => JSON.stringify(p));
          const first = settledChoosing(closed, false);
          expect(first.refused, label).toBeUndefined();
          const made = parsed(first.files);
          const shown = brief(made.ir, made.auth, made.content)[0]?.text ?? "";
          const offers = first.assumptions.flatMap((a) =>
            a.options[0] ? [`${a.question} ${a.options[0]}`] : [],
          );
          questions += offers.length;
          // Orders share their steps: each state is worked out once.
          const answers = new Map<string, ProjectFiles>();
          const can = new Map<string, Power[]>();
          for (const order of orders(offers.length)) {
            let now = first.files;
            const told = [shown];
            for (const at of order) {
              const request = offers[at] as string;
              const step = `${request}\n${now.auth}`;
              let next = answers.get(step);
              if (!next) {
                const steps = offeredChoosing(now, request);
                const answer = steps && applyOperations(now, steps);
                if (!answer?.ok) throw Error(`${label}: no answer to "${request}"`);
                next = answer.files;
                answers.set(step, next);
              }
              now = next;
              told.push(request);
            }
            const state = now.auth ?? "";
            const has = can.get(state) ?? (powers(now, role) as Power[]);
            can.set(state, has);
            const unsaid = has.filter(
              (p) =>
                !before.includes(JSON.stringify(p)) &&
                !isNamed(p, told, before.includes(JSON.stringify({ does: "see", kind: p.kind }))),
            );
            expect(
              unsaid,
              `${label} / yes to ${order.join(", ") || "none"}: ${told.join(" | ")}`,
            ).toEqual([]);
          }
        }
  },
  240_000,
);

test("and something was asked on the way", () => {
  expect(questions).toBeGreaterThan(100);
  expect(prepared).toBeGreaterThan(100);
});
