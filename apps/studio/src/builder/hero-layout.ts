// A hero's layout choice as the operations that make it (T4144). The shapes behind the headline
// are a field look, and a field goes on a plain hero, so choosing one is the plain layout and the
// field in one change (one undo); the hero's picture is never touched, and a picture layout takes
// the field away by itself (setSectionLook). Plain after a shape takes the shape away.
import { SHAPE_LOOKS } from "@smithable/core";

export type HeroOp = { op: "setSectionLook"; args: Record<string, string> };

/** The operations for choosing `value` among a hero's layouts and shapes, from what it shows now. */
export function heroLayoutOps(
  page: string,
  section: string,
  value: string,
  shownNow: string,
): HeroOp[] {
  const look = (key: string, to: string): HeroOp => ({
    op: "setSectionLook",
    args: { page, section, key, value: to },
  });
  if (SHAPE_LOOKS.includes(value)) return [look("layout", "plain"), look("field", value)];
  // Already plain, with a shape on it: only the field goes.
  if (value === "plain" && SHAPE_LOOKS.includes(shownNow)) return [look("field", "none")];
  return [look("layout", value)];
}
