// The kept rules' operations (docs/design/keep-checking.md §6): the owner's own words and answers,
// so none of them is offered to a model or an MCP client (`x-not-for-models` on the rule's name).

import { validateAuth } from "../auth.js";
import type { SpecIR } from "../ir.js";
import {
  DAY,
  FINGERPRINT,
  KEPT_ABOUT,
  KEPT_ANSWERS,
  KEPT_PATH,
  type KeptAnswer,
  type KeptApp,
  type KeptMoment,
  type KeptRule,
  keptDeadline,
  keptFingerprint,
  keptMissing,
  missingWords,
  noDeadline,
  notConfirmable,
  readMoment,
  SAYS_MAX,
  sameMoment,
  validateKept,
  writtenExample,
} from "../kept-rules.js";
import { humanize } from "../naming.js";
import { type AnyOperation, type Editors, type Operation, OperationError } from "../operation.js";
import { called, plainMissing } from "../plain.js";
import { didYouMean } from "../suggest.js";
import { FIELD_NAME_PATTERN } from "./names.js";

const nameSchema = {
  type: "string",
  pattern: FIELD_NAME_PATTERN.source,
  description: "The rule's name in smithable.kept.yml, e.g. lateCancel.",
  "x-not-for-models": true,
};

const editorOf = (editors: Editors) => {
  if (!editors.kept) throw new OperationError("This project cannot keep rules.");
  return editors.kept;
};

function rulesIn(editors: Editors): KeptRule[] {
  const { rules, diagnostics } = validateKept({ path: KEPT_PATH, text: editorOf(editors).text });
  const wrong = diagnostics.find((d) => d.severity === "error");
  if (wrong) throw new OperationError(`${KEPT_PATH} has errors; fix them first: ${wrong.message}`);
  return rules;
}

function ruleNamed(editors: Editors, name: string): KeptRule {
  const rules = rulesIn(editors);
  const found = rules.find((r) => r.name === name);
  if (found) return found;
  const names = rules.map((r) => r.name);
  throw new OperationError(
    `There is no kept rule "${name}". ${didYouMean(name, names) ?? (names.length ? `The kept rules: ${names.join(", ")}.` : "There are none.")}`,
    { plain: `There is no kept rule called ${called(name)}. It may have been dropped already.` },
  );
}

/** The app as the operation finds it (one before it may have changed the roles). */
const appOf = (editors: Editors, ir: SpecIR): KeptApp => ({
  ir,
  auth: editors.auth
    ? validateAuth({ path: "smithable.auth.yml", text: editors.auth.text }, ir).auth
    : undefined,
});

const keepRule: Operation<{
  name: string;
  about: string;
  as: string;
  says: string;
  examples: { at: string; then: KeptAnswer }[];
  fresh?: boolean;
}> = {
  name: "keepRule",
  sets: [`${KEPT_PATH}:rules.*`, `${KEPT_PATH}:rules.*.**`],
  summary:
    "Keep a rule to check after every change: the owner's sentence and their answer for each moment. A rule there already takes the new words and answers, and its other examples stay. It waits for confirmRule.",
  schema: {
    type: "object",
    required: ["name", "about", "as", "says", "examples"],
    additionalProperties: false,
    properties: {
      name: nameSchema,
      about: {
        type: "string",
        pattern: KEPT_ABOUT.source,
        description: "The rule in smithable.yml, e.g. Booking.capacity.cancelUntil.",
      },
      as: { type: "string", minLength: 1, description: "The role of the person it is about." },
      says: {
        type: "string",
        minLength: 1,
        maxLength: SAYS_MAX,
        description: "The rule in the owner's words, one sentence.",
      },
      examples: {
        type: "array",
        minItems: 1,
        description: "Moments and the owner's answers.",
        items: {
          type: "object",
          required: ["at", "then"],
          additionalProperties: false,
          properties: {
            at: {
              type: "string",
              description:
                "The moment, from the record's own date, e.g. 10 minutes before session.startsAt.",
            },
            // biome-ignore lint/suspicious/noThenProperty: the file's own word, a schema and never called.
            then: { type: "string", enum: [...KEPT_ANSWERS], description: "The owner's answer." },
          },
        },
      },
      fresh: {
        type: "boolean",
        description: "true: only as a new rule; one that has the name stays as it is.",
      },
    },
  },
  positional: ["name", "about", "as", "says", "examples"],
  describe: ({ name, says }) => `Keep checking “${humanize(name)}”: ${says}`,
  destructive: () => false,
  apply(editors, { name, about, as, says, examples, fresh }, ir) {
    const editor = editorOf(editors);
    const old = rulesIn(editors).find((r) => r.name === name);
    if (old && fresh)
      throw new OperationError(
        `There is a kept rule "${name}" already. Read it, then change it or drop it.`,
        {
          plain: `There is already a kept rule called ${called(name)}. Change that one or drop it first.`,
        },
      );
    const app = appOf(editors, ir);
    const moments = examples.map(({ at }) => {
      const moment = readMoment(at);
      if (!moment)
        throw new OperationError(
          `"${at}" is not a moment: write a date-time of the referenced record ("session.startsAt"), or minutes, hours or days before or after it.`,
        );
      return moment;
    });
    const twice = moments.findIndex((m, i) => moments.slice(0, i).some((n) => sameMoment(m, n)));
    if (twice >= 0)
      throw new OperationError(`"${examples[twice]?.at}" is the same moment as another example.`);
    // The answers given before stay (§6): one at the same moment is turned in its place. Only
    // those that can no longer be tried go: about another rule, or a date the app no longer has.
    const given = examples.map(({ at, then: answer }, i) => ({
      example: { at, answer },
      moment: moments[i] as KeptMoment,
    }));
    const stale = new Set(
      (old ? keptMissing({ ...old, as, about }, app) : []).flatMap((m) =>
        m.kind === "date" ? [m.name] : [],
      ),
    );
    const kept = (old?.about === about ? old.examples : []).flatMap((example) => {
      const moment = readMoment(example.at) as KeptMoment;
      const turned = given.find((g) => sameMoment(g.moment, moment));
      if (turned) return [{ at: example.at, answer: turned.example.answer }];
      return stale.has(`${moment.ref}.${moment.field}`) ? [] : [example];
    });
    const added = given.filter(
      ({ moment }) => !kept.some((k) => sameMoment(readMoment(k.at) as KeptMoment, moment)),
    );
    const rule: KeptRule = {
      name,
      says: says.trim(),
      about,
      as,
      examples: [...kept, ...added.map(({ example }) => example)],
    };
    const missing = keptMissing(rule, app);
    if (missing.length)
      throw new OperationError(missingWords(missing).replaceAll("is gone.", "is not there."), {
        plain: missing
          .map(({ kind, name }) =>
            kind === "date"
              ? `There is no date called ${called(name)}. Choose one that is there.`
              : plainMissing(kind, name),
          )
          .join("\n"),
      });
    if (!keptDeadline(rule, app)) throw new OperationError(noDeadline(rule, app));
    if (old && keptFingerprint(old) === keptFingerprint(rule)) return [];
    const path = ["rules", name];
    if (old) {
      for (const key of ["says", "about", "as"] as const)
        if (old[key] !== rule[key]) editor.set([...path, key], rule[key]);
      if (old.confirmed) editor.remove([...path, "confirmed"]);
    } else editor.put(path, { says: rule.says, about, as, examples: [] });
    // One line each: those that stay are left as they are written, comments included. The new
    // ones come before the stale ones go, since a list never stands empty.
    const list = [...path, "examples"];
    old?.examples.forEach((example, at) => {
      const turned = kept.find((k) => k.at === example.at);
      if (turned && turned.answer !== example.answer)
        editor.set([...list, String(at), "then"], turned.answer);
    });
    for (const { example } of added) editor.appendItem(list, writtenExample(example));
    for (let at = (old?.examples.length ?? 0) - 1; at >= 0; at--)
      if (!kept.some((k) => k.at === old?.examples[at]?.at)) editor.removeItem(list, at);
    return old?.confirmed ? [{ note: "it must be confirmed again" }] : [];
  },
};

const confirmRule: Operation<{ name: string; of: string; on: string }> = {
  name: "confirmRule",
  summary:
    "Record the owner's yes to a kept rule as it was shown to them: its fingerprint and the day (UTC). A rule changed since is refused, and any later change asks again.",
  schema: {
    type: "object",
    required: ["name", "of", "on"],
    additionalProperties: false,
    properties: {
      name: nameSchema,
      of: {
        type: "string",
        pattern: FINGERPRINT.source,
        description: "The fingerprint of the rule the owner was shown, as the host computes it.",
      },
      on: { type: "string", pattern: DAY.source, description: "The day, UTC." },
    },
  },
  positional: ["name", "of", "on"],
  describe: ({ name }) => `Confirmed the kept rule “${humanize(name)}”`,
  destructive: () => false,
  apply(editors, { name, of, on }, ir) {
    const rule = ruleNamed(editors, name);
    const why = notConfirmable(rule, appOf(editors, ir));
    if (why) throw new OperationError(`The kept rule "${name}" cannot be confirmed. ${why}`);
    if (of !== keptFingerprint(rule))
      throw new OperationError(
        `The kept rule "${name}" is not as it was shown. Read it again, then confirm it.`,
      );
    editorOf(editors).put(["rules", name, "confirmed"], { of, on });
    return [];
  },
};

const dropRule: Operation<{ name: string; of?: string }> = {
  name: "dropRule",
  summary: "Stop keeping a rule: its sentence and answers leave smithable.kept.yml. The app stays.",
  schema: {
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: {
      name: nameSchema,
      of: {
        type: "string",
        pattern: FINGERPRINT.source,
        description: "The fingerprint of the rule as it was shown: one changed since stays.",
      },
    },
  },
  positional: ["name"],
  describe: ({ name }) => `Stop checking the kept rule “${humanize(name)}”`,
  destructive: () => false,
  apply(editors, { name, of }) {
    const rule = ruleNamed(editors, name);
    if (of !== undefined && of !== keptFingerprint(rule))
      throw new OperationError(
        `The kept rule "${name}" is not as it was shown. Read it again, then drop it.`,
      );
    editorOf(editors).removeAndPrune(["rules", name], 0);
    return [];
  },
};

export const keptOperations: AnyOperation[] = [keepRule, confirmRule, dropRule];
