// A fixed choice's values at a path, narrowed by the spec around it (the Narrowed context's value).

import type { EditableFile } from "@smithable/core";
import type { Project } from "../api";
import { valuesFor } from "./spec-form";
import { type Path, read } from "./spec-keys";

export const narrowedOf = (files: Project["files"], file: EditableFile) => {
  const spec = read(files.spec);
  return (path: Path, values: string[]) => valuesFor(file, path, values, spec);
};
