import { spawnSync } from "node:child_process";
import { type Assumption, closeShared, type DraftedSamples, sampledModels } from "@smithable/ai";
import {
  fitSamples,
  reservedDomain,
  type SpecIR,
  sampleFileText,
  validateSpec,
  YamlEditor,
} from "@smithable/core";
import type { Io } from "./io.js";
import { childOptions } from "./secrets.js";

/** The project's files with the app named `name` (a name someone typed wins over a draft's). */
/** The project's files with `address` as the only administrator, when the app has sign-in. */
export function administered(
  files: Record<string, string>,
  address: string,
): Record<string, string> {
  const auth = new YamlEditor(files["smithable.auth.yml"] ?? "");
  if (!auth.has(["signIn"]) || auth.get(["signIn"]) === "none") return files;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return files;
  if (auth.has(["admins"])) auth.set(["admins"], [address.toLowerCase()]);
  else auth.add([], "admins", [address.toLowerCase()]);
  return { ...files, "smithable.auth.yml": auth.text };
}

/** The Git user's email address, when Git is there and knows one. */
export function gitEmail(): string | undefined {
  const result = spawnSync("git", ["config", "user.email"], {
    ...childOptions(),
    encoding: "utf8",
  });
  const address = result.status === 0 ? result.stdout.trim() : "";
  return address || undefined;
}

export const sampleModel = (path: string) => path.replace(/^.*[\\/]/, "").replace(/\.ya?ml$/, "");

/**
 * Drafted sample records as samples/<Model>.yml files, each record's picture fields given the
 * model's own pictures in turn (the library's, marked as an AI's; or the page's with
 * --with-pictures), so a dish shows a dish. A model without fitting pictures leaves them out.
 */
export function sampleFiles(
  samples: DraftedSamples,
  ir: SpecIR,
  pictures: { file: string; alt: string; model?: string; generated?: boolean }[],
  fromPage = false,
): { path: string; text: string }[] {
  return Object.entries(samples).flatMap(([name, rows]) => {
    const model = ir.models.find((m) => m.name === name);
    if (!model) return [];
    const pool = fromPage
      ? pictures.map((p) => ({ file: p.file, alt: p.alt }))
      : pictures
          .filter((p) => p.model === name)
          .map((p) => ({
            file: p.file.replace(/^samples\//, ""),
            alt: p.alt,
            // A photograph kept from the old records stays one; a library pick is generated.
            generated: p.generated ?? true,
          }));
    const records = rows.map((row, i) => {
      const record: Record<string, unknown> = { ...row };
      const picture = pool[i % (pool.length || 1)];
      if (picture)
        for (const field of model.fields) {
          if (field.type.kind !== "scalar") continue;
          // A copy each: one object written twice would be a YAML alias.
          if (field.type.name === "picture") record[field.name] = { ...picture };
          if (field.type.name === "pictures") record[field.name] = [{ ...picture }];
        }
      return record;
    });
    return [
      {
        path: `samples/${name}.yml`,
        text: sampleFileText(
          records,
          "Sample records drafted with the app; change or remove them freely.",
        ),
      },
    ];
  });
}

/** Whether the runtime knows a time zone's name. */
export function knownZone(name: unknown): boolean {
  if (typeof name !== "string" || !name) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/**
 * A new app's time zone where its spec names none, so it does not run on UTC unawares (A 220): the
 * one given, over a starter's too; else the machine's unless that is UTC, where a starter's own
 * zone stays. An app with no pages is only an API, and no one's clock is guessed for it.
 */
export function withTimeZone(
  files: Record<string, string>,
  given?: string,
  machine = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Record<string, string> {
  const spec = new YamlEditor(files["smithable.yml"] ?? "");
  if (!spec.has(["app", "name"])) return files;
  const said = spec.has(["app", "timezone"]);
  if (given) {
    if (said) spec.set(["app", "timezone"], given);
    else spec.add(["app"], "timezone", given);
    return { ...files, "smithable.yml": spec.text };
  }
  if (said || /^(Etc\/)?(UTC|UCT|GMT|Universal|Zulu)$/.test(machine)) return files;
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  if (!ir?.pages.length) return files;
  spec.add(["app"], "timezone", machine);
  return { ...files, "smithable.yml": spec.text };
}

export function named(files: Record<string, string>, name: string): Record<string, string> {
  const spec = new YamlEditor(files["smithable.yml"] ?? "");
  if (!spec.has(["app", "name"])) return files;
  spec.set(["app", "name"], name);
  return { ...files, "smithable.yml": spec.text };
}

/**
 * The example records of a drafted app: only those drafted for it and that fit its models. The
 * note says once when a kind of record a first build fills has none, so generated rows take
 * its place; it names no model, as a site's words may be in one.
 */
export function exampleRecords(
  samples: DraftedSamples,
  ir: SpecIR,
  pictures: Parameters<typeof sampleFiles>[2],
  fromPage = false,
): { files: { path: string; text: string }[]; note: string } {
  const files = fitSamples(sampleFiles(samples, ir, pictures, fromPage), ir);
  const written = new Set(files.map((f) => sampleModel(f.path)));
  const wanted = sampledModels(ir);
  const missing = wanted.filter((m) => !written.has(m.name)).length;
  const note =
    missing === 0
      ? ""
      : missing === wanted.length
        ? "No example records could be written for this app, so it starts with simple made-up ones.\n"
        : `No example records could be written for ${missing} of its ${wanted.length} kinds of records, so ${missing === 1 ? "that one starts" : "those start"} with simple made-up ones.\n`;
  return { files, note };
}

/**
 * A starter's allowedDomains are sample content, like its admin: on a domain nobody has
 * (acme.example) they are taken out. A shared app that anyone could then sign up to and read is
 * made invite-only, as a draft is (closeShared): a team page and setSignUp invited.
 */
export function withoutSampleDomains(
  files: Record<string, string>,
  io: Io,
): Record<string, string> {
  const text = files["smithable.auth.yml"];
  if (!text) return files;
  const auth = new YamlEditor(text);
  const path = ["signIn", "allowedDomains"];
  const domains = auth.has(path) ? (auth.get(path) as unknown) : undefined;
  if (
    !Array.isArray(domains) ||
    !domains.length ||
    !domains.every((d) => reservedDomain(String(d)))
  )
    return files;
  auth.removeAndPrune(path, 1);
  const project = {
    spec: files["smithable.yml"] ?? "",
    auth: auth.text,
    content: files["smithable.content.yml"],
    ux: files["smithable.ux.yml"],
  };
  const closed = closeShared(project, []);
  io.out(
    `The starter let only ${domains.join(" and ")} addresses sign in (${domains.length > 1 ? "sample domains" : "a sample domain"} no one has); that limit is gone.${
      closed !== project
        ? " So that not anyone may sign up and read everything, only invited people and the administrator may sign in (the team page invites them; smithable op setSignUp anyone opens it)."
        : ""
    }\n`,
  );
  return {
    ...files,
    "smithable.yml": closed.spec,
    "smithable.auth.yml": closed.auth ?? auth.text,
    ...(closed.content !== undefined ? { "smithable.content.yml": closed.content } : {}),
    ...(closed.ux !== undefined ? { "smithable.ux.yml": closed.ux } : {}),
  };
}

/** Unknown choices keep the starter's behavior until the owner changes them. */
export function defaultAssumptions(
  starter: string,
  questions: { question: string; options: string[] }[],
): Assumption[] {
  return questions.map((question) => ({
    part: "app",
    question: question.question,
    chosen: `Keep the ${starter} starter's default where the supplied facts do not answer this. This choice is unconfirmed.`,
    options: question.options,
  }));
}
