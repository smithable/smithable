import { expect, test } from "vitest";
import {
  backSteps,
  covers,
  keepPictures,
  keepSuggestion,
  type LibrarySlot,
  licensedStyles,
  pickedIds,
  readSuggestions,
  slotsStyle,
  swapSteps,
} from "./picture-suggestions";

const ASSET = "m_01hz8k3q4r5s6t7v8w9x0y1z2a";

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function service(routes: Record<string, () => Response>) {
  const asked: string[] = [];
  const fetcher = async (path: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${path}${init?.body ? ` ${init.body}` : ""}`);
    return routes[path]?.() ?? new Response(null, { status: 404 });
  };
  return { fetcher, asked };
}

const STYLES = {
  styles: [
    {
      id: "studio",
      kind: "photograph",
      provider: "a-provider",
      credit: { text: "Photos from a provider", url: "https://example.com", perPicture: true },
    },
    { id: "drawn", kind: "illustration", credit: { text: "x", perPicture: false } },
    { id: "BAD", kind: "photograph", credit: { text: "x", perPicture: false } },
  ],
};

test("T1850 only photographs of the slot's subject are suggested, each with its credit", async () => {
  const { fetcher, asked } = service({
    "/_smithable/picture-library": () => answer(200, STYLES),
    "/_smithable/picture-library/studio": () =>
      answer(200, {
        pictures: [
          { id: "p1", subject: "A Bakery", alt: "Bread", author: "Ana", sourceUrl: "https://s/1" },
          { id: "p2", subject: "a harbour", alt: "Boats" },
          { id: "../x", subject: "a bakery" },
          { id: "p3", subject: "a bakery", sourceUrl: "javascript:alert(1)" },
        ],
      }),
  });
  const found = await readSuggestions(" a bakery ", fetcher);
  expect(found.map((s) => s.id)).toEqual(["p1", "p3"]);
  expect(found[0]).toEqual({
    style: "studio",
    id: "p1",
    alt: "Bread",
    author: "Ana",
    sourceUrl: "https://s/1",
    preview: "/_smithable/picture-library/studio/p1/w480.webp",
    credit: { text: "Photos from a provider", url: "https://example.com", perPicture: true },
  });
  expect(found[1]).not.toHaveProperty("sourceUrl");
  // Neither the illustration nor the malformed style is opened.
  expect(asked).toEqual([
    "GET /_smithable/picture-library",
    "GET /_smithable/picture-library/studio",
  ]);
});

test("T1850 no suggestions locally, for no subject, or when the service fails", async () => {
  expect(await readSuggestions("a bakery", service({}).fetcher)).toEqual([]);
  expect(await readSuggestions("", service({}).fetcher)).toEqual([]);
  const broken = async () => {
    throw new Error("offline");
  };
  expect(await readSuggestions("a bakery", broken)).toEqual([]);
});

test("T1850 at most twelve are suggested", async () => {
  const pictures = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, subject: "a bakery" }));
  const { fetcher } = service({
    "/_smithable/picture-library": () => answer(200, STYLES),
    "/_smithable/picture-library/studio": () => answer(200, { pictures }),
  });
  expect(await readSuggestions("a bakery", fetcher)).toHaveLength(12);
});

test("T1850 Keep gives the kept copy's asset, or the service's reason in plain words", async () => {
  const kept = service({
    "/_smithable/picture-library/studio/keep": () =>
      answer(200, { provider: "a-provider", pictures: [{ id: "p1", asset: ASSET }] }),
  });
  expect(await keepSuggestion({ style: "studio", id: "p1" }, kept.fetcher)).toEqual({
    asset: ASSET,
  });
  expect(kept.asked).toEqual(['POST /_smithable/picture-library/studio/keep {"pictures":["p1"]}']);
  const full = service({
    "/_smithable/picture-library/studio/keep": () =>
      answer(409, { error: "Full.", reason: "account-full" }),
  });
  expect(await keepSuggestion({ style: "studio", id: "p1" }, full.fetcher)).toEqual({
    why: "Your library is full: delete a file first.",
  });
  const odd = service({
    "/_smithable/picture-library/studio/keep": () =>
      answer(200, { pictures: [{ id: "p1", asset: "../x" }] }),
  });
  expect(await keepSuggestion({ style: "studio", id: "p1" }, odd.fetcher)).toHaveProperty("why");
  expect(await keepSuggestion({ style: "../x", id: "p1" }, odd.fetcher)).toHaveProperty("why");
});

const SLOTS: LibrarySlot[] = [
  { page: "home", section: "hero", file: "hero.webp", subject: "Bakery", was: "images/hero.webp" },
  {
    page: "home",
    section: "gallery",
    item: 1,
    file: "samples/0.webp",
    subject: "harbour",
    was: "images/samples/0.webp",
  },
];

test("T1877 a licensed style is offered only with a picture for every slot, and swaps in one batch", async () => {
  const { fetcher, asked } = service({
    "/_smithable/picture-library": () =>
      answer(200, {
        styles: [
          ...STYLES.styles,
          { id: "half", kind: "photograph", credit: { text: "Half", perPicture: false } },
        ],
      }),
    "/_smithable/picture-library/studio": () =>
      answer(200, {
        pictures: [
          { id: "p1", subject: "a bakery", author: "Ana" },
          // Credited per picture: one without its photographer is passed over.
          { id: "p0", subject: "Bakery", alt: "Unsigned" },
          { id: "p2", subject: "Bakery", alt: "Bread", author: "Ana" },
          { id: "p3", subject: "harbour", alt: "Boats", author: "Bo" },
          { id: "p4", subject: "harbour", alt: "More boats", author: "Bo" },
        ],
      }),
    "/_smithable/picture-library/half": () =>
      answer(200, { pictures: [{ id: "h1", subject: "bakery" }] }),
    "/_smithable/picture-library/studio/keep": () =>
      answer(200, {
        pictures: [
          { id: "p2", asset: ASSET },
          { id: "p3", asset: "m_01hz8k3q4r5s6t7v8w9x0y1z2b" },
        ],
      }),
  });
  const styles = await licensedStyles(SLOTS, fetcher);
  expect(styles.map((s) => s.id)).toEqual(["studio"]);
  const [studio] = styles;
  if (!studio) throw new Error("no style");
  expect(studio.credit.text).toBe("Photos from a provider");
  expect([...studio.picks.values()].map((p) => p.author)).toEqual(["Ana", "Bo"]);
  // A subject named like an object's own property is not covered by accident.
  expect(covers(studio, [{ ...(SLOTS[0] as LibrarySlot), subject: "constructor" }])).toBe(false);
  expect(covers(studio, SLOTS)).toBe(true);
  // Only the current slots' pictures are kept.
  expect(pickedIds(studio, SLOTS.slice(0, 1))).toEqual(["p2"]);
  const ids = [...studio.picks.values()].map((p) => p.id);
  const kept = await keepPictures("studio", ids, fetcher);
  expect(asked.at(-1)).toBe(
    `POST /_smithable/picture-library/studio/keep {"pictures":["p2","p3"]}`,
  );
  if ("why" in kept) throw new Error(kept.why);
  expect(swapSteps(SLOTS, studio, kept.assets)).toEqual([
    {
      op: "setSectionPicture",
      args: { page: "home", section: "hero", was: "images/hero.webp", asset: ASSET, alt: "Bread" },
    },
    {
      op: "setSectionPicture",
      args: {
        page: "home",
        section: "gallery",
        item: 1,
        was: "images/samples/0.webp",
        asset: "m_01hz8k3q4r5s6t7v8w9x0y1z2b",
        alt: "Boats",
      },
    },
  ]);
  // A Keep that returns fewer pictures than asked places none.
  expect(await keepPictures("studio", ["p2", "p9"], fetcher)).toEqual({
    why: "The picture could not be kept: try again.",
  });
});

test("T1877 the way back puts each licensed slot's file again; a slot with no file stays", () => {
  const licensed: LibrarySlot[] = [
    { ...(SLOTS[0] as LibrarySlot), alt: "The cafe", style: "studio", was: ASSET },
    { page: "home", section: "gallery", item: 1, subject: "harbour", style: "studio", was: ASSET },
  ];
  expect(slotsStyle(licensed)).toBe("studio");
  expect(slotsStyle(SLOTS)).toBeUndefined();
  expect(backSteps(licensed)).toEqual([
    {
      op: "setSectionPicture",
      args: { page: "home", section: "hero", was: ASSET, src: "images/hero.webp", alt: "The cafe" },
    },
  ]);
});
