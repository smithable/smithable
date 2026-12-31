// The one question of a project whose files a change left half written (T6804): what each answer does
// is on the page, and Studio is waited for after a yes.
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { StudioRequestError } from "./api";
import { HalfWritten, untilOpen } from "./HalfWritten";

const asked = { digest: "abc", question: "2 records go with it. A copy is kept." };

test("the page says what each answer does to the records", () => {
  const html = renderToStaticMarkup(<HalfWritten asked={asked} />);
  expect(html).toContain("2 records go with it. A copy is kept.");
  expect(html).toContain("every record stays");
  expect(html.match(/<button/g)).toHaveLength(2);
});

test("after a yes Studio is looked for until it opens, or until something new is asked", async () => {
  const lost = new Error("lost");
  const pause = vi.fn(async () => {});
  const answers = [lost, new StudioRequestError("Studio is opening.", 503), "project"];
  const read = async () => {
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  expect(await untilOpen(read, pause)).toEqual({ open: true });
  expect(pause).toHaveBeenCalledTimes(2);
  const again = async () => {
    throw new StudioRequestError("Asked.", 409, asked);
  };
  expect(await untilOpen(again, pause)).toEqual({ open: false, asked });
  const never = async () => {
    throw lost;
  };
  expect(await untilOpen(never, pause)).toEqual({ open: false });
});
