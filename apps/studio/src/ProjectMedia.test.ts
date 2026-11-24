import { type ContentIR, emptyContent } from "@smithable/core";
import { expect, test } from "vitest";
import { projectMedia } from "./ProjectMedia";

test("lists each placed project asset once with every typed destination", () => {
  const logo = { src: "images/shop.svg", alt: "Shop" };
  const picture = { src: "images/front.webp", alt: "Shopfront", width: 1600, widths: [480] };
  const film = { src: "images/front.mp4" };
  const content: ContentIR = {
    ...emptyContent(),
    logo,
    pages: {
      home: {
        sections: {
          hero: { image: { ...picture, film }, tiles: { visit: { image: picture } } },
          gallery: { items: [{ caption: "No photo" }, { image: picture }] },
        },
      },
      visit: { sections: { introduction: { image: picture } } },
    },
  };

  expect(projectMedia(content)).toEqual([
    { kind: "image", src: logo.src, thumbnail: logo.src, uses: [{ kind: "logo" }] },
    {
      kind: "image",
      src: picture.src,
      thumbnail: picture.src,
      uses: [
        { kind: "section", page: "home", section: "hero" },
        { kind: "tile", page: "home", section: "hero", tile: "visit" },
        { kind: "item", page: "home", section: "gallery", item: 1 },
        { kind: "section", page: "visit", section: "introduction" },
      ],
    },
    {
      kind: "video",
      src: film.src,
      thumbnail: picture.src,
      uses: [{ kind: "film", page: "home", section: "hero" }],
    },
  ]);
});

test("a project without placed media has an empty list", () => {
  expect(projectMedia(emptyContent())).toEqual([]);
});
