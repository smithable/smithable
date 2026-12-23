import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { CutoutConfirm, storageSize } from "./CutoutRow";
import { PictureCredit } from "./PictureCredit";
import { NewPictureWords, SectionPicture } from "./SectionPicture";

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
  // The layouts and the film a cut-out holds back are explained where it is replaced or removed.
  expect(form(true)).toContain("to have the other layouts and the film back");
  expect(form(false)).not.toContain("to have the other layouts");
});

test("§4 before Keep, the two credits and the two previews say which is which", () => {
  const confirm = (credit?: { credits: { text: string }[] }) =>
    renderToStaticMarkup(
      <CutoutConfirm
        picked={{
          style: "cut",
          id: "cup",
          alt: "A cup",
          revision: "a".repeat(64),
          bytes: 4096,
          preview: "/p",
          large: "/l",
          credits: [{ text: "Open" }],
        }}
        place={{ surfaces: ["#fff", "#000"], replaces: { credit }, choose: () => {} }}
        alt="A cup"
        setAlt={() => {}}
        held={false}
        keeping={false}
        keep={() => {}}
        back={() => {}}
      />,
    );
  const html = confirm({ credits: [{ text: "Older" }] });
  expect(html).toMatch(/The new picture: .*Open.*The picture here now: .*Older/);
  expect(html).toMatch(/background:#fff.*On the light page.*background:#000.*On the dark page/);
  expect(html).toContain("Replaces the picture here now.");
  expect(confirm()).not.toContain("The picture here now:");
});

test("a picture in another's place asks for its own words, the old ones offered (T4795)", () => {
  const ask = (caption?: string) =>
    renderToStaticMarkup(
      <NewPictureWords
        label="Picture 1"
        alt=""
        had={{ alt: "A roof", caption }}
        busy={false}
        use={() => {}}
        cancel={() => {}}
      />,
    );
  const words = ask("The Berg house");
  expect(words).toContain("What the new picture shows");
  expect(words).toContain("Same as before: “A roof”");
  expect(words).toContain("Same as before: “The Berg house”");
  // Neither field starts with the old words, and nothing is sent until the picture has its own.
  expect(words.match(/value=""/g)).toHaveLength(2);
  expect(words).toMatch(/<button type="submit" disabled=""/);
  expect(ask()).not.toContain("caption");
});
