import { createHash } from "node:crypto";
import {
  type CompletionRequest,
  checkSpecFiles,
  chooseMove,
  clarifyProject,
  draftProject,
  draftProjectByOperations,
  draftSamples,
  draftTranslation,
  type Provider,
  proposeChange,
  searchPhrases,
} from "@smithable/ai";
import { validateSpec, YamlEditor } from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { extractImageContexts } from "../image-context.js";
import { extractSiteFacts } from "../site-facts.js";
import { prepareWebsiteContext } from "../website-context.js";
import { NEUTRAL_WEBSITE_TEXT, repairWebsiteCopy } from "../website-copy.js";
import { digest } from "../website-input.js";

const spec = `smithable: 0.1
app: { name: Equipment Log, description: Track equipment inspections. }
models:
  Equipment:
    fields: { label: 'string!' }
pages:
  equipment: { crud: Equipment }
`;
function specIr() {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  if (!ir) throw new Error("The replay project spec is invalid.");
  return ir;
}
const ir = specIr();
const index = buildIndex({ ir, generated: {}, custom: [] });
const description =
  "Make an equipment inspection log named Equipment Log. Track equipment labels on an equipment list and detail page. Only the team uses it.";
const site = "https://equipment.example/";
const source =
  "Find practical workshop tools and inspection supplies for every routine maintenance job.";
const html = `<title>Workshop supplies</title><h1>Workshop supplies</h1><p>${source}</p><nav><a href="/tools">Tools</a><a href="/supplies">Supplies</a></nav><figure><img src="/workshop.jpg" alt="Hand tools arranged on a workbench"><figcaption>Hand tools on a workbench</figcaption></figure>`;
const corpus = {
  version: 1 as const,
  pages: [{ id: "home", text: source, sha256: digest(source) }],
};

export type Answer = {
  request: string;
  text: string;
  cutOff?: true;
};

// Include the full effective request and the provider identity. Callbacks affect the caller,
// never what the model sees. Only the digest is stored, so large prompts are not duplicated.
export function requestKey(provider: Provider, request: CompletionRequest): string {
  const { beforeRetry: _retry, onProgress: _progress, ...sent } = request;
  return createHash("sha256")
    .update(JSON.stringify([provider.name, provider.model, sent]))
    .digest("hex");
}

export const model = "claude-haiku-5-5";

// Each case returns whether the model's answer was usable for the requested step.
export const cases: Record<string, (provider: Provider) => Promise<boolean>> = {
  async change(provider) {
    const request =
      "Add an inspection interval in days to Equipment as an optional integer field named intervalDays.";
    const result = await proposeChange({
      request,
      files: { spec },
      context: buildContext(index, request),
      providers: [provider],
    });
    return result.kind === "change" && result.operations.some(({ op }) => op === "addField");
  },
  async question(provider) {
    const request = "How can I publish my equipment app?";
    const result = await proposeChange({
      request,
      files: { spec },
      context: buildContext(index, request),
      docs: [
        {
          title: "Publishing",
          url: "https://example.test/publishing",
          text: "Choose Review and publish in Studio.",
          score: 10,
        },
      ],
      providers: [provider],
    });
    return result.kind === "answer" && /publish/i.test(result.text);
  },
  async phrases(provider) {
    return (await searchPhrases(provider, "Hur får jag ut min app på nätet?")).some((phrase) =>
      /publish|deploy|host/i.test(phrase),
    );
  },
  async clarification(provider) {
    const result = await clarifyProject({
      description: "I need an app for lending workshop equipment, with a record of what is out.",
      starters: { inventory: { description: "List and manage equipment", models: ["Equipment"] } },
      providers: [provider],
    });
    return result.starter === "inventory";
  },
  async draftOperations(provider) {
    const result = await draftProjectByOperations({ description, providers: [provider] });
    return result.kind === "draft" && checkSpecFiles(result.files).length === 0;
  },
  async draftFiles(provider) {
    const result = await draftProject({
      description,
      starter: { "smithable.yml": spec },
      providers: [provider],
    });
    return result.kind === "draft" && checkSpecFiles(result.files).length === 0;
  },
  async websiteReading(provider) {
    const result = await prepareWebsiteContext(
      {
        version: 1,
        facts: extractSiteFacts(html, site),
        sourceCorpus: corpus,
        images: extractImageContexts(html, site, "home"),
        originals: [],
        authorization: { id: "fixture", site, images: false },
      },
      true,
      [provider],
      () => {},
    );
    return result.interpretations.length > 0;
  },
  async websiteCopy(provider) {
    const file = "smithable.content.yml";
    const result = await repairWebsiteCopy(
      { [file]: JSON.stringify({ title: source }) },
      corpus,
      "A workshop supply shop sells hand tools and inspection supplies.",
      [provider],
    );
    const title = new YamlEditor(result[file] ?? "").get(["title"]);
    return typeof title === "string" && title !== source && title !== NEUTRAL_WEBSITE_TEXT;
  },
  async translation(provider) {
    const result = await draftTranslation({
      texts: { title: "Inspect {equipment}" },
      from: "en",
      to: "sv",
      providers: [provider],
    });
    return /\{equipment\}/.test(result.texts.title ?? "");
  },
  async sampleRecords(provider) {
    const result = await draftSamples({
      description,
      ir,
      count: 2,
      today: "2026-01-15",
      providers: [provider],
    });
    return result.samples.Equipment?.length === 2;
  },
  async newTexts(provider) {
    const request =
      'Write these visitor texts again with new wording and the same meaning, as one setTexts with exactly these keys and nothing else: pages.home.hero.title. Now: {"title":"Track workshop equipment"}.';
    const result = await proposeChange({
      request,
      files: {
        spec: `${spec}  home: { route: /, landing: { hero: {} } }\n`,
        content:
          "smithableContent: 0.1\nlanguage: en\npages:\n  home:\n    hero: { title: Track workshop equipment }\n",
      },
      context: buildContext(index, request),
      providers: [provider],
    });
    return (
      result.kind === "change" &&
      result.operations.length === 1 &&
      result.operations[0]?.op === "setTexts"
    );
  },
  async sampleMove(provider) {
    const result = await chooseMove({
      person: { name: "Visitor", persona: "A technician who checks the equipment list." },
      summary: "A workshop equipment log",
      recent: [],
      moves: [{ id: "open-equipment", kind: "open", page: "equipment", route: "/equipment" }],
      provider,
    });
    return "move" in result && result.move === "open-equipment";
  },
};
