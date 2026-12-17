import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { STOPPED_SENTENCE, StoppedActions, StoppedText } from "./StoppedNotice";

const none = () => {};
const actions = (props: { failure?: boolean; report?: "offer" }) =>
  renderToStaticMarkup(
    <StoppedActions {...props} onReport={none} onTroubleshoot={none} onDismiss={none} />,
  );

test("a change that stopped on our side offers Report this beside Troubleshoot and Dismiss", () => {
  const markup = actions({ failure: true, report: "offer" });
  expect(markup).toContain("Report this");
  expect(markup).toContain("Troubleshoot");
  expect(markup).toContain("Dismiss");
});

test("a refusal of the person's own input offers only Dismiss", () => {
  const markup = actions({});
  expect(markup).not.toContain("Report this");
  expect(markup).not.toContain("Troubleshoot");
  expect(markup).toContain("Dismiss");
});

test("a failure the person chose never to report keeps Troubleshoot, without Report this", () => {
  const markup = actions({ failure: true });
  expect(markup).not.toContain("Report this");
  expect(markup).toContain("Troubleshoot");
});

test("the plain sentence comes first and pnpm's text is folded under it", () => {
  const raw = "Runtime update stopped: dependency install failed. ERR_PNPM_NO_OFFLINE_META";
  const markup = renderToStaticMarkup(<StoppedText text={STOPPED_SENTENCE} detail={raw} />);
  expect(markup.indexOf(STOPPED_SENTENCE)).toBeLessThan(markup.indexOf("<details"));
  expect(markup.indexOf("<details")).toBeLessThan(markup.indexOf("ERR_PNPM_NO_OFFLINE_META"));
  expect(markup).toContain("Technical details");
  expect(renderToStaticMarkup(<StoppedText text="Name taken." />)).not.toContain("<details");
});
