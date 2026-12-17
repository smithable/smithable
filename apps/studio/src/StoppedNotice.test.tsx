import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import {
  REPORT_HINT,
  STOPPED_SENTENCE,
  StoppedActions,
  StoppedText,
  stoppedNotice,
} from "./StoppedNotice";
import { TroubleshootDialog } from "./Troubleshoot";

vi.mock("./logs", () => ({ useLogs: () => [] }));

const none = () => {};
const dialog = (onReport?: () => void) =>
  renderToStaticMarkup(
    <TroubleshootDialog error="x" canUndo onReport={onReport} onUndo={none} onClose={none} />,
  );

test("Troubleshoot's own Report button follows the offer for this change", () => {
  expect(dialog(none)).toContain("Report");
  expect(dialog()).not.toContain(">Report<");
  expect(dialog()).toContain("Undo last change");
});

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

test("a stopped change says the plain sentence with its text folded, offer or not; a refusal says its words", () => {
  const raw = "Runtime update stopped: dependency install failed.";
  expect(stoppedNotice({ ok: false, failed: true, report: "offer" }, raw)).toEqual({
    text: STOPPED_SENTENCE + REPORT_HINT,
    detail: raw,
    failure: true,
    report: "offer",
  });
  // Reports set to never: the server sends no offer, the notice is the same and has no Report this.
  const never = stoppedNotice({ ok: false, failed: true }, raw);
  expect(never).toMatchObject({ text: STOPPED_SENTENCE, detail: raw, failure: true });
  expect(never.text).not.toContain("report");
  expect(renderToStaticMarkup(<StoppedText text={never.text} />)).not.toContain("report");
  expect(never.report).toBeUndefined();
  expect(actions(never)).not.toContain("Report this");
  expect(actions(never)).toContain("Troubleshoot");
  const refused = stoppedNotice({ ok: false }, "That name is used.");
  expect(refused).toEqual({ text: "That name is used.", failure: false, report: undefined });
  expect(actions(refused)).not.toContain("Troubleshoot");
  expect(stoppedNotice({ ok: true }, "Done.").failure).toBe(false);
});
