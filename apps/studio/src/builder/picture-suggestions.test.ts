import { expect, test } from "vitest";
import {
  backSteps,
  covers,
  keepCutout,
  keepPictures,
  keepSuggestion,
  type LibrarySlot,
  licensedStyles,
  pickedIds,
  readCutouts,
  readKeptCredits,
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
    why: "The media library is full: delete a file first.",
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

const REVISION = "a".repeat(64);
const cutout = (more: object = {}) => ({
  style: "vessels",
  id: "c1",
  alt: "A jug",
  subject: "Pottery",
  author: "Ana",
  sourceUrl: "https://s/1",
  credits: [{ text: "Open pictures", url: "https://open.example" }, { text: "Ours" }],
  bytes: 4096,
  revision: REVISION,
  previews: ["w480.webp", "w960.webp"],
  ...more,
});

test("§4 cut-outs are asked for apart, each with its credit, size and the revision shown", async () => {
  const { fetcher, asked } = service({
    "/_smithable/picture-library/_cutouts": () =>
      answer(200, {
        cutouts: [
          cutout(),
          cutout({ id: "c2", subject: "a harbour" }),
          cutout({ id: "c3", revision: "old" }),
          cutout({ id: "c4", bytes: 0 }),
          // A credit that cannot be shown whole, or none: not offered.
          cutout({ id: "c5", credits: [] }),
          cutout({ id: "c6", credits: [{ text: "Ours" }, { url: "https://x" }] }),
          cutout({ id: "c7", previews: ["original"] }),
          cutout({ id: "../x" }),
          cutout({ id: "c8", sourceUrl: "javascript:alert(1)", previews: ["w480.webp"] }),
        ],
      }),
  });
  const found = await readCutouts(" pottery ", fetcher);
  expect(found.map((c) => c.id)).toEqual(["c1", "c8"]);
  const at = `/_smithable/picture-library/_cutouts/vessels/c1`;
  expect(found[0]).toEqual({
    style: "vessels",
    id: "c1",
    alt: "A jug",
    revision: REVISION,
    bytes: 4096,
    preview: `${at}/w480.webp?rev=${REVISION}`,
    large: `${at}/w960.webp?rev=${REVISION}`,
    credits: [{ text: "Open pictures", url: "https://open.example" }, { text: "Ours" }],
    author: "Ana",
    sourceUrl: "https://s/1",
  });
  expect(found[1]?.sourceUrl).toBeUndefined();
  expect(found[1]?.large).toBe(found[1]?.preview);
  // Reading grants nothing: one GET, no Keep.
  expect(asked).toEqual(["GET /_smithable/picture-library/_cutouts"]);
  expect(await readCutouts("", fetcher)).toEqual([]);
  // A service without cut-outs, or one that answers with a page: none.
  expect(await readCutouts("pottery", service({}).fetcher)).toEqual([]);
  expect(await readCutouts("pottery", async () => new Response("<!doctype html>"))).toEqual([]);
});

test("§4 a cut-out style is never suggested, nor offered as a whole style", async () => {
  const styles = [{ id: "vessels", kind: "cutout", credit: { text: "Open", perPicture: false } }];
  const { fetcher, asked } = service({
    "/_smithable/picture-library": () => answer(200, { styles }),
    "/_smithable/picture-library/vessels": () =>
      answer(200, { pictures: [{ id: "c1", subject: "pottery" }] }),
  });
  expect(await readSuggestions("pottery", fetcher)).toEqual([]);
  const slot = { page: "home", section: "hero", subject: "pottery", was: "" };
  expect(await licensedStyles([slot], fetcher)).toEqual([]);
  expect(asked.every((line) => line === "GET /_smithable/picture-library")).toBe(true);
});

test("§4 a cut-out is kept with the revision the owner saw; a stale one says so", async () => {
  const keep = "/_smithable/picture-library/vessels/keep";
  const picked = { style: "vessels", id: "c1", revision: REVISION };
  const ok = service({ [keep]: () => answer(200, { pictures: [{ id: "c1", asset: ASSET }] }) });
  expect(await keepCutout(picked, ok.fetcher)).toEqual({ asset: ASSET });
  expect(ok.asked).toEqual([`POST ${keep} {"pictures":["c1"],"revision":"${REVISION}"}`]);
  const stale = service({ [keep]: () => answer(409, { reason: "stale" }) });
  expect(await keepCutout(picked, stale.fetcher)).toEqual({
    why: "That picture changed since you saw it. Look at it again before keeping it.",
    stale: true,
  });
  const other = service({ [keep]: () => answer(409, { reason: "conflict" }) });
  expect(await keepCutout(picked, other.fetcher)).toEqual({
    why: "The media library holds another copy under this picture's name.",
  });
  const unasked = service({});
  expect(await keepCutout({ ...picked, revision: "x" }, unasked.fetcher)).toHaveProperty("why");
  expect(unasked.asked).toEqual([]);
  // A photograph's Keep sends no revision, as before.
  const photo = service({ [keep]: () => answer(200, { pictures: [{ id: "c1", asset: ASSET }] }) });
  await keepPictures("vessels", ["c1"], photo.fetcher);
  expect(photo.asked).toEqual([`POST ${keep} {"pictures":["c1"]}`]);
});

test("§4 a kept cut-out's credit is read from the service's record", async () => {
  const at = `/_smithable/picture-library/_kept/${ASSET}`;
  const { fetcher } = service({
    [at]: () => answer(200, { credits: [{ text: "Open pictures" }], author: "Ana" }),
  });
  expect(await readKeptCredits(ASSET, fetcher)).toEqual({
    credits: [{ text: "Open pictures" }],
    author: "Ana",
  });
  expect(await readKeptCredits("m_nope", fetcher)).toBeUndefined();
  expect(await readKeptCredits(ASSET, service({}).fetcher)).toBeUndefined();
});
