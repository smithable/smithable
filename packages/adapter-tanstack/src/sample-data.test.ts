import { type SpecIR, validateContent, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { sampleRows } from "./sample-data.js";

// An app with no samples of its own gets records in its own words (T5708).
const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Verkstan }
models:
  Kund:
    fields: { namn: string!, anteckning: text }
  Jobb:
    fields: { jobbtitle: string!, plats: string, detaljer: text, beskrivning: markdown }
pages:
  start: { crud: Kund }
  jobb: { crud: Jobb }
`,
}).ir as SpecIR;
const content = validateContent(
  {
    path: "smithable.content.yml",
    text: `smithableContent: 0.1
language: sv
models:
  Jobb: { label: iUppdrag, fields: { plats: { label: Adress } } }
`,
  },
  ir,
).content;

test("sample records speak the app's language and use its labels", () => {
  const [, job] = ir.models.map((model) => sampleRows(model, content)[0]);
  expect(job).toEqual({
    jobbtitle: "iUppdrag 1",
    plats: "Adress 1",
    detaljer: "En kort beskrivning av iUppdrag 1.",
    beskrivning: "En kort beskrivning av **iUppdrag 1**.\n\n- Vad det är\n- Vem det är för",
  });
  const said = JSON.stringify(ir.models.map((model) => sampleRows(model, content)));
  expect(said).not.toMatch(/short description|What it is|Prefers|Follow up|Jobb \d/);
});

test("a label's marks are text in a Markdown sample, not a link or formatting", () => {
  const marked = validateContent(
    {
      path: "smithable.content.yml",
      text: 'smithableContent: 0.1\nmodels:\n  Jobb: { label: "i[Visit](https://example.com)", fields: {} }\n',
    },
    ir,
  ).content;
  const job = ir.models.find((m) => m.name === "Jobb");
  const row = job && sampleRows({ ...job, fields: job.fields.slice(-1) }, marked)[0];
  expect(row?.beskrivning).toContain("**i\\[Visit\\](https://example.com) 1**");
});

test("a character reference in a label stays as written in a Markdown sample, a plain & as it is", () => {
  const job = ir.models.find((m) => m.name === "Jobb");
  const sample = (label: string) => {
    const text = `smithableContent: 0.1\nmodels:\n  Jobb: { label: ${JSON.stringify(label)}, fields: {} }\n`;
    const { content } = validateContent({ path: "smithable.content.yml", text }, ir);
    return job && sampleRows({ ...job, fields: job.fields.slice(-1) }, content)[0]?.beskrivning;
  };
  expect(sample("A&copy; &#169; &#xA9;")).toContain("**A\\&copy; \\&#169; \\&#xA9; 1**");
  expect(sample("Mat & dryck")).toContain("**Mat & dryck 1**");
});

test("a record of a model that refers to itself names the one before it, never itself", () => {
  const of = (type: string) => {
    const { ir } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Library }\nmodels:\n  Series:\n    fields: { name: string!, continues: ${type} }\npages:\n  series: { crud: Series }\n`,
    });
    return sampleRows((ir as SpecIR).models[0] as SpecIR["models"][number]).map((r) => r.continues);
  };
  expect(of("Series")).toEqual([null, 1, 2, 3, 4, 5, 6, 7]);
  // A required one has only itself to begin with.
  expect(of("Series!")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
});
