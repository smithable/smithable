import { createHash } from "node:crypto";
import type { Provider } from "@smithable/ai";
import { expect, test } from "vitest";
import { extractImageContexts } from "./image-context.js";
import { extractSiteFacts } from "./site-facts.js";
import {
  parseSitePersonalMap,
  projectSitePersonal,
  replaceSitePersonalText,
  type SitePersonalMap,
} from "./site-personal.js";
import { allNoNames, ordinaryWords } from "./site-personal-ordinary.js";
import { websitePrivateProviders } from "./website-providers.js";

const url = "https://school.example/";
const prose =
  "Learn with us. Every class is one to one, and a booking takes a minute. We give discounts on " +
  "block bookings. Revise the theory first, then take a test near the car park. Our prices include the car.";
/** The names found on a page with these picture labels, this text and this extra markup. */
function read(labels: string[], text = prose, extra = "", personalMap?: SitePersonalMap) {
  const html =
    `<script type="application/ld+json">${JSON.stringify({ "@type": "LocalBusiness", name: "Corner Driving School", url })}</script>` +
    '<meta property="og:site_name" content="Corner Driving School">' +
    labels.map((alt, i) => `<img src="/${i}.jpg" alt="${alt}">`).join("") +
    `${extra}<p>${text}</p>`;
  const input = {
    facts: extractSiteFacts(html, url),
    images: extractImageContexts(html, url, "p1"),
    sourceCorpus: {
      version: 1 as const,
      pages: [{ id: "p1", text, sha256: createHash("sha256").update(text).digest("hex") }],
    },
    pages: [{ id: "p1", url, html }],
  };
  const { personalMap: map, model } = projectSitePersonal(
    input,
    personalMap ? { personalMap } : {},
  );
  const names = map.entries.filter((entry) => entry.kind === "name").map((e) => e.original);
  return { map, model, names, text: (value: string) => replaceSitePersonalText(value, map) };
}

test("labels of service and menu words are no people (T3668)", () => {
  const { names, text } = read(["Class Booking Discounts", "Theory Test"]);
  expect(names).toEqual([]);
  for (const value of ["Booking", "Theory Test", "playwright test", "Class", "Bookings"])
    expect(text(value)).toBe(value);
  // It is the words, not how the site writes: the same with no sentences at all.
  expect(read(["Class Booking Discounts", "Theory Test"], "Learn with us.").names).toEqual([]);
});

test("a genuine person in a label stays one, whole and alone (T3668)", () => {
  const { names, text } = read(["Theory Test", "Anna Berglund", "Anna Berglund in the car"]);
  expect(names).toEqual(expect.arrayContaining(["Anna Berglund", "Anna", "Berglund"]));
  for (const value of ["Anna", "ask anna.", "Berglund teaches", "ANNA BERGLUND"])
    expect(text(value)).not.toBe(value);
  expect(text("Theory Test")).toBe("Theory Test");
});

test("a phrase with one unproven word stays masked; its proven words need a person's context", () => {
  const { map, names, text } = read(["Romford Car Booking", "Anna Car"]);
  expect(names).toEqual(expect.arrayContaining(["Romford Car Booking", "Anna Car"]));
  expect(map.ordinary).toEqual(["booking", "car"]);
  for (const value of ["Booking", "a car", "Car"]) expect(text(value)).toBe(value);
  for (const value of ["Anna Car", "Romford Car Booking", "Romford", "Anna", "Thanks Car!"])
    expect(text(value)).not.toBe(value);
  expect(replaceSitePersonalText("Car", map, { context: "name" })).not.toBe("Car");
});

test("evidence of a person outweighs ordinary words, in every place it is given", () => {
  const person = (extra: string, text = prose) => read(["Theory Test"], text, extra).names;
  const structured = `<script type="application/ld+json">${JSON.stringify({ "@type": "Person", name: "Theory Test" })}</script>`;
  for (const [what, names] of Object.entries({
    structured: person(structured),
    staff: person('<div class="staff">Theory Test</div>'),
    meet: person("", `${prose} Meet Theory Test on Monday.`),
    title: person("", `${prose} Ask Dr. Theory Test.`),
    role: person("", `${prose} Your instructor Theory Test drives.`),
    after: person("", `${prose} Theory Test, our founder, drives.`),
    "label's role": read(["Instructor Theory Test"]).names,
    "role at the end": read(["Theory Test Instructor"]).names,
  }))
    expect(names, what).toContain("Theory Test");
  // The words are then the person's, alone too, whatever another label holds.
  const { map, text } = read(["Theory Booking"], `${prose} Meet Theory Test on Monday.`);
  expect(map.ordinary).not.toContain("theory");
  expect(text("Theory")).not.toBe("Theory");
});

test("a role in a menu's run of capitals proves nobody; a person in the menu stays one", () => {
  const menu =
    "Home Prices Instructor Class Theory Booking Discounts Contact Car Test Instructor Anna Berglund Prices";
  const { names, text } = read([], `${menu}. ${prose}`);
  for (const value of ["Booking", "Theory", "Car", "Test"]) expect(text(value)).toBe(value);
  expect(names.some((name) => name.includes("Anna Berglund"))).toBe(true);
  for (const value of ["Anna", "Berglund"]) expect(text(value)).not.toBe(value);
  // Nor does one in a heading, though a person there is found.
  const heading = read(
    [],
    `Driver Instructor Theory Booking Test. Ask Instructor Anna Berglund. ${prose}`,
  );
  expect(heading.text("Booking")).toBe("Booking");
  expect(heading.names).toContain("Anna Berglund");
  // The same words after a role in a sentence are still a person's.
  expect(read([], `${prose} Ask Instructor Theory Test about it.`).names).toContain("Theory Test");
});

test("a name whose words the site uses as ordinary ones stays a person's, whole and alone", () => {
  const prose =
    "A gale blows from the west. Revise theory for your test. We sell a rose by the hill, and joy will last.";
  const wests = ["Ask Instructor Gale West.", "Contact Gale West", "Ask West.", "Nothing more."];
  for (const end of wests) {
    const { map, model, names } = read(
      ["Gale West", "Anna West", "Theory Test"],
      `${prose} ${end}`,
    );
    expect(names, end).toEqual(expect.arrayContaining(["Gale West", "Anna West"]));
    expect(map.ordinary, end).toEqual(["test", "theory"]);
    expect(JSON.stringify({ ...model, facts: undefined }), end).not.toMatch(/Gale|West|Anna/);
    for (const context of ["text", "name"] as const)
      for (const value of ["Gale West", "Ask West.", "Gale", "Anna West", "west"])
        expect(replaceSitePersonalText(value, map, { context }), `${end} ${value}`).not.toBe(value);
    for (const value of ["Theory Test", "Test"])
      expect(replaceSitePersonalText(value, map), end).toBe(value);
  }
  for (const name of ["Rose Hill", "Joy Stone", "Will Hill", "Sten Berg", "Sky Baker"])
    expect(read([name], `${prose} The sky is blue, the baker is in.`).names, name).toContain(name);
});

test("a label's person does not come back through a model's answer or its repair", async () => {
  const { map } = read(["Gale West", "Theory Test"], "A gale blows from the west. Ask West.");
  const operations = [
    { op: "addModel", args: { model: "TheoryTest", fields: { note: "string" } } },
    { op: "setText", args: { path: ["pages", "home", "title"], text: "Theory Test with West" } },
    { op: "addAction", args: { action: "a", on: "TheoryTest", set: { note: "gale" } } },
  ];
  const sent: string[] = [];
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async (request) => {
      sent.push(request.user);
      return {
        text: JSON.stringify({ operations }),
        model: "fixture",
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  };
  const [wrapped] = websitePrivateProviders([provider], map);
  const first = await wrapped?.complete({ system: "", user: "A site of Gale West", schema: {} });
  const answer = JSON.parse(first?.text ?? "null");
  expect(answer.operations[0]).toEqual(operations[0]);
  expect(answer.operations[1].args.text).toMatch(/^Theory Test with /);
  await wrapped?.complete({ system: "", user: `Applied so far: ${first?.text}`, schema: {} });
  expect(`${first?.text} ${sent.join(" ")}`).not.toMatch(/gale|west/i);
});

test("words that are also names are not on the list", () => {
  const people =
    "Amber Baker Banks Bell Bill Bishop Block Book Brooks Card Case Church Cook Day Deal Driver Field Gale Gift " +
    "Grace Guest Hall Hill Hope House Joy June King Lane Law Major Mark Mason May Miller Page Park Penny Pool " +
    "Porter Post Price Read Rich Rose Sessions Short Summer Taylor Town Trainer Wall Ward West Will Winter Young " +
    "Berg Dahl Dag Liv Sten Stig Toivo Onni Satu Meri";
  for (const word of people.split(" ")) expect(allNoNames(word), word).toBe(false);
  expect(allNoNames("Theory Test")).toBe(true);
  expect(allNoNames("Theory Test West")).toBe(false);
  expect(ordinaryWords(["Theory Test West", "Booking Line"], ["Anna Test"])).toEqual([
    "theory",
    "booking",
  ]);
});

test("a saved map keeps its proven words until a person's name holds one", () => {
  const first = read(["Romford Car Booking"]).map;
  expect(parseSitePersonalMap(JSON.parse(JSON.stringify(first))).ordinary).toEqual(first.ordinary);
  const again = read(["Romford Car Booking"], prose, "", first);
  expect(again.map.ordinary).toEqual(["booking", "car"]);
  const person = read(["Romford Car Booking"], `${prose} Meet Anna Car.`, "", first);
  expect(person.map.ordinary).toEqual(["booking"]);
  expect(person.text("Car")).not.toBe("Car");
  // A map saved before this says nothing of its names: they count as people's.
  const { ordinary: _, ...old } = first;
  expect(read(["Romford Car Booking"], prose, "", old).map.ordinary).toEqual([]);
  for (const word of ["Car", "west", "a b", "<b>", ""])
    expect(() => parseSitePersonalMap({ ...first, ordinary: [word] }), word).toThrow();
});
