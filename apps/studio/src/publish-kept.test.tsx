import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PublishConfirmation } from "./ReleaseReview";
import type { BrokenRule } from "./release-review";

const shown = (broken?: BrokenRule[]) =>
  renderToStaticMarkup(
    <PublishConfirmation
      project="Booking"
      busy={false}
      open={[]}
      {...(broken ? { broken } : {})}
      onConfirm={() => {}}
      onClose={() => {}}
    />,
  );
const publish = (html: string) => html.match(/<button[^>]*>Continue to publishing<\/button>/)?.[0];

test("a kept rule that does not hold is named, and publishing takes one more yes", () => {
  const html = shown([
    { rule: "late", line: "“Not after.” As the class starts, a member could cancel." },
  ]);
  expect(html).toContain("A rule you asked to keep does not hold in this version:");
  expect(html).toContain("“Not after.” As the class starts, a member could cancel.");
  expect(html).toContain("Publish it all the same");
  expect(publish(html)).toMatch(/\sdisabled=""/);
});

test("with every rule holding, publishing asks as before", () => {
  const html = shown();
  expect(html).not.toContain("Publish it all the same");
  expect(publish(html)).toBeDefined();
  expect(publish(html)).not.toMatch(/\sdisabled=""/);
});
