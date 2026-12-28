import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { AiNotice } from "./AiNotice";

test("an AI policy that cannot be read is said, not that no model is in use", () => {
  const unread = "Cannot apply ai.policy.";
  const said = renderToStaticMarkup(<AiNotice to={[]} unread={unread} eu={false} />);
  expect(said).toContain(`${unread} Until it can be read, Smith asks no AI model.`);
  expect(said).not.toContain("answers by rule");
  expect(renderToStaticMarkup(<AiNotice to={[]} eu={false} />)).toContain("answers by rule");
});
