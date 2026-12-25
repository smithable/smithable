import {
  type AuthIR,
  type ContentIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A records section's badge tells its cards apart (T5640): a value every one of them has says nothing.
const badge = (read: string, section = "", title = "Lessons") => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Lesson:
    fields: { title: string!, state: draft | listed | full, level: beginner | advanced }
pages:
  home:
    route: /
    landing:
      hero:
      lessons: { records: Lesson${section} }
  lessons: { crud: Lesson }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: shared
roles: { admin: all }
public: { pages: [home], read: [${read}] }
`,
    },
    ir,
  ).auth as AuthIR;
  const text = `smithableContent: 0.1\npages:\n  home:\n    lessons: { title: ${title} }\n`;
  const content = title
    ? (validateContent({ path: "smithable.content.yml", text }, ir).content as ContentIR)
    : undefined;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, ...(content && { content }) });
  const home = files.find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
  expect(home).toContain("<RecordCards");
  return home.match(/^ +badge: ([\s\S]*?),\n/m)?.[1]?.replace(/\s+/g, " ");
};
const label = "choices?.find((c) => c.value === row.state)?.label";

test("a value the public rule gives every record is left out, and the others, which a role sees, are said", () => {
  for (const where of ["listed", "[listed]"])
    expect(badge(`Lesson: { where: { state: ${where} } }`)).toMatch(
      /^row\.state === "listed" \? undefined : /,
    );
});

test("a value that varies among the cards is said as before", () => {
  for (const read of [
    "Lesson",
    "Lesson: { where: { state: [listed, full] } }",
    // Another field is fixed, not the badge's.
    "Lesson: { where: { level: beginner } }",
  ]) {
    expect(badge(read)).toContain(label);
    expect(badge(read)).not.toContain("undefined :");
  }
});

test("a titled section that shows one value only has no badge; without a title the badge says it", () => {
  expect(badge("Lesson", ", where: { state: full }", "Fully booked")).toBeUndefined();
  expect(badge("Lesson", ", where: { state: full }", "")).toContain(label);
  expect(badge("Lesson", ", where: { state: [listed, full] }")).toContain(label);
});
