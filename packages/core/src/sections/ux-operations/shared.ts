// What several of the ux file's operations (../ux-operations.ts) share.
import type { SpecIR } from "../../ir.js";
import { OperationError } from "../../operation.js";

export const pageNamed = (ir: SpecIR, page: string) => {
  if (!ir.pages.some((p) => p.id === page))
    throw new OperationError(`There is no page named "${page}".`);
};
