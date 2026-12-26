// What several of the ux file's operations (../ux-operations.ts) share.

import type { SpecIR } from "../../ir.js";
import { noSuch } from "../../plain.js";

export const pageNamed = (ir: SpecIR, page: string) => {
  if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
};
