import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { isHeldService } from "./site-personal-held.js";
import { isServicePhrase, mayHoldPerson, namesService } from "./site-personal-service.js";
import { STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";
import { loadSpec } from "./validate.js";
import { VERSION } from "./version.js";
import type { WebsiteContext } from "./website-context.js";
import {
  replaceWebsitePersonalArtifacts,
  replaceWebsitePersonalFiles,
} from "./website-generation.js";
import { withoutHeldServices } from "./website-personal-files.js";
import { websitePrivateProviders } from "./website-providers.js";

const url = "https://school.example/";
const prose =
  "Learn with us. Every class is one to one, and a booking takes a minute. We give discounts on " +
  "block bookings. Revise the theory first, then take a test near the car park. Our prices include the car.";
/** The names found on a page with these picture labels, this text and this extra markup. */
function read(
  labels: string[],
  text = prose,
  extra = "",
  personalMap?: SitePersonalMap,
  business = "Corner Driving School",
) {
  const html =
    `<script type="application/ld+json">${JSON.stringify({ "@type": "LocalBusiness", name: business, url })}</script>` +
    `<meta property="og:site_name" content="${business}">` +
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

/** What the last check says of the booking starter, as changed, beside a site with these labels. */
function lastCheck(
  labels: string[],
  change: { spec?: (text: string) => string; after?: (dir: string) => void } = {},
) {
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
  const starter = STARTERS.booking as Record<string, string>;
  write(replaceWebsitePersonalFiles(starter, context));
  if (change.spec)
    write({ "smithable.yml": change.spec(readFileSync(join(dir, "smithable.yml"), "utf8")) });
  mkdirSync(join(dir, "public"), { recursive: true });
  const { ir, auth, content, ux } = loadSpec(dir, { out() {}, err() {} });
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
  change.after?.(dir);
  try {
    replaceWebsitePersonalArtifacts(dir, context, true);
    return "passes";
  } catch (error) {
    return (error as Error).message;
  }
}

test("the booking starter passes the last check beside an instructor's training, and not beside a person Instructor", () => {
  expect(lastCheck(["Driver Instructor Training", "Theory Test", "Anna Berglund"])).toBe("passes");
  expect(lastCheck(["Anna Instructor Stone"])).toContain("source contact details");
}, 60_000);

test("a network's icon is nobody, and a person in such a label stays one (T5397)", () => {
  const icons = ["Facebook Social Icon", "Grey Instagram Icon", "Twitter Social Icon"];
  expect(
    read(icons, prose, '<a href="https://social.example/" aria-label="Social Media Icon"></a>')
      .names,
  ).toEqual([]);
  for (const label of [
    "Anna Grey",
    "Anna Icon",
    "Grey Icon",
    "Anna Berglund Icon",
    "Instagram Anna Berglund",
    "Chocolate Horses",
  ])
    expect(read([...icons, label]).names, label).toContain(label);
  // Signs of a person outweigh the phrase.
  expect(read(icons, `${prose} Meet Facebook Social Icon on Monday.`).names).toContain(
    "Facebook Social Icon",
  );
});

/** The list of routes as the router's tool writes it, out of the route files the app has. */
const routeTree =
  (more = "") =>
  (dir: string) => {
    const paths = readdirSync(join(dir, "src/routes"), { recursive: true, encoding: "utf8" })
      .filter((path) => /\.tsx?$/.test(path))
      .map((path) => path.replace(/\.tsx?$/, ""))
      .sort();
    const lines = paths.map((path, i) => {
      const url = `/${path.replace(/\[(.)\]/g, "$1").replace(/(?:^|\/)index$/, "")}`;
      return `import { Route as R${i} } from './routes/${path}'\nexport const r${i} = { id: '${url}', route: R${i} }\n`;
    });
    expect(lines.join("")).toContain("'/icon-512.png'");
    writeFileSync(join(dir, "src/routeTree.gen.ts"), `${lines.join("")}${more}`);
  };

test("a held word the engine's own routes have does not stop the list of routes, a person in it does (T5397)", () => {
  const icon = ["Anna Icon"];
  expect(lastCheck(icon, { after: routeTree() })).toBe("passes");
  const stopped = "source contact details (src/routeTree.gen.ts)";
  // The person's other name, the whole of it, and a word no route of the engine's has.
  for (const more of ["Anna", "Anna Icon", "/anna-icon", "Berglund"])
    expect(
      lastCheck(["Anna Icon", "Eva Berglund"], {
        after: routeTree(`export const x = '${more}'\n`),
      }),
      more,
    ).toContain(stopped);
  // The same word anywhere else is still the person's.
  const beside = (dir: string) =>
    writeFileSync(join(dir, "src/other.ts"), "export const x = 'Ask Icon'\n");
  expect(lastCheck(icon, { after: beside })).toContain("source contact details (src/other.ts)");
  // A page the draft named after the person puts the name in a path: that one is not the engine's.
  const page = (text: string) =>
    text.replace(/^pages:\n/m, "pages:\n  icon: { route: /icon, landing: { faq: } }\n");
  expect(lastCheck(icon, { spec: page, after: routeTree() })).toContain("source contact details");
}, 120_000);

test("a person London does not stop the app's time zone, and stops the same text anywhere else", () => {
  const zone = (text: string) => text.replace(/^ {2}timezone:.*$/m, "  timezone: Europe/London");
  const spec = (text: string) => {
    expect(zone(text)).toContain("  timezone: Europe/London\n");
    return zone(text);
  };
  const labels = ["Anna London"];
  expect(lastCheck(labels, { spec })).toBe("passes");
  // Text the compiler did not write there: added beside it, in another file, or put in its place.
  const edit = (file: string, change: (text: string) => string) => (dir: string) => {
    const path = join(dir, file);
    const text = readFileSync(path, "utf8");
    expect(change(text)).not.toBe(text);
    writeFileSync(path, change(text));
  };
  for (const after of [
    edit("src/generated/app.ts", (text) => `${text}export const other = "Europe/London";\n`),
    edit("src/generated/app.ts", (text) => text.replace("Europe/London", "Ask London")),
    edit("src/generated/pages.ts", (text) => `${text}// Europe/London\n`),
  ])
    expect(lastCheck(labels, { spec, after })).toContain("source contact details");
  // The model's own text, in the spec itself.
  const said = (text: string) =>
    lastCheck(labels, {
      spec: (yml) => spec(yml).replace(/^ {2}description:.*$/m, `  description: ${text}`),
    });
  expect(said("Yoga classes")).toBe("passes");
  for (const text of ["Classes with London", "Times are in Europe/London"])
    expect(said(text), text).toContain("source contact details");
  const { text } = read(labels);
  for (const value of ["Ask London.", "London", "Anna London"])
    expect(text(value), value).not.toBe(value);
}, 120_000);

test("three phrases of the trade are no people, whole and as they stand", () => {
  const phrases = ["Pass Plus", "Pay As You Learn", "Show Me Tell Me"];
  const free = read(phrases);
  expect(free.names).toEqual([]);
  for (const value of ["pass", "Before you pay", "Tell me"]) expect(free.text(value)).toBe(value);
  for (const label of [
    "Anna Pass",
    "Pass Plus Stone",
    "Pay As You Stone",
    "Show Me Stone",
    "Anna You",
    "You As",
    "Tell Me Anna",
  ])
    expect(read([...phrases, label]).names, label).toContain(label);
  const { map, text } = read([...phrases, "Anna You", "Stone Pass", "Anna Tell"]);
  const saved = parseSitePersonalMap(JSON.parse(JSON.stringify(map)));
  for (const held of [text, read(phrases, prose, "", saved).text])
    for (const value of ["Thanks You!", "Ask Pass.", "Anna You", "Stone Pass", "Ask Tell."])
      expect(held(value), value).not.toBe(value);
  const person = `<script type="application/ld+json">${JSON.stringify({ "@type": "Person", name: "Pass Plus" })}</script>`;
  expect(read(phrases, prose, person).names).toContain("Pass Plus");
});

test("a call to contact us names nobody, and a person beside it stays one", () => {
  for (const text of ["Contact Us Before its too late.", "Contact Us Today for a place."])
    expect(read([], text).names, text).toEqual([]);
  for (const [text, name] of [
    ["Contact Us Before Anna Stone leaves.", "Stone"],
    ["Contact Us Anna Stone", "Anna"],
    ["Contact Anna Before it is too late.", "Anna"],
    ["Contact Us Stone today.", "Stone"],
    ["Contact Before Stone today.", "Before"],
  ] as const)
    expect(read([], text).text(`Ask ${name}.`), text).not.toBe(`Ask ${name}.`);
  // Where the page itself says it names a person, it does: whole and alone, beside such a call too.
  for (const word of ["Before", "Today", "Now"]) {
    const call = `Contact Us ${word}`;
    const person = { "@type": "Person", name: `Us ${word}` };
    for (const [text, extra] of [
      ["", `<a rel="author">${call}</a>`],
      ["", `<div class="staff">${call}</div>`],
      ["", `<div itemscope itemtype="https://schema.org/Person">${call}</div>`],
      ["", `<script type="application/ld+json">${JSON.stringify(person)}</script>`],
      [`Instructor: ${call}.`, ""],
      [`${call}, our founder, drives.`, ""],
    ] as const) {
      const found = read([], `${call} its too late. ${text}`, extra);
      const where = `${word}: ${text}${extra}`;
      expect(found.names, where).toContain(`Us ${word}`);
      for (const value of [`Us ${word}`, `Ask ${word}.`])
        expect(found.text(value), where).not.toBe(value);
      const saved = parseSitePersonalMap(JSON.parse(JSON.stringify(found.map)));
      expect(read([], `${call} its too late.`, "", saved).text(`Ask ${word}.`), where).not.toBe(
        `Ask ${word}.`,
      );
    }
  }
});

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

test("a service's word is listed only where labels alone held it (T3678)", () => {
  const label = ["Anna Car"];
  expect(read(label).map.serviceWords).toEqual(["car"]);
  // "Anna" and "Road" are no words of the trade, whoever held them.
  expect(read(["Anna Road"]).map.serviceWords).toBeUndefined();
  // Any sign of a person named so, from any place, and the word is no longer free.
  const person = (name: string) =>
    `<script type="application/ld+json">${JSON.stringify({ "@type": "Person", name })}</script>`;
  for (const [text, extra] of [
    [prose, person("Anna Car")],
    [prose, person("Maria Car")],
    [prose, '<div class="staff">Maria Car</div>'],
    [`${prose} Meet Maria Car.`, ""],
    [`${prose} Maria Car, owner.`, ""],
  ] as const)
    expect(read(label, text, extra).map.serviceWords, `${text} ${extra}`).toBeUndefined();
});

test("a saved map keeps its list, gains nothing from a word it held before, and loses to a person", () => {
  const { map } = read(["Anna Car"]);
  const saved = (): SitePersonalMap => JSON.parse(JSON.stringify(map));
  expect(read(["Anna Car"], prose, "", saved()).map.serviceWords).toEqual(["car"]);
  const older = saved();
  delete older.serviceWords;
  expect(read(["Anna Car"], prose, "", older).map.serviceWords).toBeUndefined();
  expect(
    read(["Anna Car"], `${prose} Meet Maria Car.`, "", saved()).map.serviceWords,
  ).toBeUndefined();
  for (const word of ["anna", "Car", "lessons", 1])
    expect(() =>
      read([], prose, "", { ...saved(), serviceWords: [word] } as SitePersonalMap),
    ).toThrow("Invalid source service word.");
});

const REPLACED = /\(sample \d+\)|Person \d+ \(sample\)/;
/** What the drafted records become: first as the model's answer, then in the app's files. */
async function records(map: SitePersonalMap, answer: Record<string, object[]>, spec?: string) {
  let asked = "";
  const provider = {
    name: "stand-in",
    async complete(request: unknown) {
      asked = JSON.stringify(request);
      return { text: JSON.stringify(answer) };
    },
  } as unknown as Provider;
  const [wrapped] = websitePrivateProviders([provider], map);
  const reply = await wrapped?.complete({
    system: "",
    user: "Write of the Motorway Refresher.",
  } as unknown as Parameters<Provider["complete"]>[0]);
  const given = JSON.parse(reply?.text ?? "") as Record<string, Record<string, string>[]>;
  const files = replaceWebsitePersonalFiles(
    {
      ...(spec === undefined ? {} : { "smithable.yml": spec }),
      ...Object.fromEntries(
        Object.entries(answer).map(([model, rows]) => [
          `samples/${model}.json`,
          JSON.stringify(rows),
        ]),
      ),
    },
    {
      personalMap: map,
      personal: { counts: {} },
      businessName: "Corner Driving School",
    } as unknown as WebsiteContext,
  );
  const written = (model: string) =>
    JSON.parse(files[`samples/${model}.json`] ?? "") as Record<string, string>[];
  return { asked, given, written };
}
const school = (lesson = "name: string!, summary: text") =>
  `smithable: 0.1
app: { name: Corner Driving School }
models:
  LessonType: { fields: { ${lesson} } }
  Session: { fields: { lessonType: LessonType!, startsAt: datetime! } }
  Post: { fields: { title: string! } }
  Message: { fields: { name: string!, email: email!, message: text! } }
`;
const drafted = (name = "Motorway Lesson") => ({
  LessonType: [{ name, summary: "Join and leave a motorway." }],
  Session: [{ lessonType: name, startsAt: "2026-12-16 11:00" }],
  Post: [{ title: "Motorway Lesson" }],
  Message: [{ name: "Motorway Lesson", email: "a@example.com", message: "Motorway Lesson" }],
});

test("a service's whole name in its own record is kept where only labels held its words (T3757)", async () => {
  const { map } = read(["Motorway Refresher"]);
  expect(map.serviceWords).toEqual(["motorway", "refresher"]);
  const { asked, given, written } = await records(map, drafted(), school());
  for (const rows of [(model: string) => given[model] ?? [], written]) {
    expect(rows("LessonType")[0]?.name).toBe("Motorway Lesson");
    // The session still finds its lesson type.
    expect(rows("Session")[0]?.lessonType).toBe("Motorway Lesson");
    // A post's title, a sender's name and what they wrote are no service's own name.
    expect(rows("Post")[0]?.title).toMatch(REPLACED);
    expect(rows("Message")[0]?.name).toMatch(REPLACED);
    expect(rows("Message")[0]?.message).toMatch(REPLACED);
  }
  // What goes to a model is replaced as before: the label itself.
  expect(asked).not.toContain("Motorway Refresher");
  expect(asked).toMatch(REPLACED);
});

test("any other name in a service's record stays a person's", async () => {
  for (const [labels, name] of [
    [["Anna Car"], "Anna Car"],
    [["Anna Car"], "Car"],
    [["Anna Car"], "Anna Car Lesson"],
    [["Motorway Refresher"], "Motorway"],
    [["Motorway Refresher"], "Motorway Refresher"],
    [["Motorway Refresher"], "Our Motorway Lesson Day"],
    [["Gale Motorway"], "Gale Lesson"],
    // The word is in a person's name too, or only there.
    [["Anna Motorway"], "Motorway Lesson"],
    [["Motorway Refresher", "Anna Motorway"], "Motorway Lesson"],
  ] as [string[], string][]) {
    const { given, written } = await records(read(labels).map, drafted(name), school());
    expect(given.LessonType?.[0]?.name, name).toMatch(REPLACED);
    expect(written("LessonType")[0]?.name, name).toMatch(REPLACED);
  }
});

test("a sign of a person, an older map or an unknown record keeps the name replaced", async () => {
  const person = `${prose} Meet Maria Motorway.`;
  const staff = '<div class="staff">Maria Motorway</div>';
  const { serviceWords: _, ...older } = read(["Motorway Refresher"]).map;
  for (const map of [
    read(["Motorway Refresher"], person).map,
    read(["Motorway Refresher"], prose, staff).map,
    older as SitePersonalMap,
  ]) {
    const { given, written } = await records(map, drafted(), school());
    expect(given.LessonType?.[0]?.name).toMatch(REPLACED);
    expect(written("LessonType")[0]?.name).toMatch(REPLACED);
  }
  // The spec decides in the files: none, or one whose lesson type may hold a person.
  const { map } = read(["Motorway Refresher"]);
  for (const spec of [
    undefined,
    school("name: string!, summary: text, teacher: string"),
    school("name: string!, summary: text, reach: email"),
    school("name: string!, summary: text, by: { type: User }"),
  ]) {
    const { written } = await records(map, drafted(), spec);
    expect(written("LessonType")[0]?.name, spec).toMatch(REPLACED);
    expect(written("Session")[0]?.lessonType, spec).toMatch(REPLACED);
  }
});

test("which names say a service, and which fields may hold a person", () => {
  for (const name of [
    "LessonType",
    "lessonType",
    "Course",
    "DrivingLesson",
    "training_course",
    "Service",
  ])
    expect(namesService(name), name).toBe(true);
  for (const name of [
    "Customer",
    "Student",
    "Driver",
    "StudentLesson",
    "Post",
    "Message",
    "Booking",
    "name",
  ])
    expect(namesService(name), name).toBe(false);
  for (const field of ["email", "contactPhone", "teacher", "customerName", "last_name", "owner"])
    expect(mayHoldPerson(["name", field]), field).toBe(true);
  expect(mayHoldPerson(["name", "summary", "minutes", "price"])).toBe(false);
  const { map } = read(["Motorway Refresher"]);
  expect(isHeldService("Motorway Lesson", map)).toBe(true);
  expect(isHeldService("Motorway Lesson", { ...map, serviceWords: ["refresher"] })).toBe(false);
});

/** What the last check says of the school's compiled app, with the drafted records as files. */
function compiledSchool(
  after?: (dir: string) => void,
  spec = school(),
  map = read(["Motorway Refresher"]).map,
) {
  const dir = tempDir("website-school-");
  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
  };
  const context = {
    contentMode: "sample",
    personal: { version: 1, counts: { name: 1, email: 0, phone: 0, address: 0, identity: 0 } },
    personalMap: map,
    authoritativeName: "Corner Driving School",
    authoritativeAdmin: "a@example.test",
  } as unknown as WebsiteContext;
  write({
    "smithable.yml": spec,
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn:\n  providers: [email]\ndefaultAccess: shared\nadmins: [a@example.test]\n",
    "samples/LessonType.yml": "- name: Motorway Lesson\n  summary: Join and leave safely.\n",
    "samples/Session.yml": '- lessonType: Motorway Lesson\n  startsAt: "2026-12-16 11:00"\n',
  });
  mkdirSync(join(dir, "public"), { recursive: true });
  const { ir, auth, content, samples } = loadSpec(dir, { out() {}, err() {} });
  if (!ir || !auth || !samples) throw new Error("school spec invalid");
  const app = generateApp(ir, {
    smithableVersion: VERSION,
    kitRevision: templateKitRevision,
    auth,
    cardFiles: cardFiles(dir, content ?? {}),
    samples,
  });
  write(Object.fromEntries(app.map((file) => [file.path, file.content])));
  expect(readFileSync(join(dir, "src/db/seed.ts"), "utf8")).toContain('"Motorway Lesson"');
  after?.(dir);
  try {
    replaceWebsitePersonalArtifacts(dir, context, true);
    return "passes";
  } catch (error) {
    return (error as Error).message;
  }
}

test("a kept service's name passes the last check from its own record alone (T3757)", () => {
  expect(compiledSchool()).toBe("passes");
  const add = (file: string, text: string) => (dir: string) => {
    const path = join(dir, file);
    writeFileSync(path, `${readFileSync(path, "utf8")}${text}`);
  };
  for (const after of [
    add("src/db/seed.ts", '// "Motorway Lesson"\n'),
    add("src/generated/app.ts", 'export const other = "Motorway Lesson";\n'),
    add("samples/LessonType.yml", "- name: Other Lesson\n  summary: Ask Motorway Lesson.\n"),
    add("samples/LessonType.yml", "- name: Motorway\n  summary: Join.\n"),
  ])
    expect(compiledSchool(after)).toContain("source contact details");
  // The same words in a record that may be a person's.
  expect(
    compiledSchool(undefined, school("name: string!, summary: text, teacher: string")),
  ).toContain("source contact details");
}, 60_000);

test("a service's name that also says the business or a person stays replaced in all three checks (T3757)", async () => {
  const held = (labels: string[], business?: string) =>
    read(labels, "Our services are open daily.", "", undefined, business).map;
  const samples = { LessonType: [{ name: "Motorway Lesson" }] };
  for (const [labels, business] of [
    // Held as the business alone: no label's word is in it.
    [["Booking Refresher"], "Motorway Lesson"],
    [["Booking Refresher"], "Motorway"],
    // And beside a label that has the word too.
    [["Motorway Refresher"], "Motorway Lesson"],
    [["Motorway Refresher"], "Motorway"],
    // A person's name with the word, beside such a label.
    [["Motorway Refresher", "Anna Motorway"], undefined],
  ] as [string[], string | undefined][]) {
    const map = held(labels, business);
    const which = `${labels} / ${business}`;
    expect(isHeldService("Motorway Lesson", map), which).toBe(false);
    const { given, written } = await records(map, drafted(), school());
    for (const rows of [(model: string) => given[model] ?? [], written]) {
      expect(rows("LessonType")[0]?.name, which).not.toContain("Motorway");
      expect(rows("Session")[0]?.lessonType, which).not.toContain("Motorway");
    }
    expect(compiledSchool(undefined, undefined, map), which).toContain("source contact details");
    // Nor does the compiled files' neutral copy take it for a service's.
    expect(withoutHeldServices(samples, school(), map, "Q"), which).toEqual(samples);
  }
  // The same site without them keeps it, so each case above is stopped by what it adds.
  const map = held(["Motorway Refresher"]);
  expect((await records(map, drafted(), school())).written("LessonType")[0]?.name).toBe(
    "Motorway Lesson",
  );
  expect(withoutHeldServices(samples, school(), map, "Q")).toEqual({
    LessonType: [{ name: "Q0" }],
  });
  // Nothing held in it: the rule says nothing, and the ordinary check keeps it.
  expect(isHeldService("Theory Lesson", map)).toBe(false);
  // A longer label with a word that something else named a person by: that word stays theirs, and
  // the label's other words are the service's still. Beside an ordinary name, none is.
  const staff = '<div class="staff">Anna Training</div>';
  const longer = read(["Training Motorway Lessons Refresher"], prose, staff).map;
  expect(longer.serviceWords).toEqual(["lessons", "motorway", "refresher"]);
  expect(isHeldService("Motorway Lesson", longer)).toBe(true);
  expect(isHeldService("Training Lesson", longer)).toBe(false);
  expect(isHeldService("Motorway Training", longer)).toBe(false);
  expect(isHeldService("Motorway Lesson", read(["Training Motorway Anna"], prose).map)).toBe(false);
  // A label said in full inside a longer name.
  expect(isHeldService("Motorway Refresher Course", map)).toBe(false);
}, 60_000);
