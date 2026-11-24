import { type ContentIR, emptyContent, humanize } from "@smithable/core";
import { StudioOverlay } from "./StudioOverlay";

type Picture = NonNullable<ContentIR["logo"]>;
type SectionSpot = { page: string; section: string };
type MediaUse =
  | { kind: "logo" }
  | (SectionSpot &
      (
        | { kind: "section" | "film" }
        | { kind: "item"; item: number }
        | { kind: "tile"; tile: string }
      ));
type Asset = {
  kind: "image" | "video";
  src: string;
  thumbnail: string;
  uses: MediaUse[];
};

/** Each project asset appears once, with every placement in the validated content. */
export function projectMedia(content?: ContentIR): Asset[] {
  if (!content) return [];
  const assets = new Map<string, Asset>();
  const add = (kind: Asset["kind"], src: string, thumbnail: string, use: MediaUse) => {
    const key = `${kind}:${src}`;
    const asset = assets.get(key);
    if (asset) asset.uses.push(use);
    else assets.set(key, { kind, src, thumbnail, uses: [use] });
  };
  const image = (picture: Picture | undefined, use: MediaUse) => {
    if (picture) add("image", picture.src, picture.src, use);
  };
  image(content.logo, { kind: "logo" });
  for (const [page, pageContent] of Object.entries(content.pages)) {
    for (const [section, part] of Object.entries(pageContent.sections ?? {})) {
      image(part.image, { kind: "section", page, section });
      if (part.image?.film)
        add("video", part.image.film.src, part.image.src, { kind: "film", page, section });
      for (const [item, entry] of (part.items ?? []).entries()) {
        if (entry.image && typeof entry.image === "object" && !Array.isArray(entry.image))
          image(entry.image, { kind: "item", page, section, item });
      }
      for (const [tile, entry] of Object.entries(part.tiles ?? {}))
        image(entry.image, { kind: "tile", page, section, tile });
    }
  }
  return [...assets.values()];
}

function placement(content: ContentIR, use: MediaUse) {
  if (use.kind === "logo") return "App-wide logo";
  const page = content.pages[use.page];
  const title = page?.title ?? humanize(use.page);
  const section = page?.sections?.[use.section]?.title ?? humanize(use.section);
  const detail =
    use.kind === "film"
      ? " · Video"
      : use.kind === "item"
        ? ` · Picture ${use.item + 1}`
        : use.kind === "tile"
          ? ` · ${content.pages[use.tile]?.title ?? humanize(use.tile)} tile`
          : "";
  return `${title} · ${section}${detail}`;
}

export function ProjectMedia({
  content = emptyContent(),
  narrow,
  onClose,
}: {
  content?: ContentIR;
  narrow: boolean;
  onClose: () => void;
}) {
  const assets = projectMedia(content);
  return (
    <StudioOverlay
      name="project-media"
      title="Photos & videos"
      narrow={narrow}
      width="wide"
      modal
      onClose={onClose}
    >
      <div className="p-4">
        {assets.length === 0 ? (
          <p className="text-sm text-muted">No photos or videos are placed on your pages yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {assets.map((asset) => (
              <li key={`${asset.kind}:${asset.src}`} className="flex items-start gap-3 py-3">
                <img
                  src={`/api/${asset.thumbnail}`}
                  alt=""
                  loading="lazy"
                  className="h-14 w-20 shrink-0 rounded border border-line bg-subtle object-contain"
                />
                <div className="min-w-0">
                  <p className="break-all text-sm font-medium">{asset.src.split("/").at(-1)}</p>
                  <ul className="mt-1 space-y-0.5 text-sm text-muted" aria-label="Used in">
                    {asset.uses.map((use) => (
                      <li key={JSON.stringify(use)}>{placement(content, use)}</li>
                    ))}
                  </ul>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </StudioOverlay>
  );
}
