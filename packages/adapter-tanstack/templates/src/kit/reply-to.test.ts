// Smithable app kit: generated-app tests for the address a reply to an outgoing mail goes to.
import { expect, test } from "vitest";
import { oneAddress } from "./reply-to";

test("one plain address is used as it is", () => {
  for (const good of ["karin@home.example", "k.a+b@mail.home.example", "åsa@exempel.ax"])
    expect(oneAddress(good)).toBe(good);
});

test("a second address, a line break or anything beside the address is left out", () => {
  for (const bad of [
    "a@b.example, c@d.example",
    "a@b.example;c@d.example",
    "a@b.example c@d.example",
    "a@b.example\r\nBcc: c@d.example",
    "a@b.example\n",
    "a@b.example\u0000",
    "Karin <a@b.example>",
    "a@b@c.example",
    "a@localhost",
    `${"a".repeat(250)}@b.example`,
    "",
    null,
    undefined,
    7,
  ])
    expect(oneAddress(bad), String(bad)).toBeUndefined();
});
