import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { storageSize } from "./CutoutRow";
import { PictureCredit } from "./PictureCredit";

test("§4 each record's line, the author and the source are shown, their words as text", () => {
  const html = renderToStaticMarkup(
    <PictureCredit
      of={{
        credits: [{ text: "Open <b>", url: "https://open.example" }, { text: "Ours" }],
        author: "Ana & Bo",
        sourceUrl: "https://s/1",
      }}
    />,
  );
  expect(html).toContain('href="https://open.example"');
  expect(html).toContain("Open &lt;b&gt;");
  expect(html).toContain("Ana &amp; Bo");
  expect(html).toContain('href="https://s/1"');
});

test("§4 the storage a copy takes is said in KB or MB", () => {
  expect(storageSize(1)).toBe("1 KB");
  expect(storageSize(4096)).toBe("4 KB");
  expect(storageSize(3 * 1024 * 1024)).toBe("3.0 MB");
});
