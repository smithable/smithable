import { validateContent, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import businessSubjectLibraryText from "./business-subject-library.test.json?raw";
import businessSubjectReplayText from "./business-subject-replay.test.json?raw";
import businessLibraryText from "./library-business.test.json?raw";
import libraryText from "./library-samples.test.json?raw";
import { eligiblePictures, type PictureEntry, pickPictures, words } from "./pictures.js";

const entry = (id: string, kind: string, tags: string[]): PictureEntry => ({
  id,
  kind,
  url: `https://docs.smithable.ai/images/${kind}/${id}.webp`,
  alt: id,
  tags,
});
const index: PictureEntry[] = [
  entry("hero-yoga-studio", "hero", ["hero", "yoga", "studio", "fitness", "indoor", "calm"]),
  entry("hero-cafe", "hero", ["hero", "cafe", "coffee", "indoor", "warm"]),
  entry("hero-abstract-calm", "hero", ["hero", "abstract", "calm"]),
  entry("cafe-barista", "sample", ["sample", "cafe", "coffee", "people", "indoor"]),
  entry("sofa-grey", "sample", ["sample", "second-hand", "furniture", "sofa", "indoor"]),
  entry("bike-red", "sample", ["sample", "second-hand", "bicycle", "outdoor"]),
  entry("people-meeting", "sample", ["sample", "people", "office", "meeting", "indoor"]),
];

test("words: lowercase, no accents, singular-ish", () => {
  expect(words("Cafés and Sofas, yoga!")).toEqual(["cafe", "and", "sofa", "yoga"]);
});

test("a yoga studio gets the yoga hero; a café the café hero and barista", () => {
  const yoga = pickPictures(index, {
    description: "A yoga studio in Mariehamn with a class schedule",
  });
  expect(yoga.hero?.id).toBe("hero-yoga-studio");
  const cafe = pickPictures(index, { description: "Our café's menu and opening hours" });
  expect(cafe.hero?.id).toBe("hero-cafe");
});

test("a sample website hero needs a subject tag from the primary offering", () => {
  const incidental = entry("hero-coast", "hero", ["hero", "coast", "outdoor", "repair"]);
  const suitable = entry("hero-tyre", "hero", ["hero", "bicycle-wheel", "workshop"]);
  const description = "A shop on the coast with gallery and outdoor items";
  const entries = [...index, incidental, suitable];
  expect(pickPictures(entries, { description }).hero?.id).toBe("hero-coast");
  expect(pickPictures(entries, { description, heroSubject: "Bicycle repair" }).hero?.id).toBe(
    "hero-tyre",
  );
  expect(
    pickPictures([...index, incidental], { description, heroSubject: "Bicycle repair" }).hero,
  ).toBeUndefined();
  expect(pickPictures([incidental], { description, heroSubject: "" }).hero).toBeUndefined();
});

test("the business label takes priority for the hero and sample fallback", () => {
  const pictures = [
    entry("road", "hero", ["road", "trip"]),
    entry("trip-road", "sample", ["road", "trip"]),
    entry("boat-overview", "hero", ["boat"]),
    entry("boat-deck", "sample", ["boat"]),
    entry("kayak-rack", "sample", ["kayak"]),
  ];
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: The Harbour }
models:
  Item: { fields: { name: string!, photo: picture } }
  Kayak: { fields: { name: string!, photo: picture } }
pages: { items: { crud: Item }, kayaks: { crud: Kayak } }
`,
  });
  const options = { description: "Guests book trips with us", ir };
  const original = pickPictures(pictures, options);
  expect(original.hero?.id).toBe("road");
  expect(original.models.Item?.map(({ id }) => id)).toEqual(["trip-road"]);
  const withSubject = pickPictures(pictures, { ...options, businessSubject: "boat hire" });
  expect(withSubject.hero?.id).toBe("boat-overview");
  expect(withSubject.models.Item?.map(({ id }) => id)).toEqual(["boat-deck"]);
  expect(withSubject.models.Kayak).toEqual(original.models.Kayak);
  expect(withSubject.why?.["boat-deck"]).toEqual(["boat"]);
  for (const businessSubject of ["bakery", "<boat>", "repair shop", "salon practice company"])
    expect(pickPictures(pictures, { ...options, businessSubject })).toEqual(original);
  const explicit = pickPictures(pictures, {
    ...options,
    businessSubject: "boat hire",
    heroSubject: "road",
  });
  expect(explicit.hero?.id).toBe("road");
});

test.each([
  ["dog grooming salon", "dog grooming", "dog", "grooming", "salon"],
  ["car repair shop", "car repair", "car", "repair", "shop"],
  ["dental care practice", "dental care", "dental", "care", "practice"],
  ["house cleaning company", "house cleaning", "house", "cleaning", "company"],
])("%s picks the same pictures as %s", (long, short, subject, service, place) => {
  const pictures = [
    entry("work", "hero", [subject, service]),
    entry("work-sample", "sample", [subject, service]),
    entry("place", "hero", [place]),
  ];
  const options = { description: `Come to our ${place}`, ...picturedApp("Our Place") };
  const picks = pickPictures(pictures, { ...options, businessSubject: long });
  expect(picks).toEqual(pickPictures(pictures, { ...options, businessSubject: short }));
  expect(picks.hero?.id).toBe("work");
  expect(picks.models.Item?.map(({ id }) => id)).toEqual(["work-sample"]);
});

test("a general word is no subject: driving lessons get the road, music lessons the music room (T3784)", () => {
  const heroes = [
    entry("hero-music", "hero", ["hero", "music", "piano", "lesson", "class", "course"]),
    entry("open-road", "hero", ["hero", "road", "driving", "outdoor"]),
    entry("logo-cap", "logo", ["logo", "lesson", "course"]),
  ];
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Club }\nmodels: { Event: { fields: { music: string! } } }\npages: { events: { crud: Event } }\n",
  });
  // A build from a website gives its offering; any other app its description.
  for (const site of [false, true]) {
    const pick = (description: string, from = heroes) =>
      pickPictures(from, { description, ir, ...(site ? { heroSubject: description } : {}) });
    for (const what of ["lessons", "courses", "classes", "lesson booking, class and course"]) {
      expect(pick(`Driving ${what}`).hero?.id, what).toBe("open-road");
      expect(pick(`Music ${what}`).hero?.id, what).toBe("hero-music");
      // With the general word alone, the page's plain hero: no music room for swimming.
      expect(pick(`Swimming ${what}`).hero, what).toBeUndefined();
    }
    // Nor by a tag that holds it, where the rest is only a field of the app.
    const room = entry("hero-room", "hero", ["hero", "music-lesson"]);
    expect(pick("Swimming lessons", [room]).hero).toBeUndefined();
    expect(pick("Music lessons", [room]).hero?.id).toBe("hero-room");
    const art = entry("hero-art", "hero", ["hero", "art-class"]);
    expect(pick("Art classes", [art]).hero?.id).toBe("hero-art");
    expect(pick("Dance classes", [art]).hero).toBeUndefined();
    // A mark for lessons fits any of them.
    expect(pick("Driving lessons").logo?.id).toBe("logo-cap");
  }
});

test("a sample the library marks fit for a hero may be the hero", () => {
  const harbour = {
    ...entry("harbour-boats", "sample", ["sample", "harbour", "boats"]),
    uses: ["hero"],
  };
  const ferry = entry("ferry-deck", "sample", ["sample", "ferry", "boats"]);
  expect(
    pickPictures([...index, harbour, ferry], { description: "Boat rentals in the harbour" }).hero
      ?.id,
  ).toBe("harbour-boats");
  expect(pickPictures([...index, ferry], { description: "Ferry deck tours" }).hero?.id).not.toBe(
    "ferry-deck",
  );
});

test("the hero's picture is not also a record's sample in the same app (T1055)", () => {
  const harbour = {
    ...entry("harbour-boats", "sample", ["sample", "harbour", "boat"]),
    uses: ["hero"],
  };
  const ferry = entry("ferry-boat", "sample", ["sample", "ferry", "boat"]);
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Harbour Boats }
models:
  Boat:
    fields: { name: string!, photo: picture }
pages:
  boats: { crud: Boat }
`,
  }).ir;
  if (!ir) throw new Error("invalid");
  const picked = pickPictures([...index, harbour, ferry], {
    description: "Boat rentals in the harbour",
    ir,
  });
  expect(picked.hero?.id).toBe("harbour-boats");
  expect(picked.models.Boat?.map((e) => e.id)).toEqual(["ferry-boat"]);
});

test("the models' names and fields count: a marketplace of items gets second-hand samples", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Torget, description: A place to sell things. }
models:
  Item:
    fields: { title: string!, price: money, category: furniture | bicycle | other }
pages:
  items: { crud: Item }
`,
  }).ir;
  if (!ir) throw new Error("invalid");
  const picked = pickPictures(index, {
    description: "a site where people sell things",
    ir,
    count: 2,
  });
  // A model without pictures gets none; this one stores none.
  expect(picked.models).toEqual({});
  const pictured = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Torget, description: A place to sell things. }
models:
  Item:
    fields: { title: string!, photo: picture, category: furniture | bicycle | other }
pages:
  items: { crud: Item }
`,
  }).ir;
  const items = pickPictures(index, {
    description: "a site where people sell things",
    ir: pictured,
  });
  expect(items.models.Item?.map((s) => s.id)).toEqual(["bike-red", "sofa-grey"]);
  // Fewer fit than the slots: a reload still turns them, so each slot shows another (T2344).
  const turned = pickPictures(index, {
    description: "a site where people sell things",
    ir: pictured,
    seed: 1,
  });
  expect(turned.models.Item?.map((s) => s.id)).toEqual(["sofa-grey", "bike-red"]);
});

test("nothing fits: no hero and no samples, deterministically (T3238)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Filings }\nmodels:\n  Filing:\n    fields: { title: string!, scan: picture }\npages:\n  filings: { crud: Filing }\n",
  }).ir;
  const a = pickPictures(index, { description: "Quarterly compliance filings", ir });
  const b = pickPictures(index, { description: "Quarterly compliance filings", ir });
  expect(a.hero).toBeUndefined();
  expect(a.misses.hero).toBe(true);
  expect(a.models).toEqual({ Filing: [] });
  expect(a.misses.models).toEqual(["Filing"]);
  expect(a).toEqual(b);
});

/** The image library's sample pictures as its index lists them (ids and tags, 2026-10-25). */
const library: PictureEntry[] = (JSON.parse(libraryText) as { id: string; tags: string[] }[]).map(
  (e) => entry(e.id, "sample", e.tags),
);

const app = (spec: string, content?: string) => {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  if (!ir) throw new Error("invalid");
  const texts = content
    ? validateContent({ path: "smithable.content.yml", text: content }, ir).content
    : undefined;
  return { ir, ...(texts ? { content: texts } : {}) };
};

const picturedApp = (name: string, model = "Item", description?: string) =>
  app(`smithable: 0.1
app: { name: ${JSON.stringify(name)}${description ? `, description: ${JSON.stringify(description)}` : ""} }
models: { ${model}: { fields: { name: string!, photo: picture } } }
pages: { items: { crud: ${model} } }
`);

// IDs, subjects and usage from the library's 2026-12-25.1 first-build index.
const pictureEntries = (text: string) =>
  (JSON.parse(text) as Pick<PictureEntry, "id" | "kind" | "tags" | "uses">[]).map(
    ({ id, kind, tags, uses }) => ({ ...entry(id, kind, tags), ...(uses ? { uses } : {}) }),
  );
const businessLibrary = pictureEntries(businessLibraryText);

// The held-out briefs from T7179, with fixed draft label answers and a slice of the real index.
test.each(
  JSON.parse(businessSubjectReplayText) as [
    string,
    string,
    string,
    { businessSubject: string },
    (string | null)[],
    (string | null)[],
  ][],
)("%s replays its first-draft label", (name, model, description, answer, before, after) => {
  const index = [...businessLibrary, ...pictureEntries(businessSubjectLibraryText)];
  const inputs = { description, ...picturedApp(name, model) };
  const picks = ({ hero, models }: ReturnType<typeof pickPictures>) => [
    hero?.id ?? null,
    models[model]?.[0]?.id ?? null,
  ];
  expect(picks(pickPictures(index, inputs))).toEqual(before);
  expect(picks(pickPictures(index, { ...inputs, ...answer }))).toEqual(after);
});

test.each([
  "A marketplace where neighbours sell things they no longer need",
  "A marketplace for used things",
  "Sell used things from your home and garden",
])("marketplace pictures with real library tags for %s", (description) => {
  const picked = pickPictures(businessLibrary, { description, ...picturedApp("Second Life") });
  expect(picked.hero?.tags).toContain("second-hand");
  expect(picked.models.Item?.length).toBeGreaterThan(0);
  expect(
    picked.models.Item?.every((picture) =>
      picture.tags.some((tag) => tag.startsWith("second-hand")),
    ),
  ).toBe(true);
});

test("second-hand clothes are still a marketplace subject", () => {
  const picked = pickPictures(businessLibrary, {
    description: "Buy and sell used clothes and books",
    ...picturedApp("Second Life"),
  });
  expect(picked.models.Item?.map(({ id }) => id)).toContain("second-hand-clothes-p1");
});

test.each([
  [
    "Hair by Anna",
    "Treatment",
    "A hairdresser where customers book a haircut",
    "hairdresser-cutting-p",
  ],
  ["Tiger Taxi", "Ride", "A taxi firm where people book a ride", undefined],
])("booking an offering at %s does not retrieve books", (name, model, description, hero) => {
  const picked = pickPictures(businessLibrary, { description, ...picturedApp(name, model) });
  expect(picked.hero?.id).toBe(hero);
  expect(picked.models[model]?.some((entry) => entry.tags.includes("books"))).toBe(false);
});

test("a book mentioned as a noun is still a subject", () => {
  const picked = pickPictures(businessLibrary, {
    description: "A book a month, sent to your door",
  });
  expect(picked.hero?.id).toBe("bookshelf-4-p");
});

test.each([
  ["Used Cars Turku", "We sell used cars", "car"],
  ["Book Nook", "Book Nook is a second-hand bookshop", "bookshop"],
])("%s prefers pictures of the goods it sells", (name, description, tag) => {
  const picked = pickPictures(businessLibrary, { description, ...picturedApp(name) });
  expect(picked.hero?.tags.some((word) => words(word).includes(tag))).toBe(true);
});

test("a photo field does not make traffic as relevant as a repair garage", () => {
  const options = {
    description: "A car repair shop where customers book a time",
    ...picturedApp("Fix It", "Job"),
  };
  expect(eligiblePictures(businessLibrary, options).heroes.good.map(({ id }) => id)).toEqual([
    "hero-garage-b",
  ]);
});

test("a food truck's stops do not get pictures of its meals", () => {
  const picked = pickPictures(businessLibrary, {
    description: "Food truck pickup",
    ...picturedApp("Kiosk", "Stop"),
  });
  expect(picked.hero?.id).toBe("hero-food-truck-evening-p");
  expect(picked.models.Stop).toEqual([]);
});

test.each([
  ["Iron Horse Bicycles", "A bicycle shop called Iron Horse", "market-city-bike-p", "bike-city-b"],
  [
    "Garden Street Dental",
    "A dental clinic on Garden Street with appointments",
    "dental-checkup-b",
    "dental-chair-b",
    "Treatment",
  ],
  ["Sports hall", "A sports hall where teams book times", "running-shoes-p", "room-hall-b"],
  ["Harbour Café", "Weekly specials", "cafe-barista-b", "cafe-cinnamon-buns-p"],
  [
    "Fairweather Painters",
    "A painter's jobs by surface, and the enquiries followed up",
    "service-painting-p",
    undefined,
  ],
])(
  "%s selects relevant pictures from the real library tags",
  (name, description, hero, sample, model = "Item") => {
    const picked = pickPictures(businessLibrary, { description, ...picturedApp(name, model) });
    expect(picked.hero?.id).toBe(hero);
    if (sample) expect(picked.models[model]?.map(({ id }) => id)).toContain(sample);
  },
);

// Replaying these fixtures on the old picker selected hero-name and sample-name for all 20 firms.
test.each([
  ["Rye House", "house", "bakery", "Loaf", "bread"],
  ["Boat House", "boat", "restaurant", "Item", "restaurant"],
  ["Garden Street", "garden", "dental", "Item", "dental"],
  ["Iron Horse", "horse", "bicycles", "Item", "bicycle"],
  ["Blue Bay", "bay", "barber", "Item", "barber"],
  ["Silver Spoon", "spoon", "yoga", "Item", "yoga"],
  ["Clock Tower", "clock", "florist", "Item", "florist"],
  ["Red Anchor", "anchor", "dentist", "Appointment", "dental"],
  ["Wool Lane", "wool", "coffee", "Item", "coffee"],
  ["Paper Moon", "paper", "kayaks", "Item", "kayak"],
  ["Golden Bell", "bell", "cycling", "Item", "bicycle"],
  ["Copper Kettle", "kettle", "ceramics", "Item", "ceramic"],
  ["Cricket Yard", "cricket", "music", "Item", "music"],
  ["Pine Ridge", "pine", "tailor", "Item", "tailor"],
  ["Stone Bridge", "bridge", "books", "Item", "book"],
  ["Glass Orchard", "orchard", "massage", "Item", "massage"],
  ["Velvet Hammer", "hammer", "pencils", "Item", "pencil"],
  ["Cedar Door", "door", "hiking", "Item", "hiking"],
  ["Marble Fox", "marble", "guitars", "Item", "guitar"],
  ["Lighthouse Court", "lighthouse", "tennis", "Item", "tennis"],
])("%s gets pictures of its trade", (name, lure, trade, model, sampleTag) => {
  const description = `A ${trade} catalogue for ${name}`;
  const tradeHero = entry("hero-trade", "hero", [trade === "bakery" ? trade : sampleTag]);
  const tradeSample = entry("sample-trade", "sample", [sampleTag]);
  const entries = [
    tradeHero,
    tradeSample,
    entry("hero-name", "hero", [
      lure,
      name
        .split(" ")
        .find((word) => word.toLowerCase() !== lure)
        ?.toLowerCase() ?? lure,
    ]),
    entry("sample-name", "sample", [lure]),
  ];
  const spec = picturedApp(name, model, description);
  const neutralDescription = description.replace(name, "Northwind");
  const neutral = picturedApp(`Northwind ${sampleTag}`, model, neutralDescription);
  for (const seed of [0, 1, 2]) {
    const picked = pickPictures(entries, { description, seed, ...spec });
    expect(picked.hero).toBe(tradeHero);
    expect(picked.models[model]).toEqual([tradeSample]);
    expect(pickPictures(entries, { description, seed, ...spec, businessSubject: trade }).hero).toBe(
      tradeHero,
    );
    expect(
      pickPictures(entries, { description, seed, ...spec, businessSubject: trade }).models[model],
    ).toEqual([tradeSample]);
    expect(picked).toEqual(
      pickPictures(entries, { description: neutralDescription, seed, ...neutral }),
    );
  }
});

test("the name cannot fill in when the description points to a different picture", () => {
  const house = [entry("home", "hero", ["house"]), entry("door", "sample", ["house"])];
  const bakery = entry("bakery", "hero", ["bakery"]);
  const bread = entry("bread", "sample", ["bread"]);
  const options = { description: "A bakery", ...picturedApp("Rye House") };
  expect(pickPictures([...house, bakery], options).models).toEqual({ Item: [] });
  expect(
    pickPictures([...house, bread], { ...options, description: "Fresh loaves" }).hero,
  ).toBeUndefined();
  expect(pickPictures(house, options).hero).toBeUndefined();
});

test("samples try the model, then description, then the app name", () => {
  const home = entry("home", "sample", ["house"]);
  const bread = entry("bread", "sample", ["bread"]);
  const pie = entry("pie", "sample", ["bakery", "pie"]);
  const entries = [home, bread, pie];
  const name = "Rye House";
  expect(
    pickPictures(entries, { description: "A bakery", ...picturedApp(name, "Loaf") }).models.Loaf,
  ).toEqual([bread]);
  expect(
    pickPictures(entries, { description: "A bakery", ...picturedApp(name) }).models.Item,
  ).toEqual([pie]);
  expect(
    pickPictures(entries, { description: "Weekly specials", ...picturedApp(name) }).models.Item,
  ).toEqual([home]);
});

test("a picture two models get through different tags says both reasons, in either order (T2353)", () => {
  const quay = entry("quay-lunch", "sample", ["sample", "canoe", "lantern", "harbour", "indoor"]);
  const models = [
    "  Trip:\n    description: A day in a canoe\n    fields: { name: string!, photo: picture }",
    "  Evening:\n    description: Dinner by lantern\n    fields: { name: string!, photo: picture }",
  ];
  for (const order of [models, [...models].reverse()]) {
    const { ir } = app(
      `smithable: 0.1\napp: { name: Nordvik }\nmodels:\n${order.join("\n")}\npages:\n  trips: { crud: Trip }\n`,
    );
    const picked = pickPictures([quay], { description: "Outings for guests", ir });
    expect(picked.models).toEqual({ Trip: [quay], Evening: [quay] });
    expect(picked.why).toEqual({ "quay-lunch": ["canoe", "lantern"] });
  }
});

test("each model's samples follow its own subject: dishes for a bistro, nothing off topic for a padel club", () => {
  // The bistro: "book a table" and "cooking classes" in the description drew books and a yoga class.
  const bistro = app(
    `smithable: 0.1
app: { name: Le Petit Zinc, description: A bistro in Bayonne. }
models:
  Dish:
    fields: { name: string!, price: money, photo: picture, course: starter | main | dessert }
  Booking:
    fields: { name: string!, guests: int! }
pages:
  dishes: { crud: Dish }
`,
    "smithableContent: 0.1\nlanguage: fr\nmodels:\n  Dish:\n    label: Plat\n",
  );
  const dishes = pickPictures(library, {
    description:
      "A bistro where guests book a table, see the dishes of the day and join cooking classes",
    ...bistro,
  }).models.Dish?.map((e) => e.id);
  expect(dishes?.length).toBeGreaterThan(3);
  for (const id of dishes ?? []) expect(id).toMatch(/^food-/);
  // The padel club: a court type is no bicycle, dumbbell or yoga mat. Nothing fits: none.
  const padel = app(`smithable: 0.1
app: { name: Pasio Padel Club, description: Padel courts to book in Bayonne. }
models:
  CourtType:
    fields: { name: string!, price: money, photo: picture, players: doubles | singles | kids }
pages:
  courts: { crud: CourtType }
`);
  expect(
    pickPictures(library, {
      description:
        "A padel club with seven panoramic courts, sports bar, racket rental and classes",
      ...padel,
    }).models,
  ).toEqual({ CourtType: [] });
  // An app named after its subject lends it to a model whose own words name none.
  const cafe = app(`smithable: 0.1
app: { name: Harbour Cafe }
models:
  Special:
    fields: { name: string!, photo: picture }
pages:
  specials: { crud: Special }
`);
  const specials = pickPictures(library, { description: "Our weekly specials", ...cafe }).models
    .Special;
  expect(specials?.length).toBeGreaterThan(0);
  for (const e of specials ?? []) expect(e.tags).toContain("cafe");
});

test("a starter's tag and a model's name do not make a subject; what the person wrote does", () => {
  const heroes: PictureEntry[] = [
    entry("fitness-yoga-class", "hero", ["hero", "yoga", "fitness", "starter-booking"]),
    entry("hero-conference", "hero", ["hero", "conference", "talk", "speaker", "event"]),
    entry("hero-salon", "hero", ["hero", "salon", "hair", "hairdresser"]),
    entry("hero-library", "hero", ["hero", "library", "book", "reading"]),
    entry("hero-workshop", "hero", ["hero", "workshop", "tool", "diy"]),
    entry("hero-abstract-calm", "hero", ["hero", "abstract", "calm"]),
  ];
  const booking = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: App }\nmodels:\n  Session:\n    fields: { title: string! }\n  Booking:\n    fields: { session: Session! }\npages:\n  sessions: { crud: Session }\n",
  }).ir;
  // A Booking model is not a yoga studio.
  expect(
    pickPictures(heroes, { description: "Event registration for a conference", ir: booking }).hero
      ?.id,
  ).toBe("hero-conference");
  expect(
    pickPictures(heroes, { description: "Bokning för min frisörsalong, a hair salon", ir: booking })
      .hero?.id,
  ).toBe("hero-salon");
  // Nothing the description says fits: none, not the starter's and not a calm stand-in.
  expect(
    pickPictures(heroes, { description: "Appointments for my dental practice", ir: booking }).hero,
  ).toBeUndefined();
  // "A tool library … tools" is about tools.
  expect(
    pickPictures(heroes, {
      description: "A tool library where neighbors lend each other tools",
    }).hero?.id,
  ).toBe("hero-workshop");
  // A yoga studio still gets the yoga class.
  expect(
    pickPictures(heroes, { description: "A booking site for a yoga studio", ir: booking }).hero?.id,
  ).toBe("fitness-yoga-class");
});

test("among heroes that fit as well, the description and the app's name choose: variety, the same app always the same", () => {
  const heroes: PictureEntry[] = [
    entry("fitness-yoga-class", "hero", ["hero", "yoga", "studio", "class", "fitness"]),
    entry("hero-yoga-studio", "hero", ["hero", "studio", "yoga", "fitness", "calm"]),
    entry("hero-music", "hero", ["hero", "music", "studio"]),
    entry("hero-library", "hero", ["hero", "library", "book"]),
    entry("hero-workshop", "hero", ["hero", "workshop", "tool"]),
    entry("hero-abstract-calm-b", "hero", ["hero", "abstract", "calm"]),
  ];
  const named = (name: string) =>
    validateSpec({ path: "smithable.yml", text: `smithable: 0.1\napp: { name: ${name} }\n` }).ir;
  const pick = (description: string, name: string) =>
    pickPictures(heroes, { description, ir: named(name) }).hero?.id;
  const yoga = "A booking site for a yoga studio";
  const picked = new Set(
    ["Stillwater", "Sol Yoga", "Lotus", "Breathe", "Flow", "Om", "Asana", "Prana"].map((n) =>
      pick(yoga, n),
    ),
  );
  // Both yoga pictures come up, and never the music studio, which only shares "studio".
  expect([...picked].sort()).toEqual(["fitness-yoga-class", "hero-yoga-studio"]);
  expect(pick(yoga, "Stillwater")).toBe(pick(yoga, "Stillwater"));
  // "A tool library … tools" says tools twice: the books are not as good a choice, whatever the name.
  for (const name of ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"])
    expect(pick("A tool library where neighbors lend each other tools", name)).toBe(
      "hero-workshop",
    );
  // A tag ending in "s" is met by the same word: "status", "tools".
  const plural = [
    entry("hero-office", "hero", ["hero", "office", "status", "incidents"]),
    entry("hero-shed", "hero", ["hero", "tools"]),
    entry("hero-abstract-calm-b", "hero", ["hero", "abstract", "calm"]),
  ];
  expect(pickPictures(plural, { description: "A status page for our API" }).hero?.id).toBe(
    "hero-office",
  );
  expect(pickPictures(plural, { description: "Lend a tool to a neighbor" }).hero?.id).toBe(
    "hero-shed",
  );
  // Nothing fits: none, whatever an entry is called or tagged.
  expect(pick("Quarterly compliance filings", "Alpha")).toBeUndefined();
});

const marks: PictureEntry[] = [
  entry("logo-cup", "logo", ["logo", "mark", "cafe", "coffee"]),
  entry("logo-bean", "logo", ["logo", "mark", "cafe", "coffee"]),
  entry("logo-lotus", "logo", ["logo", "mark", "starter-booking", "yoga"]),
  entry("logo-leaf", "logo", ["logo", "mark", "abstract", "garden", "nature"]),
  entry("logo-wave", "logo", ["logo", "mark", "abstract", "sea"]),
  entry("logo-star", "logo", ["logo", "mark", "abstract", "bold"]),
];

test("a mark that fits wins, and a description no mark fits gets none (app-logo.md §4)", () => {
  expect(pickPictures(marks, { description: "A yoga studio's classes" }).logo?.id).toBe(
    "logo-lotus",
  );
  expect(pickPictures(marks, { description: "Our garden club's plots" }).logo?.id).toBe(
    "logo-leaf",
  );
  // The wordmark and tile are its identity: no abstract mark by the hash (2026-11-20).
  const none = pickPictures(marks, { description: "Quarterly compliance filings" });
  expect(none.logo).toBeUndefined();
  expect(none.misses.logo).toBe(true);
  expect(pickPictures(index, { description: "A café" }).logo).toBeUndefined();
  // A starter's monogram is its own name's letter: never another app's mark.
  const monogram = entry("logo-mono-northwind-c", "logo", ["logo", "monogram", "monogram-status"]);
  expect(pickPictures([monogram, ...marks], { description: "A status page" }).logo?.id).not.toBe(
    monogram.id,
  );
});

test("the same input the same mark; two cafés can get two marks, independent of the hero's choice", () => {
  const cafe = (description: string) => pickPictures(marks, { description }).logo?.id as string;
  expect(cafe("A café by the harbour")).toBe(cafe("A café by the harbour"));
  const descriptions = Array.from({ length: 12 }, (_, i) => `Café number ${i} and its menu`);
  const chosen = new Set(descriptions.map(cafe));
  expect(chosen).toEqual(new Set(["logo-cup", "logo-bean"]));
  // Salted: the mark's pick among two is not the hero's pick among two.
  const both = [...index, entry("hero-cafe-b", "hero", ["hero", "cafe", "coffee"]), ...marks];
  const pairs = descriptions.map((description) => {
    const p = pickPictures(both, { description });
    return `${p.hero?.id === "hero-cafe"}/${p.logo?.id === "logo-cup"}`;
  });
  expect(new Set(pairs).size).toBe(4);
});

test("says what no picture fitted", () => {
  const library: PictureEntry[] = [
    { id: "hero-abstract-calm", kind: "hero", url: "h", alt: "", tags: ["abstract"] },
    { id: "hero-yoga", kind: "hero", url: "y", alt: "", tags: ["yoga"] },
    { id: "mark-yoga", kind: "logo", url: "m", alt: "", tags: ["yoga"] },
    { id: "mark-abstract", kind: "logo", url: "a", alt: "", tags: ["abstract"] },
  ];
  const fits = pickPictures(library, { description: "A yoga studio's yoga classes" });
  expect(fits.misses).toEqual({ hero: false, logo: false, models: [] });
  const none = pickPictures(library, { description: "Quarterly compliance filings" });
  expect(none.misses).toMatchObject({ hero: true, logo: true });
  expect(none.hero).toBeUndefined();
});

test("each pick says which of its tags the app's words said (T2340)", () => {
  const yoga = pickPictures(index, {
    description: "A yoga studio in Mariehamn with a class schedule",
  });
  expect(yoga.why?.["hero-yoga-studio"]).toEqual(["yoga", "studio"]);
});

test("a reload's seed steps to another picture that fits; none or 0 picks as before (T2344)", () => {
  const description = "A yoga studio in Mariehamn with a class schedule";
  const first = pickPictures(index, { description });
  expect(pickPictures(index, { description, seed: 0 })).toEqual(first);
  // The only yoga hero keeps its place through reloads.
  const seen = [1, 2, 3].map((seed) => pickPictures(index, { description, seed }).hero?.id);
  expect(seen).toEqual([first.hero?.id, first.hero?.id, first.hero?.id]);
  expect(pickPictures(index, { description, seed: 1 })).toEqual(
    pickPictures(index, { description, seed: 1 }),
  );
});

test("a reload passes the tied best heroes, then reaches the others that fit (T2390)", () => {
  const tied = [
    entry("hero-yoga-a", "hero", ["yoga", "studio"]),
    entry("hero-yoga-b", "hero", ["yoga", "studio"]),
    entry("hero-yoga-class", "hero", ["yoga"]),
  ];
  const description = "A yoga studio";
  const seen = [0, 1, 2, 3].map((seed) => pickPictures(tied, { description, seed }).hero?.id);
  // Whichever tied one comes first, the other tied one is next, before the lower-ranked one.
  expect(new Set(seen.slice(0, 2))).toEqual(new Set(["hero-yoga-a", "hero-yoga-b"]));
  expect(seen[2]).toBe("hero-yoga-class");
  expect(seen[3]).toBe(seen[0]);
});

test("hero eligibility includes both tied choices before the draw, never an unrelated subject", () => {
  const a = entry("a", "hero", ["canoe"]);
  const b = entry("b", "hero", ["canoe"]);
  const index = [a, b, entry("c", "hero", ["clock"])];
  const options = { description: "Canoe rentals" };
  const eligible = eligiblePictures(index, options).heroes.good;
  expect(eligible.map((e) => e.id).sort()).toEqual(["a", "b"]);
  const first = pickPictures(index, options).hero;
  expect(eligible).toContain(first);
  expect(pickPictures(index, options).hero).toBe(first);
  expect(eligiblePictures(index, { description: "Kayaks" }).heroes.good).toEqual([]);
});

// T7338: a bakery's bread was shown as a bouquet and a case of spanners.
const stall: PictureEntry[] = [
  { ...entry("bouquet", "sample", ["sample", "product", "bouquet"]), alt: "A wrapped bouquet" },
  { ...entry("spanners", "sample", ["sample", "product", "tools"]), alt: "A case of spanners" },
  { ...entry("rye", "sample", ["sample", "food", "bread", "rye"]), alt: "Dark rye bread" },
  { ...entry("rolls", "sample", ["sample", "bread", "rolls", "buns"]), alt: "White bread rolls" },
  { ...entry("cinnamon", "sample", ["sample", "bakery", "buns"]), alt: "A tray of cinnamon buns" },
  { ...entry("haircut", "sample", ["sample", "hair", "salon"]), alt: "A short haircut" },
];

const stallApp = (description: string, fields: string, records: string[][]) => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Kringlan, description: ${description} }
models:
  Product:
    fields: { name: string!, ${fields}picture: picture }
pages:
  products: { crud: Product }
`,
  }).ir;
  if (!ir) throw new Error("invalid");
  return pickPictures(stall, { description, ir, records: { Product: records } });
};

test("each record's own words choose its picture among the trade's; else none (T7338)", () => {
  const picked = stallApp("Ordering bread and buns from a bakery.", "price: money, ", [
    ["Dark Rye", "bread", ""],
    ["Cinnamon Buns", "buns", ""],
    ["Princess Cake", "cakes", ""],
  ]);
  expect(picked.records?.Product?.map((e) => e?.id)).toEqual(["rye", "cinnamon", undefined]);
  expect(picked.models.Product?.map((e) => e.id)).toEqual(["rye", "cinnamon"]);
  // "product" alone decides nothing: no bouquet and no spanners for what a bakery sells.
  const plain = stallApp("A shop's products.", "price: money, ", [["Kringle", "", ""]]);
  expect(plain.models.Product).toEqual([]);
});

test("a record that names no picture gets none, not one of the trade's by its place", () => {
  const picked = stallApp("A hair salon.", "price: money, ", [["Beard Trim", "", ""]]);
  expect(picked.records?.Product).toEqual([undefined]);
});

test("a mark is the trade's, not what a sentence about oneself names (T7338)", () => {
  const marks = [
    entry("logo-drop", "logo", ["logo", "water", "plumbing"]),
    entry("logo-laptop", "logo", ["logo", "computer", "laptop"]),
  ];
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Lindqvist, description: A plumbing firm's website. }
models: { Enquiry: { fields: { name: string! } } }
pages: { enquiries: { crud: Enquiry } }
`,
  }).ir;
  if (!ir) throw new Error("invalid");
  for (let n = 0; n < 4; n++) {
    const description = `We are plumbers ${n} and I am not good with computers.`;
    expect(pickPictures(marks, { description, ir }).logo?.id).toBe("logo-drop");
  }
});
