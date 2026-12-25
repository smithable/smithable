import { expect, test } from "vitest";
import { hasErrors } from "./diagnostics.js";
import { type ProjectTexts, readProject } from "./read-project.js";

const texts: ProjectTexts = {
  spec: `smithable: 0.1
app: { name: Notes }
models:
  Note:
    fields:
      title: string!
pages:
  notes: { crud: Note }
`,
  auth: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  editor: { read: all }
`,
  content: "smithableContent: 0.1\nlanguage: en\nlanguages: [sv]\n",
  translations: { sv: "smithableContent: 0.1\n", fi: "not: read\n" },
  ux: "smithableUx: 0.1\n",
  samples: { "samples/Note.yml": "- title: First\n", "samples/people.yml": "[]\n" },
};
const wrong = (read: ReturnType<typeof readProject>) =>
  read.files.filter((f) => hasErrors(f.diagnostics)).map((f) => f.name);

test("a project's texts are read together, each file once and by its name", () => {
  const read = readProject(texts);
  expect(wrong(read)).toEqual([]);
  expect(read.ir?.app.name).toBe("Notes");
  expect(read.auth?.roles.map((r) => r.name)).toEqual(["admin", "editor"]);
  // Only the languages the app is in: another's file is left alone.
  expect(Object.keys(read.content?.translations ?? {})).toEqual(["sv"]);
  expect(read.ux).toBeDefined();
  expect(read.samples?.Note).toHaveLength(1);
  expect(read.people).toEqual([]);
});

test("a finding names the file as the host does", () => {
  const read = readProject(
    { ...texts, content: "smithableContent: 0.1\nnonsense: 1\n" },
    { at: (name) => `/app/${name}` },
  );
  const content = read.files.find((f) => f.name === "smithable.content.yml");
  expect(content?.path).toBe("/app/smithable.content.yml");
  expect(content?.diagnostics[0]?.file).toBe("/app/smithable.content.yml");
});

test("a file with an error is left out and the rest is still read", () => {
  const read = readProject({ ...texts, content: "smithableContent: 0.1\nnonsense: 1\n" });
  expect(wrong(read)).toEqual(["smithable.content.yml"]);
  expect(read.content).toBeUndefined();
  expect(read.ir && read.auth && read.ux && read.samples).toBeDefined();
});

test("an auth file only at odds with the spec is still handed on, with the finding", () => {
  const read = readProject({ ...texts, auth: `${texts.auth}public: { read: [Gone] }\n` });
  expect(wrong(read)).toEqual(["smithable.auth.yml"]);
  expect(read.auth?.roles.map((r) => r.name)).toEqual(["admin", "editor"]);
});

test("without a valid spec a file is checked by itself alone", () => {
  const read = readProject({ ...texts, spec: "smithable: 0.1\n", context: "nonsense: 1\n" });
  expect(wrong(read)).toEqual(["smithable.yml", "smithable.context.yml"]);
  expect(read.ir).toBeUndefined();
  expect(read.auth).toBeDefined();
  expect(read.files.map((f) => f.name)).not.toContain("smithable.content.yml");
});
