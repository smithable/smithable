export const BUSINESS_SUBJECT_GUIDANCE =
  'Optionally include "businessSubject": what the business is in one or two plain English words (bakery, boat hire, hairdresser), even if the app is in another language. Omit it when unclear.';

export const BUSINESS_SUBJECT_LANGUAGE =
  '\n\nAlways write businessSubject in English, translating the business type when the brief uses another language ("bageri" is "bakery").';

/** An optional label from a model answer or saved draft. */
export function cleanBusinessSubject(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const normalized = value.toLowerCase().normalize("NFC");
  if (/[^\p{L} ]/u.test(normalized)) return;
  const label = normalized.trim().replace(/ +/g, " ");
  if (label && label.length <= 32 && label.split(" ").length <= 2) return label;
}
