import { parse } from "yaml";

/** A model's sample records (samples/<Model>.yml), or none when the file is missing or broken. */
export function sampleRecordsOf(
  samples: Record<string, string>,
  model: string,
): Record<string, unknown>[] {
  try {
    const list = parse(samples[model] ?? "");
    return Array.isArray(list)
      ? list.filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object")
      : [];
  } catch {
    return [];
  }
}
