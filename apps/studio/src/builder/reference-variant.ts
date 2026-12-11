import type { Path } from "./spec-keys";

export function referenceVariant(path: Path) {
  return (
    (path[0] === "models" &&
      ((path.length === 4 && path[2] === "capacity" && path[3] === "max") ||
        (path.length === 4 && path[2] === "schedule" && path[3] === "away"))) ||
    (path[0] === "pages" &&
      path.length === 3 &&
      ["calendar", "articles", "period"].includes(String(path[2]))) ||
    (path[0] === "outgoing" && path.length === 3 && path[2] === "to")
  );
}
