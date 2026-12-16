import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import type { Provider } from "@smithable/ai";
import { expect, test } from "vitest";
import { cardFiles } from "./card.js";
import { extractImageContexts } from "./image-context.js";
import { templateKitRevision } from "./maintenance.js";
import { extractSiteFacts } from "./site-facts.js";
import {
  parseSitePersonalMap,
  projectSitePersonal,
  replaceSitePersonalText,
  type SitePersonalMap,
} from "./site-personal.js";
import { isServicePhrase } from "./site-personal-service.js";
import { STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";
import { loadSpec } from "./validate.js";
import { VERSION } from "./version.js";
import type { WebsiteContext } from "./website-context.js";
import {
  replaceWebsitePersonalArtifacts,
  replaceWebsitePersonalFiles,
} from "./website-generation.js";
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

test("a label that is no clear service phrase stays masked with every word of it", () => {
  // "Register" is a last name, and stays Anna's when another label is of the same trade.
  const labels = ["Anna Register", "Romford Car Booking", "Theory Test", "Booking Register"];
  const { map, model, names, text } = read(labels, `${prose} Ask Register.`);
  expect(names).toEqual(
    expect.arrayContaining(["Anna Register", "Romford Car Booking", "Booking Register"]),
  );
  expect(JSON.stringify({ ...model, facts: undefined })).not.toMatch(/Register|Romford|Anna/);
  for (const value of ["Ask Register.", "Register", "Booking", "Car", "Romford", "Anna"])
    for (const context of ["text", "name"] as const)
      expect(replaceSitePersonalText(value, map, { context }), value).not.toBe(value);
  expect(text("Theory Test")).toBe("Theory Test");
  // A saved map's names stay masked, though the site no longer shows them.
  const saved = parseSitePersonalMap(JSON.parse(JSON.stringify(map)));
  const again = read(["Class Booking Discounts"], prose, "", saved);
  for (const value of ["Ask Register.", "Booking", "Car"])
    expect(again.text(value), value).not.toBe(value);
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
    "sentence's end": person("", `${prose} Ask Instructor Theory Test.`),
    "text's end": person("", `${prose} Ask Instructor Theory Test`),
    "occupation, sentence's end": person("", `${prose} Ask Driving Instructor Theory Test.`),
    "after many capitals": person("", "Book Now With Our Best Driving Instructor Theory Test."),
    quoted: person("", `${prose} "Ask Instructor Theory Test".`),
    Swedish: person("", `${prose} Fråga ägare Theory Test om det.`),
    Finnish: person("", `${prose} Theory Test, yrittäjä, ajaa.`),
  }))
    expect(names, what).toContain("Theory Test");
  // The words are then the person's, alone too, whatever another label holds.
  const { map, text } = read(
    ["Theory Booking", "Theory Lessons"],
    `${prose} Meet Theory Test on Monday.`,
  );
  expect(map.entries.map((entry) => entry.original)).toContain("Theory");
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
    `Driver Instructor Theory Booking Test • Ask Instructor Anna Berglund. ${prose}`,
  );
  expect(heading.text("Booking")).toBe("Booking");
  expect(heading.names).toContain("Anna Berglund");
  // Nor one that a colon ends, while a name after the same words is a person's.
  const line = (name: string) =>
    read([], `Driver Instructor ${name}: call us. ${prose}`).names.some((n) => n.includes(name));
  expect(line("Training Booking Line")).toBe(false);
  for (const name of ["Anna Berglund", "Lorry Register"]) expect(line(name), name).toBe(true);
  // The same words after a role in a sentence are still a person's.
  expect(read([], `${prose} Ask Instructor Theory Test about it.`).names).toContain("Theory Test");
});

test("a name whose words the site also uses in its sentences stays a person's, whole and alone", () => {
  const prose =
    "A gale blows from the west. Revise theory for your test. We sell a rose by the hill, and joy will last.";
  const wests = ["Ask Instructor Gale West.", "Contact Gale West", "Ask West.", "Nothing more."];
  for (const end of wests) {
    const { map, model, names } = read(
      ["Gale West", "Anna West", "Theory Test"],
      `${prose} ${end}`,
    );
    expect(names, end).toEqual(expect.arrayContaining(["Gale West", "Anna West"]));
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

test.each([
  { label: "Gale West", last: "West", text: "A gale blows from the west. Ask West." },
  { label: "Anna Register", last: "Register", text: "Register today. Ask Register." },
  { label: "Lorry Register", last: "Register", text: "Ask Instructor Lorry Register." },
  { label: "Anna Instructor Stone", last: "Instructor", text: "Ask Instructor. Ask Stone." },
])("$label does not come back through a model's answer or its repair", async (person) => {
  const { map, model } = read([person.label, "Theory Test", "Booking Lessons"], person.text);
  const told = new RegExp(person.label.replaceAll(" ", "|"), "i");
  expect(JSON.stringify({ ...model, facts: undefined })).not.toMatch(told);
  for (const context of ["text", "name"] as const)
    for (const value of [person.label, ...person.label.split(" "), `Ask ${person.last}.`])
      expect(replaceSitePersonalText(value, map, { context }), value).not.toBe(value);
  const operations = [
    { op: "addModel", args: { model: "TheoryTest", fields: { note: "string" } } },
    {
      op: "setText",
      args: { path: ["pages", "home", "title"], text: `Theory Test with ${person.last}` },
    },
    { op: "addAction", args: { action: "a", on: "TheoryTest", set: { note: person.last } } },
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
  const first = await wrapped?.complete({
    system: "",
    user: `A site of ${person.label}`,
    schema: {},
  });
  const answer = JSON.parse(first?.text ?? "null");
  expect(answer.operations[0]).toEqual(operations[0]);
  expect(answer.operations[1].args.text).toMatch(/^Theory Test with /);
  await wrapped?.complete({ system: "", user: `Applied so far: ${first?.text}`, schema: {} });
  expect(`${first?.text} ${sent.join(" ")}`).not.toMatch(told);
});

test("an occupation's training is a service; its role word in any other phrase is a name's", () => {
  const training = "Driver Instructor Training";
  const free = read([training], `${prose} Become a driving instructor.`, `<h2>${training}</h2>`);
  expect(free.names).toEqual([]);
  expect(free.text("Instructor")).toBe("Instructor");
  for (const phrase of ["Driving Instructor Courses", "Our Fitness Instructor Training"])
    expect(isServicePhrase(phrase), phrase).toBe(true);
  for (const label of [
    "Anna Instructor Stone",
    "Anna Instructor Training",
    "Driver Instructor Stone",
    "Driver Instructor Anna Berglund",
    "Driver Training Instructor Stone",
    "Driver Instructor Training Stone",
    "Driver Doctor Training",
  ])
    expect(isServicePhrase(label), label).toBe(false);
  // A person with the role inside their name keeps it theirs beside the service, alone and saved.
  const { map, model } = read([training, "Anna Instructor Stone"], "Ask Instructor. Ask Stone.");
  expect(JSON.stringify({ ...model, facts: undefined })).not.toMatch(/Instructor\.|Anna|Stone/);
  const saved = parseSitePersonalMap(JSON.parse(JSON.stringify(map)));
  for (const held of [map, read([training], prose, "", saved).map])
    for (const context of ["text", "name"] as const)
      for (const value of ["Anna Instructor Stone", "Ask Instructor.", "Instructor", "Stone"])
        expect(replaceSitePersonalText(value, held, { context }), value).not.toBe(value);
  // Signs of a person outweigh the phrase.
  const person = `<script type="application/ld+json">${JSON.stringify({ "@type": "Person", name: training })}</script>`;
  for (const found of [
    read([training], prose, person),
    read([training], prose, `<div class="staff">${training}</div>`),
    read([training], `${prose} Meet ${training} on Monday.`),
  ])
    expect(found.names).toContain(training);
});

test("the booking starter passes the last check beside an instructor's training, and not beside a person Instructor", () => {
  const said = (labels: string[]) => {
    const dir = tempDir("website-starter-");
    const write = (files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), text);
      }
    };
    const context = {
      contentMode: "sample",
      personal: { version: 1, counts: { name: 1, email: 0, phone: 0, address: 0, identity: 0 } },
      personalMap: read(labels).map,
    } as unknown as WebsiteContext;
    write(replaceWebsitePersonalFiles(STARTERS.booking as Record<string, string>, context));
    mkdirSync(join(dir, "public"), { recursive: true });
    const io = { out() {}, err() {} };
    const { ir, auth, content, ux } = loadSpec(dir, io);
    if (!ir || !auth) throw new Error("starter spec invalid");
    const app = generateApp(ir, {
      smithableVersion: VERSION,
      kitRevision: templateKitRevision,
      auth,
      cardFiles: cardFiles(dir, content ?? {}),
      ...(content ? { content } : {}),
      ...(ux ? { ux } : {}),
    });
    write(Object.fromEntries(app.map((file) => [file.path, file.content])));
    try {
      replaceWebsitePersonalArtifacts(dir, context, true);
      return "passes";
    } catch (error) {
      return (error as Error).message;
    }
  };
  expect(said(["Driver Instructor Training", "Theory Test", "Anna Berglund"])).toBe("passes");
  expect(said(["Anna Instructor Stone"])).toContain("source contact details");
}, 60_000);

test("only a phrase built as a service's name is one", () => {
  for (const phrase of [
    "Theory Test",
    "Class Booking Discounts",
    "Block Booking Discounts",
    "Training Booking Line",
    "Intensive Driving Courses",
    "Your Driving Lessons",
  ])
    expect(isServicePhrase(phrase), phrase).toBe(true);
  for (const phrase of [
    "Theory",
    "Booking",
    "Your Booking",
    "Your Anna Test",
    "Test Theory",
    "Prices Driver",
    "Lorry Register",
    "Anna Test",
    "Theory Register",
    "Block Test",
    "Booking Block",
    "Car Line",
    "Theory Test West",
  ])
    expect(isServicePhrase(phrase), phrase).toBe(false);
  // Words that are also names take no part, first or last.
  const people =
    "Amber Baker Banks Bell Bill Bishop Block Book Brooks Card Case Church Cook Day Deal Driver Field Gale Gift " +
    "Grace Guest Hall Hill Hope House Joy June King Lane Law Line Lorry Major Mark Mason May Miller Page Park " +
    "Penny Pool Porter Post Price Read Register Rich Rose Sessions Short Summer Taylor Town Trainer Wall Ward " +
    "West Will Winter Young Berg Dahl Dag Liv Sten Stig Toivo Onni Satu Meri";
  for (const name of people.split(" "))
    for (const phrase of [`${name} Test`, `Theory ${name}`])
      expect(isServicePhrase(phrase), phrase).toBe(false);
});
