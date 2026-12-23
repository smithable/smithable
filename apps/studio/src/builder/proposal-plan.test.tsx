import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Proposal } from "../api";
import { leftOut, PlanView, ProposalView } from "./ProposalView";

type Plan = Extract<Proposal, { kind: "plan" }>;
const plan: Plan = {
  kind: "plan",
  id: "1",
  usage: "",
  can: { operations: [{ op: "addField", args: {}, description: "Add a mobile number" }] },
  cannot: [{ wants: "the route between them", why: "Nothing works out a route." }],
  work: [{ does: "asks a map service for the order", place: "action" }],
  risks: ["Addresses it does not find."],
};
const shown = (over: Partial<Plan> = {}, more: { building?: boolean } = {}) =>
  renderToStaticMarkup(
    <ProposalView
      proposal={{ ...plan, ...over }}
      busy={false}
      onApply={() => {}}
      onCancel={() => {}}
      onPart={() => {}}
      onBuild={() => {}}
      {...more}
    />,
  );

test("a plan says both parts, and offers the one that can be done, never as Apply (T4693)", () => {
  const html = shown();
  for (const said of [
    "I can do a part of this",
    "Add a mobile number",
    "the route between them: Nothing works out a route.",
    "asks a map service for the order",
    "Addresses it does not find.",
    ">Do the part you can<",
    ">Leave it<",
  ])
    expect(html).toContain(said);
  expect(html).not.toContain(">Apply<");
  expect(html).not.toContain("manage the rest");
  // Building it is not offered: no coder is set up here.
  expect(html).not.toContain(">Build");
});

test("a plan or a failure has Report this only where the host offers it (T4694)", () => {
  expect(shown()).not.toContain("Report this");
  expect(shown({ report: "offer" })).toContain(">Report this<");
  const failed = (report?: "offer") =>
    renderToStaticMarkup(
      <ProposalView
        proposal={{ kind: "failed", id: "1", usage: "", message: "No.", report }}
        busy={false}
        onApply={() => {}}
        onCancel={() => {}}
      />,
    );
  expect(failed()).not.toContain("Report this");
  expect(failed("offer")).toContain(">Report this<");
});

test("a plan with nothing that can be done offers no part, and says what is not known", () => {
  const html = shown({ can: undefined, work: [], risks: [], note: "Maps are not in it." });
  expect(html).toContain("Maps are not in it.");
  expect(html).toContain("know a way to build that in this app");
  expect(html).not.toContain("Do the part you can");
  expect(html).not.toContain("What may still not work");
  expect(shown({ can: undefined, unsettled: true })).toContain("manage the rest of it");
  expect(leftOut(plan)).toBe(
    "I can't do this part: the route between them. Nothing works out a route.",
  );
});

test("building the rest is offered with what it adds and the estimate, where the host can (T4695)", () => {
  const build = {
    adds: ["Add the custom action planRoute"],
    note: "Only administrators open it.",
    estimate: "I have too few earlier builds like it.",
  };
  const html = shown({ build });
  for (const said of [...build.adds, build.note, build.estimate, ">Build the rest<"])
    expect(html).toContain(said);
  expect(html).not.toContain("Building it. That");
  expect(shown({ build }, { building: true })).toContain("Building it. That");
  // The creation wizard gives no way to start it, so it shows none of it.
  const wizard = renderToStaticMarkup(
    <PlanView plan={{ ...plan, build }} busy={false} onCancel={() => {}} />,
  );
  expect(wizard).not.toContain("Build the rest");
  expect(wizard).not.toContain(build.estimate);
});
