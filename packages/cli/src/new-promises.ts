// What Smith says of a first build's own promises (docs/design/first-build.md §2.11), beside the
// draft's assumptions: what the description or the app itself says is there and is not.
import { type Assumption, photosToAdd, unkeptPromises } from "@smithable/ai";

type Files = Record<string, string | undefined>;

const listed = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** Each promise the finished draft does not keep, by name, and the offer to add what can be. */
export function missingAssumption(files: Files, description: string): Assumption | undefined {
  const left = unkeptPromises(files, description);
  if (!left.length) return undefined;
  const add = left.filter((u) => u.fix).map((u) => u.what);
  return {
    part: "app",
    question: "Is anything missing from what this app says it has?",
    chosen: `A first version without ${listed(left.map((u) => (u.needs ? `${u.what} (${u.needs})` : u.what)))}.`,
    options: add.length ? [`Add ${listed(add)}`] : [],
  };
}

/** Photos that were promised and have a place, while no example record got one. */
export function photosAssumption(
  files: Files,
  description: string,
  pictures: readonly { model?: string }[],
): Assumption | undefined {
  const empty = photosToAdd(
    files,
    description,
    new Set(pictures.flatMap((p) => (p.model ? [p.model] : []))),
  );
  return empty.length
    ? {
        part: "app",
        question: "Where are the photos?",
        chosen: `No photos yet: ${listed(empty)} have a place for them, for you to add your own.`,
        options: [],
      }
    : undefined;
}
