import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { storageSize } from "./CutoutRow";
import { PictureCredit } from "./PictureCredit";
import { SectionPicture } from "./SectionPicture";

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

test("§4 a cut-out has no thumbnail until its credit is read; a photograph has one", () => {
  const form = (cutout: boolean) =>
    renderToStaticMarkup(
      <SectionPicture
        page="home"
        section="hero"
        image={{
          asset: "m_01hz8k3q4r5s6t7v8w9x0y1z2a",
          alt: "A cup",
          width: 960,
          widths: [480],
          library: { provider: "open", style: "cut", subject: "cup", ...(cutout && { cutout }) },
        }}
        change={() => {}}
        busy={false}
      />,
    );
  expect(form(true)).not.toContain("<img");
  expect(form(true)).toContain("Reading the picture");
  expect(form(false)).toContain("<img");
});
