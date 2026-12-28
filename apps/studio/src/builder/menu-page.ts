// Which page's menu Look offers beside the whole app's (T4299): the page the preview shows, with
// the controls that take effect on it. A landing page has its own target in Look, an onboarding
// page and a page with no frame draw no menu, a public blog and a page in the site's frame take a
// placement only (the top bar has no Side and follows Header style), any other page, a protected
// blog included, is in the workspace shell with placement, Side and background.
import type { Spec } from "../engine";
import { pageForPreviewPath } from "./preview-follow";

export function openMenuPage(
  spec: Spec,
  previewPath: string,
): { id: string; siteFrame: boolean } | undefined {
  if (!spec.ir) return;
  const id = pageForPreviewPath(spec.ir, previewPath, spec.content?.languages);
  const page = spec.ir.pages.find((candidate) => candidate.id === id);
  if (!page || ["landing", "onboarding"].includes(page.pattern.kind)) return;
  const frame = spec.ux?.pages[page.id]?.frame;
  if (frame === "none") return;
  const publicBlog =
    page.pattern.kind === "articles" && !!spec.auth?.public.pages.includes(page.id);
  return { id: page.id, siteFrame: publicBlog || frame === "site" };
}
