import { type SpecIR, validateSpec } from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { describe, expect, test } from "vitest";
import { NOTHING_NAMED, namedAfter, type PlanAnswer, planOf } from "./honest-plan.js";
import { buildOf, proposeChange } from "./propose.js";
import type { Provider } from "./provider.js";
import { withoutUnwritten } from "./unwritten-actions.js";

const specs = import.meta.glob("../../../examples/{status,invoicing,crm}/smithable.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const files = (app: string) => ({
  spec: specs[`../../../examples/${app}/smithable.yml`] as string,
});

type Step = { op: string; args: Record<string, unknown> };
const operations = (...steps: Step[]) => ({ kind: "operations", operations: steps, leaves: [] });
const step = (op: string, args: Record<string, unknown>): Step => ({ op, args });

const owner = step("addField", { model: "Component", field: "ownerName", type: "string" });
const check = step("addAction", {
  action: "checkWebsites",
  intent: "Check that each component's website answers, and set its status by the result.",
  reads: ["Component"],
  writes: ["Component.status"],
});
const minute = step("addTimer", { name: "checkWebsites", cron: "* * * * *", run: "checkWebsites" });
/** What the answers, one after the other, leave to be built with their code. */
const rest = (...answers: PlanAnswer[]) => {
  const named = answers
    .map((answer) => withoutUnwritten(files("status"), answer))
    .reduce((before, answer) => namedAfter(before, answer, ["addField"]), NOTHING_NAMED);
  return buildOf(files("status"), planOf(named, {}).work, "check that the websites answer");
};
const fax = step("addAction", { action: "sendFax", intent: "Fax each owner." });
const faxed = { does: "Fax.", place: "action", at: "action:sendFax", steps: [fax] };
const wants = "Check that each component's website answers, and set its status by the result";

describe("an action whose code nobody has written", () => {
  test("is named as left out, with the timer that only runs it, and the rest stays", () => {
    const answer = withoutUnwritten(files("status"), {
      ...operations(owner, check, minute),
      note: "The timer runs it every minute.",
    });
    expect(answer.kind).toBe("operations");
    expect(answer.operations).toEqual([owner]);
    expect(answer.leaves).toEqual([
      {
        wants,
        why: expect.stringMatching(
          /^It needs code that nobody has written yet.*Left out with it: .*checkWebsites/,
        ),
        short: true,
      },
    ]);
    // The note spoke of steps that are no longer there.
    expect(answer.note).toBeUndefined();
  });

  test("alone is no operation at all, also with no intent to say", () => {
    const { intent: _none, ...args } = check.args;
    const answer = withoutUnwritten(files("status"), operations(step("addAction", args), minute));
    expect(answer).toMatchObject({
      kind: "none",
      operations: [],
      leaves: [{ wants: 'the action "checkWebsites"' }],
    });
  });

  test("can be built with its code when it is left out alone, and not without its timer", () => {
    const alone = rest(operations(owner, check));
    expect(alone?.places).toEqual([{ at: "action:checkWebsites", does: wants }]);
    expect(alone?.operations.map(({ op }) => op)).toEqual(["addAction"]);
    // The action would be built, and nothing would run it.
    expect(rest(operations(owner, check, minute))).toBeUndefined();
  });

  test("whose place the answer names itself is not built without its timer either", () => {
    const answer = {
      ...operations(owner, check, minute),
      leaves: [{ wants: "whether they answer", why: "checkWebsites needs code." }],
      work: [{ does: "Ask.", place: "action", at: "action:checkWebsites", steps: [check] }],
    };
    expect(withoutUnwritten(files("status"), answer).leaves).toEqual([
      {
        wants: "whether they answer",
        why: expect.stringMatching(/^checkWebsites needs code\. Left out with it: .*checkWebsites/),
        short: true,
      },
    ]);
    expect(rest(answer)).toBeUndefined();
  });

  test("beside another takes only its own timer with it", () => {
    const { leaves } = withoutUnwritten(files("status"), operations(check, fax, minute)) as {
      leaves: { wants: string; why: string }[];
    };
    expect(leaves.map(({ wants, why }) => [wants, why.includes("Left out with it")])).toEqual([
      [wants, true],
      ["Fax each owner", false],
    ]);
  });

  test("without its timer keeps the others from being built as the rest", () => {
    const left = { wants: "a fax", why: "sendFax needs code." };
    const both = {
      ...operations(check, fax, minute),
      leaves: [{ wants: "whether they answer", why: "checkWebsites needs code." }, left],
    };
    expect(rest({ ...both, work: [faxed] })).toBeUndefined();
    expect(rest({ ...both, work: [faxed, { does: " ", place: "action" }] })).toBeUndefined();
    // Nor by a later answer that places only the other, in its own words or in the same.
    const later = { ...operations(owner), leaves: [left], work: [faxed] };
    expect(rest(later)?.places).toEqual([{ at: "action:sendFax", does: "Fax." }]);
    expect(rest(operations(owner, check, minute), later)).toBeUndefined();
    const again = { ...later, leaves: [left, { wants, why: "It needs code." }] };
    expect(rest(operations(owner, check, minute), again)).toBeUndefined();
    // Nor with no timer at all, when the later answer does not speak of the part whose work it replaces.
    expect(rest(operations(owner, check, fax), later)).toBeUndefined();
    const spoken = { ...later, leaves: [left, { part: 1 }] };
    expect(rest(operations(owner, check), spoken)).toBeUndefined();
    const placed = { does: "Ask.", place: "action", at: "action:checkWebsites", steps: [check] };
    // A part that is new beside it: which of the two the places are for is not said.
    expect(rest(operations(owner, check), { ...spoken, work: [faxed, placed] })).toBeUndefined();
    // Two parts by number: two places may both be for the first, whatever they are called.
    const numbered = { ...operations(owner), leaves: [{ part: 1 }, { part: 2 }] };
    const log = step("addAction", { action: "logChecks", intent: "Keep each check." });
    const logged = { does: "Log.", place: "action", at: "action:logChecks", steps: [log] };
    const two = (...work: unknown[]) =>
      rest(operations(owner, check, fax), { ...numbered, work })?.places.map(({ at }) => at);
    expect(two(placed, logged)).toBeUndefined();
    expect(two(faxed, faxed)).toBeUndefined();
    expect(two(placed, { ...faxed, does: "Ask each website." })).toBeUndefined();
    // With no other work since each action has its own, by its number.
    expect(two()).toEqual(["action:checkWebsites", "action:sendFax"]);
    expect(rest(operations(owner, check, fax))?.places).toHaveLength(2);
    // Nor when it does the one part and does not speak of the other, whose work it replaces.
    const settled = [{ part: 2, by: ["addField"] }];
    const silent = { ...operations(owner), settled, work: [logged] };
    expect(rest(operations(owner, check, fax), silent)).toBeUndefined();
    // Nor when it adds a part and names no work, so that the earlier work would stand for both.
    const adds = { ...operations(owner), leaves: [{ part: 1 }, { wants: "an export" }], work: [] };
    expect(rest(operations(owner, check), adds)).toBeUndefined();
    expect(rest(operations(owner, check), { ...adds, leaves: [adds.leaves[1]] })).toBeUndefined();
    expect(rest(operations(owner, check), { ...adds, leaves: [{ part: 1 }] })?.places).toHaveLength(
      1,
    );
    // Nor when two parts now both say they are the one before.
    const them = step("addAction", { action: "sendFax", intent: "Fax them." });
    const parts = ["Fax owners", "Fax customers"].map((wants) => ({ part: 1, wants }));
    const split = { ...operations(owner), leaves: parts, work: [] };
    expect(rest(operations(owner, them), split)).toBeUndefined();
    expect(rest(operations(owner, them), { ...split, work: [faxed] })).toBeUndefined();
    const same = { ...split, leaves: [parts[0], parts[0]] };
    expect(rest(operations(owner, them), same)).toBeUndefined();
    const one = { ...split, leaves: [parts[0]] };
    expect(rest(operations(owner, them), one)?.places).toHaveLength(1);
    // Nor when two parts are now said in the same words: they are still two, and both are told.
    const customers = step("addAction", { action: "faxCustomers", intent: "Fax them." });
    const owners = step("addAction", { action: "faxOwners", intent: "Fax owners." });
    const alike = { ...operations(owner), leaves: [parts[0], { part: 2 }] };
    const forOwners = { ...faxed, at: "action:faxOwners", steps: [owners] };
    const pair = operations(owner, customers, owners);
    for (const leaves of [alike.leaves, [parts[0]], [{ part: 2 }, parts[0]]])
      for (const work of [[], [forOwners]]) {
        expect(rest(pair, { ...alike, leaves, work })).toBeUndefined();
        const before = namedAfter(NOTHING_NAMED, withoutUnwritten(files("status"), pair), []);
        const told = namedAfter(before, { ...alike, leaves, work }, []).gaps;
        expect(told.map((gap) => gap.wants).sort()).toEqual(["Fax owners", "Fax them"]);
      }
    // Nor when the earlier answer had no work at all.
    const bare = { ...operations(owner), leaves: [{ wants: "a siren" }, { wants: "a flag" }] };
    expect(rest(bare, { ...numbered, work: [logged] })).toBeUndefined();
    expect(
      rest(
        { ...bare, leaves: [{ wants: "a siren" }] },
        { ...numbered, leaves: [{ part: 1 }], work: [logged] },
      )?.places,
    ).toHaveLength(1);
    // One answer that names the part itself, in the action's own words.
    const once = { ...both, leaves: [{ wants, why: "It needs code." }, left], work: [faxed] };
    expect(rest(once)).toBeUndefined();
    // Nor when it calls the part done and leaves it in other words.
    const reworded = {
      ...later,
      leaves: [left, { wants: "a look at the sites each minute", why: "It needs code." }],
      settled: [{ part: 1, by: ["addField"] }],
    };
    expect(rest(operations(owner, check, minute), reworded)).toBeUndefined();
    // Said to be done and named again all the same.
    const twice = { ...again, settled: [{ part: 1, by: ["addField"] }] };
    expect(rest(operations(owner, check, minute), twice)).toBeUndefined();
    expect(
      rest(operations(owner, check, minute), { ...later, leaves: [left, { part: 1 }] }),
    ).toBeUndefined();
  });

  describe("with numbered work", () => {
    const placed = { does: "Ask.", place: "action", at: "action:checkWebsites", steps: [check] };
    const at = (...answers: PlanAnswer[]) => rest(...answers)?.places.map((place) => place.at);
    const later = { ...operations(owner), work: [] };

    test("a part said in other words is one more, and the one it says nothing of withholds", () => {
      const leaves = [{ part: 1, wants: "look at the sites" }];
      const ping = step("addAction", { action: "pingSites", intent: "Look at the sites." });
      const pinged = { ...placed, at: "action:pingSites", steps: [ping] };
      for (const work of [[], [pinged], [{ ...pinged, for: [1] }]])
        expect(at(operations(owner, check), { ...later, leaves, work })).toBeUndefined();
      // Said both ways, each by its leaf, the earlier work stands for the earlier part.
      const both = { ...later, leaves: [{ part: 1 }, { wants: "look at the sites" }] };
      expect(at(operations(owner, check), { ...both, work: [{ ...pinged, for: [2] }] })) //
        .toEqual(["action:pingSites", "action:checkWebsites"]);
      // In the same words the later work takes the place of the earlier.
      const same = { ...later, leaves: [{ part: 1 }], work: [{ ...pinged, for: 1 }] };
      expect(at(operations(owner, check), same)).toEqual(["action:pingSites"]);
      // The timer left out beside it is still left out.
      expect(at(operations(owner, check, minute), same)).toBeUndefined();
    });

    test("a part called done takes its own work away, and work for it is none for another", () => {
      const settled = [{ part: 1, by: ["addField"] }];
      const done = { ...later, settled, leaves: [{ part: 2 }] };
      const two = operations(owner, check, fax);
      expect(at(two, done)).toEqual(["action:sendFax"]);
      // Its number points at no part that is left: nobody knows what it is for.
      expect(at(two, { ...done, work: [{ ...placed, for: [2] }] })).toBeUndefined();
      const siren = { ...later, leaves: [{ wants: "a siren" }] };
      expect(at(siren, { ...later, leaves: [{ part: 1 }], work: [{ ...placed, for: [2] }] })) //
        .toBeUndefined();
    });

    test("one answer with several parts is offered when each has work of its own", () => {
      const leaves = [{ wants: "a fax" }, { wants: "a look at the sites" }];
      const both = (...work: unknown[]) => at({ ...later, leaves, work });
      const places = ["action:sendFax", "action:checkWebsites"];
      expect(both({ ...faxed, for: [1] }, { ...placed, for: [2] })).toEqual(places);
      expect(both({ ...faxed, for: [1, 2] })).toEqual(["action:sendFax"]);
      for (const of of [[1], [], [0], [3], ["2"]])
        expect(both({ ...faxed, for: [1] }, { ...placed, for: of })).toBeUndefined();
      // One number missing and none is read: whose each is, is not sure.
      expect(both(faxed, placed)).toBeUndefined();
      expect(both({ ...faxed, for: [1] }, placed)).toBeUndefined();
      expect(
        at(operations(owner, check), { ...later, leaves, work: [{ ...faxed, for: [1] }, placed] }),
      ) //
        .toBeUndefined();
    });

    test("the number says which part a left-out action is, and nothing else beside it is one", () => {
      const own = [{ wants: "whether they answer", why: "It needs code." }];
      const answer = { ...operations(owner, check), leaves: own };
      const said = withoutUnwritten(files("status"), {
        ...answer,
        work: [{ ...placed, for: [1] }],
      });
      expect(said.leaves).toEqual(own);
      expect(said.work).toHaveLength(1);
      expect(at({ ...answer, work: [{ ...placed, for: [1] }] })).toEqual(["action:checkWebsites"]);
      // Without it both are told, and the first has no work that is sure to be its own.
      expect(at(answer)).toBeUndefined();
      expect(withoutUnwritten(files("status"), answer).leaves).toHaveLength(2);
      // Another part with work of its own, and one without.
      const siren = { ...answer, leaves: [{ wants: "a siren" }] };
      const query = step("addQuery", { query: "sirens", intent: "Which sound.", returns: "int" });
      const sound = { does: "Finds them.", place: "query", at: "query:sirens", steps: [query] };
      expect(
        planOf(
          namedAfter(
            NOTHING_NAMED,
            withoutUnwritten(files("status"), { ...siren, work: [{ ...sound, for: [1] }] }),
            [],
          ),
          {},
        ).work.map((item) => item.at),
      ).toEqual(["query:sirens", "action:checkWebsites"]);
      expect(at(siren)).toBeUndefined();
    });

    test("one part that became two keeps earlier work for neither", () => {
      const action = (name: string) => step("addAction", { action: name, intent: `Do ${name}.` });
      const work = (name: string, of: number[]) => ({
        does: name,
        place: "action",
        at: `action:${name}`,
        steps: [action(name)],
        for: of,
      });
      const first = { ...later, leaves: [{ wants: "Fax them" }], work: [work("faxOwners", [1])] };
      const leaves = ["Fax owners", "Fax customers"].map((said) => ({ part: 1, wants: said }));
      const split = (...now: unknown[]) => at(first, { ...later, leaves, work: now });
      expect(split(work("notifyOwners", [1]))).toBeUndefined();
      expect(split(work("notifyOwners", [2]))).toBeUndefined();
      expect(split()).toBeUndefined();
      expect(split(work("notifyOwners", [1]), work("tellCustomers", [2]))).toEqual([
        "action:notifyOwners",
        "action:tellCustomers",
      ]);
      // Withheld, the earlier work is still told, and a later answer does not make it sure again.
      const named = namedAfter(namedAfter(NOTHING_NAMED, first, []), { ...later, leaves }, []);
      expect(named.work.map(({ does }) => does)).toEqual(["faxOwners"]);
      expect(at(first, { ...later, leaves }, later)).toBeUndefined();
    });

    test("a part that became two stays two beside others said in the same words", () => {
      const work = (name: string, of: number[]) => ({
        does: name,
        place: "action",
        at: `action:${name}`,
        steps: [step("addAction", { action: name, intent: `Do ${name}.` })],
        for: of,
      });
      const own = (...parts: [string, string][]) => ({
        ...later,
        leaves: parts.map(([wants]) => ({ wants })),
        work: parts.map(([, name], i) => work(name, [i + 1])),
      });
      const two = ["Fax owners", "Fax customers"].map((wants) => ({ part: 1, wants }));
      const told = (first: PlanAnswer, next: PlanAnswer) =>
        namedAfter(namedAfter(NOTHING_NAMED, first, []), next, []).gaps.map(({ wants }) => wants);
      // One of the two is now in the words of another part, which the answer says nothing of.
      const pair = own(["Fax them", "faxOwners"], ["Fax owners", "notifyOwners"]);
      const owners = work("tellOwners", [1]);
      const customers = work("tellCustomers", [2]);
      for (const now of [[], [owners], [customers], [owners, customers]]) {
        const next = { ...later, leaves: two, work: now };
        expect(at(pair, next)).toBeUndefined();
        expect(told(pair, next)).toEqual(["Fax owners", "Fax customers"]);
        // Silence does not make it sure; work for each of the two then does.
        expect(at(pair, next, later)).toBeUndefined();
        expect(at(pair, next, { ...later, work: [], leaves: [{ part: 1 }, { part: 2 }] })) //
          .toBeUndefined();
        const last = { ...later, leaves: [{ part: 1 }, { part: 2 }], work: [owners, customers] };
        expect(at(pair, next, last)).toEqual(["action:tellOwners", "action:tellCustomers"]);
      }
      // Two others are now said in the same words: they are two again, and so are the first two.
      const three = own(
        ["Fax them", "faxOwners"],
        ["Log them", "logAll"],
        ["Log receipts", "print"],
      );
      const next = { ...later, leaves: [...two, { part: 2, wants: "Log receipts" }] };
      expect(told(three, next)).toEqual([
        "Fax owners",
        "Fax customers",
        "Log them",
        "Log receipts",
      ]);
      for (const now of [[], [owners], [owners, customers]])
        expect(at(three, { ...next, work: now })).toBeUndefined();
    });

    test("a number that points at no part does not point at a left-out action", () => {
      const owners = step("addAction", { action: "faxOwners", intent: "Fax each owner." });
      const customers = step("addAction", { action: "sendFax", intent: "Fax each customer." });
      const hooks = { does: "Print.", place: "hooks", at: "hooks", for: [1] };
      const stray = { ...faxed, steps: [customers], for: [2] };
      const answer = { ...operations(owner, owners), leaves: [{ wants: "Print receipts" }] };
      const both = ["hooks", "action:faxOwners"];
      expect(at({ ...answer, work: [hooks] })).toEqual(both);
      expect(at({ ...answer, work: [hooks, stray] })).toBeUndefined();
      expect(at({ ...answer, work: [stray] })).toBeUndefined();
    });

    test("two actions said in the same words are two parts", () => {
      const them = ["faxOwners", "faxCustomers"].map((action) =>
        step("addAction", { action, intent: "Fax them." }),
      );
      const { leaves } = withoutUnwritten(files("status"), operations(owner, ...them));
      expect((leaves as { wants: string }[]).map(({ wants }) => wants)).toEqual([
        "Fax them (faxOwners)",
        "Fax them (faxCustomers)",
      ]);
      const first = { ...faxed, at: "action:faxOwners", steps: [them[0]], for: [1] };
      const next = { ...later, leaves: [{ part: 1 }, { part: 2 }], work: [first] };
      expect(at(operations(owner, ...them), next)).toEqual([
        "action:faxOwners",
        "action:faxCustomers",
      ]);
    });

    test("every part left must be a leaf of the newest answer, by its number or its very words", () => {
      const two = operations(owner, check, fax);
      const places = ["action:checkWebsites", "action:sendFax"];
      expect(at(two)).toEqual(places);
      expect(at(two, { ...later, leaves: [{ part: 1 }, { part: 2 }] })).toEqual(places);
      expect(at(two, two)).toEqual(places);
      // One that names no part at all is no new plan, and the offer before it stands.
      expect(at(two, later)).toEqual(places);
      expect(at(two, {}, later)).toEqual(places);
      // One that names parts is: it says nothing of one, or says it in other words.
      expect(at(two, { ...later, leaves: [{ part: 1 }] })).toBeUndefined();
      expect(at(two, { ...later, leaves: [{ part: 1 }, { part: 2, wants: "a fax" }] })) //
        .toBeUndefined();
      expect(at(two, { ...later, settled: [{ part: 1, by: ["addField"] }] })).toBeUndefined();
      expect(at(two, { ...later, work: [{ ...faxed, for: [1] }] })).toBeUndefined();
      // Two leaves in the same words, or two leaves for one part.
      const same = [{ wants: "a siren" }, { wants: "a siren" }];
      const hooks = { does: "Sound.", place: "hooks", at: "hooks", for: [1, 2] };
      expect(at({ ...later, leaves: same, work: [hooks] })).toBeUndefined();
      expect(at({ ...later, leaves: [same[0]], work: [hooks] })).toEqual(["hooks"]);
      expect(at(two, { ...later, leaves: [{ part: 1 }, { part: 1 }, { part: 2 }] })) //
        .toBeUndefined();
      // Said again the answer after, each by its number, the offer is back.
      const all = { ...later, leaves: [{ part: 1 }, { part: 2 }] };
      expect(at(two, { ...later, leaves: [{ part: 1 }] }, all)).toEqual(places);
    });

    test("one action listed twice, or more work than the one action, leaves nothing out", () => {
      const twice = [{ wants: "checkWebsites" }, { wants }];
      expect(at({ ...operations(owner, check), leaves: twice })).toEqual(["action:checkWebsites"]);
      const more = { ...operations(owner, check), work: [{ ...faxed, for: [1] }] };
      expect(at({ ...more, leaves: [{ wants }] })?.sort()).toEqual([
        "action:checkWebsites",
        "action:sendFax",
      ]);
    });
  });

  test("beside another has its work told too, though only the other has its own named", () => {
    const answer = {
      ...operations(owner, check, fax),
      leaves: [
        { wants: "checkWebsites", why: "It needs code." },
        { wants: "sendFax", why: "It needs code." },
      ],
    };
    const places = (work: unknown[]) => {
      expect(rest({ ...answer, work })).toBeUndefined();
      const told = withoutUnwritten(files("status"), { ...answer, work }).work;
      return (told as { at?: string }[]).map(({ at }) => at);
    };
    const both = ["action:sendFax", "action:checkWebsites"];
    expect(places([faxed])).toEqual(both);
    // A reason that speaks of the other action does not leave that one out of the parts.
    const first = { ...answer.leaves[0], why: "It needs code, as sendFax does." };
    const parts = withoutUnwritten(files("status"), { ...answer, leaves: [first] }).leaves;
    expect(parts).toHaveLength(2);
    // Named only in the reason, it may be another part that is meant.
    const reason = { ...answer.leaves[0], wants: "an export", why: "After checkWebsites." };
    expect(rest({ ...answer, leaves: [reason, answer.leaves[1]], work: [faxed] })).toBeUndefined();
    // Where it goes says which one it is for, whatever its words mention.
    const after = { ...faxed, does: "Fax owners after checkWebsites runs." };
    expect(places([after])).toEqual(both);
    expect(places([after, { ...after, at: "action:checkWebsites", steps: [check] }])).toEqual(both);
    // Without a place the step it makes does.
    const { at: _none, ...made } = after;
    expect(withoutUnwritten(files("status"), { ...answer, work: [made] }).work).toEqual([
      made,
      expect.objectContaining({ at: "action:checkWebsites" }),
    ]);
    // Work for another place is not for the one left over.
    const query = { does: "List them for checkWebsites.", place: "query", at: "query:sites" };
    const beside = withoutUnwritten(files("status"), { ...answer, work: [faxed, query] });
    expect(beside.work).toHaveLength(3);
    // A line that says nothing, or names no place code can go, is no work, whatever it aims at.
    const aimed = { does: "Ask.", place: "action", at: "action:checkWebsites", steps: [check] };
    for (const none of [{ does: " " }, { does: undefined }, { place: "timer" }]) {
      expect(places([faxed, { ...aimed, ...none }])).toEqual(both);
      expect(places([faxed, { ...aimed, ...none, at: undefined }])).toEqual(both);
    }
    const one = withoutUnwritten(files("status"), {
      ...answer,
      work: [{ does: "Ask each address.", place: "action" }],
    });
    expect(one.work).toHaveLength(3);
    // Work that says no place may be for either: only with one part left is it sure whose it is.
    const ask = { does: "Ask each address.", place: "action" };
    const work = [faxed, ask];
    expect(withoutUnwritten(files("status"), { ...answer, work }).work).toHaveLength(3);
    const alone = { ...operations(owner, check), leaves: [answer.leaves[0]], work: [ask] };
    expect(withoutUnwritten(files("status"), alone).work).toEqual([ask]);
  });

  test("is not built where another part is left beside it", () => {
    const siren = { wants: "a siren", why: "Nothing makes a sound." };
    const horn = { does: "Sound it.", place: "action", at: "action:siren" };
    const sound = { ...horn, steps: [step("addAction", { action: "siren", intent: "Sound." })] };
    const places = (leaves: unknown[], work: unknown[]) =>
      rest({ ...operations(owner, check), leaves, work })?.places.map(({ at }) => at);
    expect(places([siren], [])).toBeUndefined();
    expect(places([siren], [sound])).toBeUndefined();
    // Its reason, or its own words, may speak of the action and mean something else.
    expect(places([{ wants: "an export", why: "checkWebsites comes first." }], [])).toBeUndefined();
    expect(places([{ wants: "an export after checkWebsites", why: "" }], [])).toBeUndefined();
    // The action itself, by its name or in its own words, is no other part.
    const built = ["action:checkWebsites"];
    expect(places([{ wants: "checkWebsites", why: "Code." }], [])).toEqual(built);
    expect(places([{ wants: check.args.intent, why: "Code." }], [])).toEqual(built);
  });

  test("settles nothing, though a step of the same kind stays", () => {
    const restore = step("addAction", {
      action: "restore",
      on: "Component",
      set: { status: "operational" },
    });
    const answer = withoutUnwritten(files("status"), {
      ...operations(owner, restore, check),
      settled: [
        { part: 1, by: [" addAction "] },
        { part: 2, by: ["addField"] },
      ],
    });
    expect(answer.operations).toEqual([owner, restore]);
    expect((answer as { settled?: unknown }).settled).toEqual([{ part: 2, by: ["addField"] }]);
  });

  test("is not said twice where the answer leaves a part to it by name", () => {
    const own = {
      wants: "whether the websites answer",
      why: "It needs custom code in the checkWebsites action.",
    };
    const work = [{ does: "Ask each address.", place: "action" }];
    const answer = withoutUnwritten(files("status"), {
      ...operations(owner, check),
      leaves: [own],
      work,
    });
    expect(answer).toMatchObject({ operations: [owner], leaves: [own], work });
    expect(answer.leaves).toHaveLength(1);
    expect(answer.work).toHaveLength(1);
    // Another part, or one that only looks alike, does not stand for it.
    const other = { wants: "a fax to each owner", why: "Nothing sends a fax." };
    const both = withoutUnwritten(files("status"), {
      ...operations(owner, check),
      leaves: [other],
      work,
    });
    expect(both.leaves).toEqual([other, expect.objectContaining({ wants })]);
    expect(both.work).toHaveLength(2);
  });

  test("is not one that sets fields, merges or splits: Smithable does those itself", () => {
    const crm = operations(
      step("addAction", { action: "close", on: "FollowUp", set: { done: true } }),
      step("addAction", { action: "mergeCustomers", merge: "Customer", intent: "Two become one." }),
    );
    expect(withoutUnwritten(files("crm"), crm)).toBe(crm);
    const split = operations(
      step("addAction", { action: "splitInvoice", split: "Invoice", move: "lines" }),
    );
    expect(withoutUnwritten(files("invoicing"), split)).toBe(split);
  });

  test("in an answer that does not apply is left for the repair", () => {
    const answer = operations(
      check,
      step("addField", { model: "Nobody", field: "x", type: "int" }),
    );
    expect(withoutUnwritten(files("status"), answer)).toBe(answer);
  });
});

describe("a request the model answers with one", () => {
  const run = (app: string, request: string, ...answers: unknown[][]) => {
    const ir = validateSpec({ path: "smithable.yml", text: files(app).spec }).ir as SpecIR;
    const providers = answers.map(
      (mine): Provider => ({
        name: "stand-in",
        tier: "smithable",
        location: "eu",
        price: { input: 0, output: 0 },
        async complete() {
          const answer = mine.shift();
          if (!answer) throw new Error("not reached");
          return { text: JSON.stringify(answer), model: "m", inputTokens: 1, outputTokens: 1 };
        },
      }),
    );
    return proposeChange({
      request,
      files: files(app),
      context: buildContext(buildIndex({ ir, generated: {}, custom: [] }), request),
      providers,
    });
  };

  // The two that came back as whole changes in the first measure (honest-plan.md §10).
  test("the websites checked every minute is a plan", async () => {
    const request =
      "add an owner name to components and check every minute that their websites answer";
    const answer = operations(owner, check, minute);
    const result = await run("status", request, [answer], [answer]);
    expect(result).toMatchObject({
      kind: "plan",
      cannot: [{ wants }],
      work: [{ does: wants, place: "action" }],
      can: { operations: [{ op: "addField" }] },
    });
    // Named before, it is not settled by the same kind of step from a stronger model.
    const claimed = { ...answer, settled: [{ part: 1, by: ["addAction", "addTimer"] }] };
    expect((await run("status", request, [answer], [claimed])).kind).toBe("plan");
  });

  test("the invoices posted each night is a plan", async () => {
    const answer = operations(
      step("addField", { model: "Client", field: "contactName", type: "string" }),
      step("addAction", {
        action: "postInvoices",
        intent: "Post every invoice to the accounting system.",
      }),
      step("addTimer", {
        name: "nightlyInvoicePost",
        every: "day",
        at: "02:00",
        run: "postInvoices",
      }),
    );
    const result = await run(
      "invoicing",
      "add a contact person name to clients and post every invoice to our accounting system each night",
      [answer],
    );
    expect(result).toMatchObject({
      kind: "plan",
      cannot: [{ wants: "Post every invoice to the accounting system" }],
      can: { operations: [{ op: "addField" }] },
    });
  });

  test("a stronger model with nothing but such an action leaves the part that can be done", async () => {
    const request = "add an owner name to components and check that their websites answer";
    const probe = step("addAction", { action: "probe", intent: "Probe the component addresses." });
    const result = await run("status", request, [operations(owner, check)], [operations(probe)]);
    expect(result).toMatchObject({ kind: "plan", can: { operations: [{ op: "addField" }] } });
    // One that leaves the field out itself takes it out of what can be done.
    const leaves = [{ wants: "an owner name", why: "Components have no owner." }];
    const refused = await run(
      "status",
      request,
      [operations(owner, check)],
      [{ ...operations(probe), leaves }],
    );
    expect(refused).toMatchObject({ kind: "plan" });
    expect(refused).not.toHaveProperty("can");
  });

  test("a note that is only a stand-in still goes back to the model", async () => {
    const request = "add an owner name to components and check that their websites answer";
    const answer = operations(owner, check);
    const sent = [{ ...answer, note: "TODO" }, answer];
    const result = await run("status", request, sent);
    expect(result.kind).toBe("plan");
    expect(sent).toHaveLength(0);
  });

  test("a stronger model that does it with a step of Smithable's own is a change", async () => {
    const done = {
      ...operations(
        owner,
        step("addAction", { action: "restore", on: "Component", set: { status: "operational" } }),
      ),
      settled: [{ part: 1, by: ["addAction"] }],
    };
    const request = "add an owner name to components and a button that sets them operational";
    expect((await run("status", request, [operations(owner, check)], [done])).kind).toBe("change");
  });
});
