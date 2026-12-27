import { expect, test, vi } from "vitest";
import { parse, parseDocument } from "yaml";
import { validateContent } from "./content.js";
import type { SpecIR } from "./ir.js";
import { fitSamples, remapSampleReferences, validateSamples } from "./samples.js";
import { validateSpec } from "./spec.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Studio }
models:
  Instructor:
    fields: { name: string!, bio: text }
  ClassType:
    fields:
      name: string!
      level: all | beginner | advanced
      price: money
      instructor: Instructor
      photo: picture
  Session:
    fields: { classType: ClassType!, startsAt: datetime!, day: date }
pages:
  classes: { crud: ClassType }
`,
}).ir;
if (!ir) throw new Error("the spec is invalid");
const content = validateContent(
  {
    path: "smithable.content.yml",
    text: "smithableContent: 0.1\nmodels:\n  ClassType:\n    fields:\n      level: { values: { all: All levels } }\n",
  },
  ir,
).content;

const check = (files: Record<string, string>) =>
  validateSamples(
    Object.entries(files).map(([path, text]) => ({ path, text })),
    ir,
    content,
  );

test("invalid sample choices identify the row and its title when present", () => {
  const { diagnostics } = check({
    "samples/ClassType.yml": `- { name: First, level: beginner }
- { level: unknown, name: Second }
- { level: unknown }
`,
  });
  expect(diagnostics.filter((d) => d.code === "invalid-value")).toMatchObject([
    {
      line: 2,
      message: 'Record 2 of ClassType ("Second"): "level" is one of all, beginner, advanced.',
    },
    { line: 3, message: 'Record 3 of ClassType: "level" is one of all, beginner, advanced.' },
  ]);
});

test("a model's records: references by title, choices by label, money in cents, pictures by file", () => {
  const { samples, diagnostics } = check({
    "samples/Instructor.yml": "- { name: Emma Lind, bio: Teaches calm. }\n- name: Oskar Berg\n",
    "samples/ClassType.yml": `- name: Hatha
  level: All levels
  price: 16.5
  instructor: Oskar Berg
  photo: { file: hatha.webp, alt: A class stretching }
- { name: Yin, level: beginner, photo: yin.webp }
`,
    "samples/Session.yml": "- { classType: Yin, startsAt: 2026-10-05 08:00, day: 2026-10-05 }\n",
  });
  expect(diagnostics).toEqual([]);
  expect(samples.ClassType).toEqual([
    {
      name: "Hatha",
      level: "all",
      price: 1650,
      instructor: 2,
      photo: { picture: "hatha.webp", alt: "A class stretching" },
    },
    { name: "Yin", level: "beginner", photo: { picture: "yin.webp", alt: "A picture of Yin" } },
  ]);
  expect(samples.Session).toEqual([
    { classType: 2, startsAt: "2026-10-05T08:00", day: "2026-10-05" },
  ]);
});

test("a sample naming a field or model that is gone warns and is left out, never blocks", () => {
  const stale = check({
    "samples/Teacher.yml": "- { name: A }\n",
    "samples/Instructor.yml": "- { name: Emma, age: 3 }\n",
  });
  expect(stale.diagnostics.map((d) => d.severity)).toEqual(["warning", "warning"]);
  expect(stale.samples.Instructor).toEqual([{ name: "Emma" }]);
});

test("a phone number YAML reads as a number is said, with the quotes it needs", () => {
  const phones = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Library }
models:
  Reader: { fields: { name: string!, phone: phone } }
pages:
  readers: { crud: Reader }
`,
  }).ir as SpecIR;
  const read = (phone: string) =>
    validateSamples(
      [{ path: "samples/Reader.yml", text: `- name: Ann\n  phone: ${phone}\n` }],
      phones,
    );
  const bare = read("+46701234501");
  expect(bare.samples.Reader).toEqual([{ name: "Ann", phone: "46701234501" }]);
  expect(bare.diagnostics).toEqual([
    expect.objectContaining({
      severity: "warning",
      code: "phone-as-number",
      hint: 'Put it in quotes: phone: "+46701234501".',
    }),
  ]);
  const quoted = read('"+46701234501"');
  expect(quoted.samples.Reader).toEqual([{ name: "Ann", phone: "+46701234501" }]);
  expect(quoted.diagnostics).toEqual([]);
  // Spaces or dashes make it a text already.
  expect(read("+46 70 123 45 01").diagnostics).toEqual([]);
});

test("mistakes are reported where they are: model, field, kind, required, reference", () => {
  const messages = (files: Record<string, string>) =>
    check(files).diagnostics.map((d) => d.message);
  expect(messages({ "samples/Teacher.yml": "- { name: A }\n" })[0]).toContain(
    'There is no model "Teacher"',
  );
  expect(messages({ "samples/Instructor.yml": "- { name: A, age: 3 }\n" })[0]).toContain(
    'Instructor has no field "age"',
  );
  expect(messages({ "samples/ClassType.yml": "- { name: A, price: cheap }\n" })[0]).toContain(
    'Record 1 of ClassType ("A"): "price" is an amount',
  );
  expect(messages({ "samples/Instructor.yml": "- { bio: Calm. }\n" })[0]).toContain(
    'Record 1 of Instructor needs "name"',
  );
  expect(
    messages({
      "samples/Instructor.yml": "- { name: Emma Lind }\n",
      "samples/ClassType.yml": "- { name: A, instructor: Emma Lindh }\n",
    })[0],
  ).toContain('samples/Instructor.yml has no record called "Emma Lindh"');
  // A wrong value is one problem, not also a missing field.
  expect(
    check({
      "samples/ClassType.yml": "- { name: Yin }\n",
      "samples/Session.yml": "- { classType: Yinn, startsAt: 2026-10-05 08:00 }\n",
    }).diagnostics,
  ).toHaveLength(1);
  // Without the referenced model's file, a generated record by its number.
  expect(messages({ "samples/ClassType.yml": "- { name: A, instructor: Emma }\n" })[0]).toContain(
    "Instructor has no samples/Instructor.yml; refer to a generated instructor by its number",
  );
  expect(check({ "samples/ClassType.yml": "- { name: A, instructor: 2 }\n" }).diagnostics).toEqual(
    [],
  );
  const where = check({ "samples/Instructor.yml": "- name: A\n  age: 3\n" }).diagnostics[0];
  expect([where?.line, where?.column]).toEqual([2, 3]);
});

test("several pictures as a list, a number within the file's records, no people who sign in", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Market }
models:
  Seller:
    fields: { name: string! }
  Item:
    fields:
      title: string!
      photos: pictures
      seller: Seller
      owner2: User
pages:
  items: { crud: Item }
`,
  }).ir;
  if (!spec) throw new Error("the spec is invalid");
  const run = (items: string) =>
    validateSamples(
      [
        { path: "samples/Seller.yml", text: "- { name: Ada }\n- { name: Bo }\n" },
        { path: "samples/Item.yml", text: items },
      ],
      spec,
    );
  const ok = run(
    "- { title: Bike, photos: [a.webp, { file: b.webp, alt: The back wheel }], seller: 2 }\n",
  );
  expect(ok.diagnostics).toEqual([]);
  expect(ok.samples.Item?.[0]?.photos).toEqual([
    { picture: "a.webp", alt: "A picture of Bike" },
    { picture: "b.webp", alt: "The back wheel" },
  ]);
  // A picture an AI made says so, for the app's mark on it.
  const made = run("- { title: Bike, photos: [{ file: c.webp, alt: A bike, generated: true }] }\n");
  expect(made.samples.Item?.[0]?.photos).toEqual([
    { picture: "c.webp", alt: "A bike", generated: true },
  ]);
  expect(
    run("- { title: Bike, photos: [{ file: c.webp, alt: A bike, generated: maybe }] }\n")
      .diagnostics,
  ).not.toEqual([]);
  // And its kind (picture-kinds.md §2), which the badge's default follows.
  const drawn = run(
    "- { title: Bike, photos: [{ file: c.webp, alt: A bike, generated: true, kind: ai-drawn }] }\n",
  );
  expect(drawn.samples.Item?.[0]?.photos).toEqual([
    { picture: "c.webp", alt: "A bike", generated: true, kind: "ai-drawn" },
  ]);
  expect(
    run("- { title: Bike, photos: [{ file: c.webp, alt: A bike, kind: sketch }] }\n").diagnostics,
  ).not.toEqual([]);
  const messages = (items: string) => run(items).diagnostics.map((d) => d.message);
  const eleven = Array.from({ length: 11 }, (_, i) => `p${i}.webp`).join(", ");
  expect(messages(`- { title: Bike, photos: [${eleven}] }\n`)[0]).toContain("at most 10 pictures");
  expect(messages("- { title: Bike, seller: 3 }\n")[0]).toContain(
    "samples/Seller.yml has 2 records, not 3",
  );
  expect(messages("- { title: Bike, owner2: Ada }\n")[0]).toContain(
    "a person who signs in; leave it empty",
  );
});

test("a starter's samples are fitted to an app drafted from it", () => {
  const draft = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status }
models:
  Service:
    fields: { name: string!, state: operational | outage }
  Incident:
    fields:
      title: string!
      status: investigating | resolved
      service: Service
      severity: low | high
pages:
  incidents: { crud: Incident }
  services: { crud: Service }
`,
  }).ir as SpecIR;
  const fitted = fitSamples(
    [
      {
        path: "samples/Service.yml",
        text: "# the services\n- name: Website\n  state: operational\n  uptime: 99.9\n- name: API\n  state: degraded\n",
      },
      {
        path: "samples/Incident.yml",
        text: "- title: Website down\n  status: resolved\n  service: Website\n  resolvedAt: 2026-09-24 09:01\n- title: API slow\n  status: investigating\n  service: API\n- title: Checkout slow\n  status: monitoring\n",
      },
      { path: "samples/Maintenance.yml", text: "- title: Database upgrade\n" },
    ],
    draft,
  );
  // The model that went is left out; a field that went is dropped; a record whose value no
  // longer exists goes, and with it the record that referred to it.
  expect(fitted.map((f) => f.path)).toEqual(["samples/Service.yml", "samples/Incident.yml"]);
  expect(fitted[0]?.text).toBe("- name: Website\n  state: operational\n");
  expect(fitted[1]?.text).toBe("- title: Website down\n  status: resolved\n  service: Website\n");
  expect(validateSamples(fitted, draft).diagnostics).toEqual([]);
});

test("a record may name a sample user as its owner, where people sign in (T1704)", () => {
  const people = [
    { name: "Maja", role: "member", persona: "Books a class.", pace: 1 },
    { name: "Ola", role: "visitor", persona: "Looks.", pace: 1 },
  ];
  const signedIn = { signIn: { providers: ["email"] } } as unknown as { signIn: "none" };
  const owned = (text: string, auth: { signIn: "none" } = signedIn) =>
    validateSamples([{ path: "samples/Instructor.yml", text }], ir, content, { people, auth });
  const ok = owned("- { name: Emma, owner: Maja }\n");
  expect(ok.diagnostics).toEqual([]);
  expect(ok.samples.Instructor?.[0]).toEqual({ name: "Emma", "@owner": "Maja" });
  const said = (text: string, auth?: { signIn: "none" }) =>
    owned(text, auth).diagnostics.map((d) => d.message);
  expect(said("- { name: Emma, owner: Maia }\n")[0]).toBe(
    'Record 1 of Instructor is owned by "Maia", who is not a sample user of samples/people.yml.',
  );
  expect(said("- { name: Emma, owner: Ola }\n")[0]).toContain("a visitor, who has no account");
  expect(said("- { name: Emma, owner: Maja }\n", { signIn: "none" })[0]).toContain(
    "nobody signs in to this app",
  );
  // An address-owned model: the owner's address fills its required field.
  const byAddress = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Studio }\nmodels:\n  Request:\n    fields: { title: string!, email: email! }\n    ownedBy: email\npages:\n  requests: { crud: Request }\n",
  }).ir;
  if (!byAddress) throw new Error("the spec is invalid");
  expect(
    validateSamples(
      [{ path: "samples/Request.yml", text: "- { title: Mats, owner: Maja }\n" }],
      byAddress,
      undefined,
      {
        people,
        auth: signedIn,
      },
    ).diagnostics,
  ).toEqual([]);
  // Without the sample users given, an owner is said, never dropped in silence.
  expect(
    check({ "samples/Instructor.yml": "- { name: Emma, owner: Maja }\n" }).diagnostics,
  ).toHaveLength(1);
});

test("a model with places is seeded within them: the maximum known, never past it (T1704)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session:
    fields: { title: string!, capacity: int! = 1 }
  Booking:
    fields: { session: Session!, note: text }
    capacity: { per: session, max: session.capacity }
  Seat:
    fields: { session: Session! }
    capacity: { per: session, max: 1 }
pages:
  bookings: { crud: Booking }
`,
  }).ir;
  if (!spec) throw new Error("the spec is invalid");
  const said = (files: Record<string, string>) =>
    validateSamples(
      Object.entries(files).map(([path, text]) => ({ path, text })),
      spec,
    ).diagnostics.map((d) => d.message);
  const sessions = "- { title: Yoga, capacity: 2 }\n- { title: Pilates }\n";
  expect(
    said({
      "samples/Session.yml": sessions,
      "samples/Booking.yml": "- { session: Yoga }\n- { session: Yoga }\n- { session: Pilates }\n",
    }),
  ).toEqual([]);
  expect(
    said({
      "samples/Session.yml": sessions,
      "samples/Booking.yml": "- { session: Pilates }\n- { session: Pilates }\n",
    }),
  ).toEqual(["Record 2 of Booking is one more than the 1 session 2 takes."]);
  expect(said({ "samples/Seat.yml": "- { session: 1 }\n- { session: 1 }\n" })).toEqual([
    "Record 2 of Seat is one more than the 1 session 1 takes.",
  ]);
  // A record the capacity's `where` leaves out takes no place.
  const counted = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session:
    fields: { title: string! }
  Seat:
    fields: { session: Session!, status: active | cancelled }
    capacity: { per: session, max: 1, where: { status: active } }
pages:
  seats: { crud: Seat }
`,
  }).ir;
  if (!counted) throw new Error("the spec is invalid");
  const seats = (text: string) =>
    validateSamples(
      [
        { path: "samples/Session.yml", text: "- { title: Yoga }\n" },
        { path: "samples/Seat.yml", text },
      ],
      counted,
    ).diagnostics.map((d) => d.message);
  expect(
    seats("- { session: Yoga, status: cancelled }\n- { session: Yoga, status: active }\n"),
  ).toEqual([]);
  expect(
    seats("- { session: Yoga, status: active }\n- { session: Yoga, status: active }\n"),
  ).toHaveLength(1);
  // A generated session: how many it takes is not known, so no booking is.
  expect(said({ "samples/Booking.yml": "- { session: 1 }\n" })[0]).toContain(
    "Record 1 of Booking: how many bookings session 1 takes is not in the samples",
  );
});

test("a starter's sample owners are fitted: kept where the draft has the person, else dropped (T1704)", () => {
  const draft = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session:
    fields: { title: string! }
  Seat:
    fields: { session: Session!, note: text }
    capacity: { per: session, max: 3 }
  Note:
    fields: { title: string! }
pages:
  seats: { crud: Seat }
`,
  }).ir as SpecIR;
  const files = [
    { path: "samples/Session.yml", text: "- title: Yoga\n" },
    {
      path: "samples/Seat.yml",
      text: "- { session: Yoga, owner: Maja }\n- { session: Yoga, owner: Ola }\n- { session: Yoga, note: Free }\n",
    },
    {
      path: "samples/Note.yml",
      text: "- { title: Mine, owner: Maja }\n- { title: Ours, owner: Ola }\n",
    },
  ];
  const text = (fitted: { path: string; text: string }[], path: string) =>
    fitted.find((f) => f.path === path)?.text;
  // No sample users in the draft: an owned place would be nobody's, so it goes; elsewhere only
  // the key goes.
  const alone = fitSamples(files, draft);
  expect(text(alone, "samples/Seat.yml")).toBe("- session: Yoga\n  note: Free\n");
  expect(text(alone, "samples/Note.yml")).toBe("- title: Mine\n- title: Ours\n");
  // With the sample users and sign-in: Maja's records stay hers; Ola, a visitor, owns nothing.
  const owners = {
    people: [
      { name: "Maja", role: "member", persona: "Books a class.", pace: 1 },
      { name: "Ola", role: "visitor", persona: "Looks.", pace: 1 },
    ],
    auth: { signIn: { providers: ["email"] } } as unknown as { signIn: "none" },
  };
  const kept = fitSamples(files, draft, owners);
  expect(text(kept, "samples/Seat.yml")).toBe(
    "- session: Yoga\n  owner: Maja\n- session: Yoga\n  note: Free\n",
  );
  expect(text(kept, "samples/Note.yml")).toBe("- title: Mine\n  owner: Maja\n- title: Ours\n");
  expect(validateSamples(kept, draft, undefined, owners).diagnostics).toEqual([]);
});

test("records of a model that requires a person who signs in are said to be left out (T1704)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Visit:
    fields: { title: string!, guest: User! }
    ownedBy: guest
pages:
  visits: { crud: Visit }
`,
  }).ir as SpecIR;
  const { diagnostics } = validateSamples(
    [{ path: "samples/Visit.yml", text: "- { title: Tea, owner: Maja }\n" }],
    spec,
    undefined,
    {
      people: [{ name: "Maja", role: "member", persona: "Visits.", pace: 1 }],
      auth: { signIn: { providers: ["email"] } } as unknown as { signIn: "none" },
    },
  );
  // The owner fills "guest" for validate, yet the seed cannot: said once, as a warning.
  expect(diagnostics.map((d) => [d.severity, d.code, d.message])).toEqual([
    [
      "warning",
      "samples-left-out",
      'The records of samples/Visit.yml are left out of the sample data: "guest" of Visit is a required person who signs in, whom a sample record cannot name.',
    ],
  ]);
});

test("sample records of an occupies model never take one resource's time twice (T1712)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Barber:
    fields: { name: string! }
    schedule: { hours: { mon-sat: "09:00-17:00" }, gap: 10 }
  Service:
    fields: { name: string!, minutes: int! = 30 }
  Appointment:
    fields:
      service: Service!
      barber: Barber!
      startsAt: datetime!
      status: { type: requested | confirmed | cancelled, default: requested }
    occupies:
      resource: barber
      starts: startsAt
      duration: service.minutes
      while: { status: [requested, confirmed] }
pages:
  appointments: { crud: Appointment }
`,
  }).ir;
  if (!spec) throw new Error("the spec is invalid");
  const said = (appointments: string) =>
    validateSamples(
      Object.entries({
        "samples/Barber.yml": "- { name: Ana }\n- { name: Bo }\n",
        "samples/Service.yml": "- { name: Cut, minutes: 45 }\n- { name: Trim }\n",
        "samples/Appointment.yml": appointments,
      }).map(([path, text]) => ({ path, text })),
      spec,
    ).diagnostics.map((d) => d.message);
  const at = (barber: string, time: string, more = "") =>
    `- { service: Cut, barber: ${barber}, startsAt: "2026-12-01 ${time}"${more} }\n`;
  // Apart by the length and the gap, another barber, or cancelled: all fit.
  expect(
    said(
      at("Ana", "09:00") +
        at("Ana", "09:55") +
        at("Bo", "09:10") +
        at("Ana", "09:20", ", status: cancelled"),
    ),
  ).toEqual([]);
  // Inside the 45 minutes, or inside the gap after them, takes the first's time.
  expect(said(at("Ana", "09:00") + at("Ana", "09:30") + at("Ana", "09:50"))).toEqual([
    "Record 2 of Appointment takes the time of record 1: one barber cannot be in both (with 10 minutes between).",
    "Record 3 of Appointment takes the time of record 1: one barber cannot be in both (with 10 minutes between).",
  ]);
  // The night a clock changes, one answer whatever zone the machine is in.
  const night = (first: string, second: string) =>
    said(
      [first, second]
        .map((time) => `- { service: Cut, barber: Ana, startsAt: "2026-03-29 ${time}" }\n`)
        .join(""),
    ).length;
  for (const zone of ["UTC", "Europe/Stockholm", "Europe/Mariehamn"]) {
    vi.stubEnv("TZ", zone);
    expect([
      zone,
      night("02:30", "03:30"),
      night("03:30", "04:30"),
      night("03:30", "04:20"),
    ]).toEqual([zone, 0, 0, 1]);
  }
  vi.unstubAllEnvs();
  // A length read from the service's default (30), not past it.
  expect(
    said('- { service: Trim, barber: Ana, startsAt: "2026-12-01 09:00" }\n' + at("Ana", "09:40")),
  ).toEqual([]);
});

test("a reloaded model's references keep their place, by number where a title would not name one", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Kitchen }
models:
  Chef:
    fields: { name: string! }
  Dish:
    fields: { title: string!, chef: Chef }
pages:
  dishes: { crud: Dish }
`,
  }).ir;
  if (!spec) throw new Error("spec");
  const dishes = {
    path: "samples/Dish.yml",
    text: "- { title: Soup, chef: Ann }\n- { title: Stew, chef: 2 }\n- { title: Pie, chef: 3 }\n",
  };
  const [moved] = remapSampleReferences([dishes], spec, "Chef", ["Ann", "Bo"], ["Cy", "", "Di"]);
  // Ann was first: Cy. The second has no title: still number 2. Number 3 named no old chef: kept.
  expect(moved?.text).toBe(
    "- { title: Soup, chef: Cy }\n- { title: Stew, chef: 2 }\n- { title: Pie, chef: 3 }\n",
  );
  // Two new chefs alike: a number tells them apart.
  const [twin] = remapSampleReferences([dishes], spec, "Chef", ["Ann", "Bo"], ["Ed", "Ed"]);
  expect(twin?.text).toBe(
    "- { title: Soup, chef: 1 }\n- { title: Stew, chef: 2 }\n- { title: Pie, chef: 3 }\n",
  );
});

const kitchen = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Kitchen }
models:
  Chef:
    fields: { name: string!, dish: Dish }
  Dish:
    fields:
      title: string!
      chef: Chef
      helpers: Chef[]
pages:
  dishes: { crud: Dish }
`,
}).ir;
if (!kitchen) throw new Error("the kitchen spec is invalid");

/** Dish.yml after Ann and Bo became `to`. */
const remapDishes = (text: string, to: [string, string]) =>
  remapSampleReferences([{ path: "samples/Dish.yml", text }], kitchen, "Chef", ["Ann", "Bo"], to)[0]
    ?.text;

test.each<[string, string, [string, string], string]>([
  [
    "odd spacing and quoting",
    "-   { title: 'Soup',  chef: Ann }\n\n\n- {title: \"Stew\",chef:   Bo}\n-  title:   Pie\n   chef:    Ann\n",
    ["Cy", "Di"],
    "-   { title: 'Soup',  chef: Cy }\n\n\n- {title: \"Stew\",chef:   Di}\n-  title:   Pie\n   chef:    Cy\n",
  ],
  [
    "comments",
    "# Ann cooks\n- title: Soup   # Ann's\n  chef: Ann    # not Bo\n  # the end\n",
    ["Cy", "Di"],
    "# Ann cooks\n- title: Soup   # Ann's\n  chef: Cy    # not Bo\n  # the end\n",
  ],
  [
    "CRLF line endings",
    "- title:  Soup\r\n  chef: Ann\r\n- { title: Stew,  chef: Bo }\r\n",
    ["Cy", "Di"],
    "- title:  Soup\r\n  chef: Cy\r\n- { title: Stew,  chef: Di }\r\n",
  ],
  [
    "a list of references",
    "- { title: Soup,  helpers: [Ann,Bo,  3] }\n- title: Stew\n  helpers:\n    -  Bo\n    -  1\n",
    ["Cyril", "Di, the 2nd"],
    '- { title: Soup,  helpers: [Cyril,"Di, the 2nd",  3] }\n- title: Stew\n  helpers:\n    -  Di, the 2nd\n    -  Cyril\n',
  ],
  [
    "a title that needs quotes",
    "- {title: Soup,  chef: Ann}\n- title:  Stew\n  chef: Bo\n",
    ["Cy, {the} cook", "Di: #1"],
    '- {title: Soup,  chef: "Cy, {the} cook"}\n- title:  Stew\n  chef: "Di: #1"\n',
  ],
  [
    "a title like a number, and yes",
    "- { title: Soup,  chef: Ann }\n- { title: Stew,  chef: Bo }\n",
    ["2024", "yes"],
    '- { title: Soup,  chef: "2024" }\n- { title: Stew,  chef: yes }\n',
  ],
  [
    "a title like a boolean or null",
    "- { title: Soup,  chef: Ann }\n- title:  Stew\n  chef: Bo\n",
    ["true", "null"],
    '- { title: Soup,  chef: "true" }\n- title:  Stew\n  chef: "null"\n',
  ],
  [
    "the old value's quotes, but none around a number",
    "- { title: Soup,  chef: 'Ann' }\n- { title: Stew,  chef: \"Bo\" }\n- { title: Pie,  chef: 2 }\n",
    ["Cy", ""],
    "- { title: Soup,  chef: 'Cy' }\n- { title: Stew,  chef: 2 }\n- { title: Pie,  chef: 2 }\n",
  ],
  [
    "a long title, and one of two lines",
    "- { title: Soup,  chef: Ann }\n- title:  Stew\n  chef: Bo\n",
    [`Cy ${"of the long name ".repeat(8)}`.trim(), `Di\n${"of two lines ".repeat(5)}`.trim()],
    `- { title: Soup,  chef: Cy ${"of the long name ".repeat(8).trim()} }\n- title:  Stew\n  chef: "Di\\n${"of two lines ".repeat(5).trim()}"\n`,
  ],
  [
    "an anchor, which its alias follows",
    "- { title: Soup,  chef: &first Ann }\n- { title: Stew,  chef: *first }\n",
    ["Cy", "Di"],
    "- { title: Soup,  chef: &first Cy }\n- { title: Stew,  chef: *first }\n",
  ],
])("moving references keeps the rest of the file: %s", (_, text, to, expected) => {
  const moved = remapDishes(text, to);
  expect(moved).toBe(expected);
  // The same records as the references set in the parsed document.
  const doc = parseDocument(text);
  const next = (v: unknown) => {
    const at = v === "Ann" ? 0 : v === "Bo" ? 1 : typeof v === "number" ? v - 1 : -1;
    return at in to ? to[at] || at + 1 : v;
  };
  const records = (doc.toJS() as Record<string, unknown>[]).map((r) => ({
    ...r,
    ...("chef" in r ? { chef: next(r.chef) } : {}),
    ...(Array.isArray(r.helpers) ? { helpers: r.helpers.map(next) } : {}),
  }));
  expect(parse(moved ?? "")).toEqual(records);
});

test("a reference in block text is moved with the file written anew", () => {
  const moved = remapDishes("- title:  Soup\n  chef: |-\n    Ann\n- { title: Stew, chef: Bo }\n", [
    "Cy",
    "Di",
  ]);
  expect(parse(moved ?? "")).toEqual([
    { title: "Soup", chef: "Cy" },
    { title: "Stew", chef: "Di" },
  ]);
});

test("a record that holds an alias to itself is still moved", () => {
  const text = remapDishes("- &row { title: Soup, chef: Ann, extra: *row }\n", ["Cy", "Di"]);
  expect(text).toContain("chef: Cy");
  expect(text).toContain("extra: *row");
});

test("broken YAML is reported at its own line, in one line of text", () => {
  const at = (text: string) =>
    check({ "samples/Instructor.yml": text }).diagnostics.map((d) => [d.line, d.column, d.message]);
  const open = [[3, 9, 'Missing closing "quote']];
  // The open quote runs to the end of the file, ends with its line, or is the last thing there.
  expect(at('- name: Ann\n- name: Bo\n- name: "Cy\n- name: Di\n')).toEqual(open);
  expect(at('- name: Ann\n- name: Bo\n- name: "Cy\n- name: "Di"\n')).toEqual(open);
  expect(at('- name: Ann\n- name: Bo\n- name: "Cy')).toEqual(open);
  expect(at("- name: Ann\n- name: Bo\n- name: 'Cy\n- name: Di\n")).toEqual([
    [3, 9, "Missing closing 'quote"],
  ]);
  // Another mistake than a quote, with the hint the other files give.
  const [nested] = check({ "samples/Instructor.yml": "- name: Ann\n- name: Bo: Cy\n" }).diagnostics;
  expect(nested).toMatchObject({ line: 2, hint: expect.stringContaining("in quotes") });
  expect(nested?.message).not.toContain("\n");
});

test("a sample the app's form would refuse is warned about, and a day that does not exist is refused", () => {
  const { diagnostics } = check({
    "samples/Instructor.yml": `- { name: ${"x".repeat(201)} }\n- { name: Emma }\n`,
    "samples/ClassType.yml": "- { name: Yoga }\n",
    "samples/Session.yml":
      "- { classType: Yoga, startsAt: 2026-10-05 08:00, day: 2026-02-30 }\n- { classType: Yoga, startsAt: 2026-02-30 08:00 }\n",
  });
  expect(diagnostics.map((d) => [d.severity, d.file, d.line])).toEqual([
    ["warning", "samples/Instructor.yml", 1],
    ["error", "samples/Session.yml", 1],
    ["error", "samples/Session.yml", 2],
  ]);
  expect(diagnostics[0]?.message).toContain('"name" must have at most 200 characters.');
});

test("a sample names a record as the app does, or by its title; two of a name are said, and the first is taken", () => {
  const flats = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Flats }
models:
  Building: { fields: { name: string!, main: Flat } }
  Flat:
    namedBy: [building.name, number]
    fields: { building: Building!, number: string! }
  Fault:
    fields: { number: { type: int!, sequence: true }, flat: Flat!, title: string! }
`,
  }).ir as SpecIR;
  const { samples, diagnostics } = validateSamples(
    [
      {
        path: "samples/Building.yml",
        text: "- { name: North, main: South · 1101 }\n- { name: South }\n",
      },
      {
        path: "samples/Flat.yml",
        text: '- { building: North, number: "1101" }\n- { building: South, number: "1101" }\n- { building: 2, number: "7" }\n',
      },
      {
        path: "samples/Fault.yml",
        text: '- { flat: South · 1101, title: Tap }\n- { flat: South · 7, title: Door }\n- { flat: "7", title: Lamp }\n- { flat: "1101", title: Key }\n',
      },
    ],
    flats,
  );
  expect(samples.Building?.map((b) => b.main)).toEqual([2, undefined]);
  expect(samples.Fault?.map((f) => f.flat)).toEqual([2, 3, 3, undefined]);
  expect(diagnostics.map((d) => [d.severity, d.code, d.message])).toEqual([
    [
      "error",
      "several-records",
      'Record 4 of Fault ("Key"): 2 records of samples/Flat.yml are called "1101".',
    ],
  ]);
  expect(diagnostics[0]?.hint).toBe("Name one by its number: 1 or 2.");

  // By its number it is that one.
  const byNumber = validateSamples(
    [
      { path: "samples/Building.yml", text: "- { name: North }\n- { name: South }\n" },
      {
        path: "samples/Flat.yml",
        text: '- { building: North, number: "1101" }\n- { building: South, number: "1101" }\n',
      },
      { path: "samples/Fault.yml", text: "- { flat: 2, title: Key }\n" },
    ],
    flats,
  );
  expect([byNumber.samples.Fault?.[0]?.flat, byNumber.diagnostics]).toEqual([2, []]);

  // A name written with the name of a record that several answer to: refused where it is written.
  const nested = validateSamples(
    [
      { path: "samples/Building.yml", text: "- { name: North }\n- { name: North }\n" },
      { path: "samples/Flat.yml", text: '- { building: North, number: "7" }\n' },
      { path: "samples/Fault.yml", text: "- { flat: North · 7, title: Tap }\n" },
    ],
    flats,
  );
  expect(nested.samples.Fault?.[0]?.flat).toBeUndefined();
  expect(nested.diagnostics.map((d) => [d.severity, d.code, d.message])).toEqual([
    [
      "error",
      "several-records",
      expect.stringContaining('2 records of samples/Building.yml are called "North".'),
    ],
    ["error", "unknown-record", 'samples/Flat.yml has no record called "North · 7".'],
  ]);
});
