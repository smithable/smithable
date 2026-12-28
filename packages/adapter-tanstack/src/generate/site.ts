import type { AuthIR, SpecIR, UxIR } from "@smithable/core";
import { publicArticles } from "../pages/articles.js";

/** Whether the app has a public site: a landing page, a public blog, or a public catalog at "/". */
export function hasSite(ir: SpecIR, auth: AuthIR, ux: UxIR): boolean {
  return ir.pages.some(
    (p) =>
      p.pattern.kind === "landing" ||
      ux.pages[p.id]?.frame === "site" ||
      publicArticles(p, { auth }) ||
      (p.route === "/" && p.pattern.kind === "crud" && auth.public.pages.includes(p.id)),
  );
}
