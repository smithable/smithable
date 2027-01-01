export const BUSINESS_SUBJECT_GUIDANCE =
  'Optionally include "businessSubject": what the business is in one or two plain English words (bakery, boat hire, hairdresser), even if the app is in another language. Omit it when unclear.';

/** An optional label from a model answer or saved draft. */
export function cleanBusinessSubject(value: unknown): string | undefined {
  if (typeof value !== "string" || /[^\p{L} ]/u.test(value)) return;
  const label = value.trim().replace(/ +/g, " ");
  if (label && label.length <= 32 && label.split(" ").length <= 2) return label.toLowerCase();
}
