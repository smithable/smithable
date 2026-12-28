import { expect, test } from "vitest";
import {
  applyOperation,
  applyOperations,
  type OperationResult,
  type ProjectFiles,
} from "./apply.js";
import { formatDiagnostic } from "./diagnostics.js";

const only = (all: Record<string, unknown>) => Object.values(all)[0] as string;
const booking: ProjectFiles = {
  spec: only(
    import.meta.glob("../../../examples/booking/smithable.yml", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ),
  auth: only(
    import.meta.glob("../../../examples/booking/smithable.auth.yml", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ),
  ux: only(
    import.meta.glob("../../../examples/booking/smithable.ux.yml", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ),
  content: only(
    import.meta.glob("../../../examples/booking/smithable.content.yml", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ),
};

const SPEC = `smithable: 0.1
app: { name: Work }
models:
  Task:
    fields:
      title: string!
      project: Project!
      notes: text
      note: text
      mail: email
  Project:
    fields:
      name: string!
      tasks: Task[]
pages:
  tasks: { crud: Task }
  projects: { crud: Project }
outgoing:
  taskMade: { when: Task created, to: mail, recipient: mail, show: [title, note] }
`;
const files: ProjectFiles = { spec: SPEC };

const problems = (result: OperationResult) => {
  if (result.ok) throw new Error(`not refused: ${result.description}`);
  return result.diagnostics;
};
/** What the file on disk says at a problem's place. */
const onDiskAt = (text: string | undefined, d: { line: number; column: number }) =>
  text?.split("\n")[d.line - 1]?.slice(d.column - 1);

test("removing a field that is used gives no advice to add it back, on the line on disk", () => {
  const found = problems(applyOperation(files, "removeField", { model: "Task", field: "project" }));
  expect(found).toMatchObject([{ code: "missing-inverse" }]);
  expect(found[0]?.hint).toBeUndefined();
  expect(found[0]?.changed).toBeUndefined();
  expect(onDiskAt(SPEC, found[0] as never)).toBe("Task[]");
});

/** The booking example with one page named in the roles' file alone. */
const roleOnly: ProjectFiles = {
  spec: booking.spec.replace("[schedule, my-bookings, ", "[schedule, "),
  auth: booking.auth,
};
const pageGone = { path: ["pages", "my-bookings"], value: null };

test("removing a page that is used gives no near name, in the file that names it", () => {
  const found = problems(applyOperation(roleOnly, "editSpec", pageGone));
  expect(found.length).toBeGreaterThan(0);
  for (const d of found) {
    expect(d.file).toBe("smithable.auth.yml");
    expect(formatDiagnostic(d)).not.toContain("Did you mean");
    expect(onDiskAt(booking.auth, d)).toMatch(/^my-bookings/);
  }
});

test("a near name in the message itself goes too", () => {
  const found = problems(
    applyOperation(files, "editSpec", { path: ["models", "Task", "fields", "note"], value: null }),
  );
  expect(found.map((d) => d.message)).toEqual([
    'Outgoing "taskMade": Task has no field named "note".',
  ]);
  expect(onDiskAt(SPEC, found[0] as never)).toMatch(/note\] }$/);
});

test("a slip in what the change writes keeps its hint, and its line is said to be of that text", () => {
  const add = { model: "Task", field: "partOf", type: "Projct" };
  const [d] = problems(applyOperation(files, "addField", add));
  expect(d).toMatchObject({ hint: 'Did you mean "Project"?', changed: true });
  expect(formatDiagnostic(d as never)).toMatch(
    /^smithable\.yml:\d+:\d+ \(in the changed text\) {2}error {2}There is no model named "Projct"/,
  );
});

test("a change that only adds keeps the hints of what it does not fit", () => {
  const spec = SPEC.replace("tasks: Task[]", "title: string");
  const add = { model: "Project", field: "lines", type: "Lines[]" };
  const [d] = problems(applyOperation({ spec }, "addField", add));
  expect(d?.changed).toBe(true);
  // Taken out beside it, the same text is what the change wrote: its hint stays as well.
  const text = SPEC.replace("      notes: text\n", "").replace("crud: Project", "crud: Projct");
  expect(problems(applyOperation(files, "editSpec", { text }))).toContainEqual(
    expect.objectContaining({ hint: 'Did you mean "Project"?' }),
  );
});

test("a near name the change itself brings is offered where the old one is left", () => {
  const text = SPEC.replace(
    "  projects: { crud: Project }",
    "  projects: { crud: Project }\n  extra: { crud: Task, fields: [title] }",
  )
    .replace("      note: text", "      noted: text")
    .replace("      notes: text\n", "");
  const found = problems(applyOperation(files, "editSpec", { text }));
  expect(found.map((d) => d.message).join("\n")).toContain('Did you mean "noted"?');
});

test("a file given anew keeps the lines of the text given, and says so", () => {
  const text = `# My notes\n${SPEC.replace("crud: Project", "crud: Projct")}`;
  const [d] = problems(applyOperation(files, "editSpec", { text }));
  expect(onDiskAt(text, d as never)).toMatch(/^Projct/);
  expect(d?.changed).toBe(true);
});

test("a step of several is placed on disk, not in what the steps before it wrote", () => {
  const found = problems(
    applyOperations(files, [
      { op: "addField", args: { model: "Task", field: "size", type: "int" } },
      { op: "removeField", args: { model: "Task", field: "project" } },
    ]),
  );
  expect(onDiskAt(SPEC, found[0] as never)).toBe("Task[]");
  expect(found[0]?.changed).toBeUndefined();
});

test("a removal inside one line is told by what stands there, not by the line", () => {
  const spec = `smithable: 0.1
app: { name: Work }
models: { Task: { fields: { title: string!, project: Project! } }, Project: { fields: { name: string!, tasks: "Task[]" } } }
pages: { tasks: { crud: Task }, projects: { crud: Project } }
`;
  const [d] = problems(
    applyOperation({ spec }, "removeField", { model: "Task", field: "project" }),
  );
  expect(d?.hint).toBeUndefined();
  expect(onDiskAt(spec, d as never)).toMatch(/^"Task\[\]"/);
});

test("what was wrong before the change keeps its hint", () => {
  const content = "smithableContent: 0.1\npagess: {}\n";
  const remove = { model: "Task", field: "notes" };
  expect(applyOperation({ ...files, content }, "removeField", remove)).toMatchObject({
    message: "smithable.content.yml had errors before this change; fix them first.",
    diagnostics: [{ hint: 'Did you mean "pages"?', line: 2 }],
  });
});

test("a kind of record still used keeps the hint that says what to do first", () => {
  const found = problems(
    applyOperation(files, "editSpec", { path: ["models", "Project"], value: null }),
  );
  expect(found[0]).toMatchObject({
    code: "kind-still-used",
    hint: expect.stringContaining("first"),
  });
  expect(onDiskAt(SPEC, found[0] as never)).toMatch(/^Project/);
});

test("warnings and notes are no reason for a refusal", () => {
  const found = problems(applyOperation(roleOnly, "editSpec", pageGone));
  expect(found.every((d) => d.severity === "error")).toBe(true);
});

test("a text with an alias that stands for nothing is refused in words, not a crash", () => {
  const text = SPEC.replace("name: string!", "name: *nothing").replace("      notes: text\n", "");
  const found = problems(applyOperation(files, "editSpec", { text }));
  expect(found.map((d) => d.message).join("\n")).toContain("aliases");
  expect(found.every((d) => d.changed)).toBe(true);
});

test("a list or mapping left empty is placed where it stands on disk", () => {
  const spec = `smithable: 0.1
app: { name: Work }
models:
  Task: { fields: { title: string! } }
`;
  const args = { path: ["models", "Task"], value: null };
  const [d] = problems(applyOperation({ spec }, "editSpec", args));
  expect(d?.message).toBe('"models" must be a mapping of keys to values.');
  expect(onDiskAt(spec, d as never)).toMatch(/^Task: /);
});
