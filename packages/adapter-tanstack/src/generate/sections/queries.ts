import { kebab } from "@smithable/core";
import { queryContract, queryStub } from "../../actions.js";
import type { SectionGenerator } from "../../shared.js";
import { custom, generated } from "../file.js";

export const queries: SectionGenerator = {
  files: ({ ir, t }) =>
    ir.queries.flatMap((query) => [
      generated(`src/generated/queries/${kebab(query.name)}.ts`, queryContract(query, ir, t)),
      custom(`src/custom/queries/${kebab(query.name)}.ts`, queryStub(query, ir, t)),
    ]),
};
