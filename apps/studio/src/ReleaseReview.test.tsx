import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PublishConfirmation, ReleaseReview } from "./ReleaseReview";

// A sticky top is measured from inside the sheet's padding: at top-0 the header stopped 16px
// short of the upper edge, and what scrolled showed above it.
test("Review's header reaches the sheet's upper edge past its padding", () => {
  const markup = renderToStaticMarkup(
    <ReleaseReview
      reload={async () => undefined}
      summary=""
      map=""
      onAsk={() => true}
      onClose={() => {}}
    />,
  );
  expect(markup).toMatch(/<dialog[^>]* p-4 /);
  expect(markup).toMatch(/<header class="sticky -top-4 [^"]*bg-panel/);
  expect(markup).toContain('aria-label="Close Review"');
});

test("the publish sheet's header reaches its upper edge the same way", () => {
  const markup = renderToStaticMarkup(
    <PublishConfirmation
      project="shop"
      open={[]}
      busy={false}
      onConfirm={() => {}}
      onClose={() => {}}
    />,
  );
  expect(markup).toMatch(/<dialog[^>]* p-4 /);
  expect(markup).toMatch(/<header class="sticky -top-4 [^"]*bg-panel/);
});
