import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TextBox } from "./TextBox";

const drawn = (value: string, lines?: boolean) =>
  renderToStaticMarkup(
    <TextBox
      label="Hours"
      value={value}
      numeric={false}
      lines={lines}
      onCommit={async () => true}
    />,
  );

test("a text of several lines has a box that keeps them", () => {
  expect(drawn("", true)).toContain("<textarea");
  expect(drawn("Mon 9–17\nSat 10–14")).toContain("Mon 9–17\nSat 10–14</textarea>");
  expect(drawn("Storagatan 1")).toContain("<input");
});
