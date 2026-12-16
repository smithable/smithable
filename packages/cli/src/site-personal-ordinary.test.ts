import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { extractImageContexts } from "./image-context.js";
import { extractSiteFacts } from "./site-facts.js";
import {
  parseSitePersonalMap,
  projectSitePersonal,
  replaceSitePersonalText,
  type SitePersonalMap,
} from "./site-personal.js";
import { ordinaryWords } from "./site-personal-ordinary.js";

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

test("labels of the site's own ordinary words are no people (T3668)", () => {
  const { names, text } = read(["Class Booking Discounts", "Theory Test"]);
  expect(names).toEqual([]);
  for (const value of ["Booking", "Theory Test", "playwright test", "Class", "Bookings"])
    expect(text(value)).toBe(value);
  // Without the sentences there is no evidence, and the labels stay masked as before.
  expect(read(["Class Booking Discounts", "Theory Test"], "Learn with us.").names).toEqual(
    expect.arrayContaining(["Class Booking Discounts", "Theory Test"]),
  );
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

test("first names that are words, and names written in lowercase, are no evidence", () => {
  const nature =
    "We sell a rose and a lily. The hill has a stone, and joy will last. En sten och ett berg.";
  for (const name of ["Rose Hill", "Joy Stone", "Will Hill", "Sten Berg"])
    expect(read([name], nature).names, name).toContain(name);
  // Written together in lowercase, or in a text without any capitals, they prove nothing.
  expect(ordinaryWords(["Anna Berglund"], ["Ask for anna berglund at the desk."])).toEqual(
    new Set(),
  );
  expect(ordinaryWords(["Anna Berglund"], ["anna teaches here. ask berglund"])).toEqual(new Set());
  expect(
    ordinaryWords(["Anna Berglund"], ["See /anna/berglund.html, @anna or anna@berglund.example."]),
  ).toEqual(new Set());
  expect(ordinaryWords(["Theory Test"], ["Take a theory lesson, then your test."])).toEqual(
    new Set(["theory", "test"]),
  );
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
  for (const word of ["Car", "a b", "<b>", ""])
    expect(() => parseSitePersonalMap({ ...first, ordinary: [word] }), word).toThrow();
});
