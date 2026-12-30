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

test("publish confirmation keeps its close control at the top as the sheet scrolls", () => {
  const html = shown();
  expect(html).toMatch(
    /<header[^>]*sticky -top-4[^>]*>.*<button[^>]*aria-label="Close publish confirmation"[^>]*>.*×.*<\/header>/,
  );
  expect(html).toContain(">Cancel</button>");
});

test("open items and a broken rule are both listed, and the button keeps the count", () => {
  const html = renderToStaticMarkup(
    <PublishConfirmation
      project="Booking"
      busy={false}
      open={[{ title: "Privacy page", summary: "needs your review", lines: [] }]}
      broken={[{ rule: "late", line: "A member could cancel." }]}
      onConfirm={() => {}}
      onClose={() => {}}
    />,
  );
  expect(html).toContain("1 open item in Review");
  expect(html).toContain("Privacy page");
  expect(html).toContain("A member could cancel.");
  expect(html).toContain("Publish it all the same");
  expect(html.match(/<button[^>]*>Continue to publishing, 1 item open<\/button>/)?.[0]).toMatch(
    /\sdisabled=""/,
  );
});
