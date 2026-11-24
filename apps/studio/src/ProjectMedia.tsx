import { type ContentImage, type ContentIR, emptyContent, humanize } from "@smithable/core";
import { useEffect, useId, useState } from "react";
import { api } from "./api";
import { fileRefusal, PICTURE_TYPES, pictureName } from "./builder/SectionPicture";
import { StudioOverlay } from "./StudioOverlay";
import { Button } from "./ui";

type SectionSpot = { page: string; section: string };
type PictureSpot = SectionSpot & ({ kind: "section" } | { kind: "item"; item: number });
type MediaUse =
  | { kind: "logo" }
  | PictureSpot
  | (SectionSpot & ({ kind: "film" } | { kind: "tile"; tile: string }));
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
  const image = (picture: ContentImage | undefined, use: MediaUse) => {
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

function pictureAt(content: ContentIR, use: PictureSpot): ContentImage | undefined {
  const section = content.pages[use.page]?.sections?.[use.section];
  const image = use.kind === "section" ? section?.image : section?.items?.[use.item]?.image;
  return typeof image === "object" && !Array.isArray(image) ? image : undefined;
}

type PictureReplacement = {
  use: PictureSpot;
  label: string;
  expectedSrc: string;
  alt: string;
  revision: string;
  project: string;
};

function PictureReplacementForm({
  target,
  busy,
  onSave,
  onCancel,
}: {
  target: PictureReplacement;
  busy: boolean;
  onSave: (file: File, alt: string) => void;
  onCancel: () => void;
}) {
  const [alt, setAlt] = useState(target.alt);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState<string>();
  const altId = useId();
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <form
      className="mt-3 space-y-3 rounded border border-line p-3"
      aria-label={`Replace photo at ${target.label}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (file && alt.trim() && !busy) onSave(file, alt.trim());
      }}
    >
      <p className="text-sm font-medium">{target.label}</p>
      <div className="flex flex-wrap items-center gap-3">
        <figure>
          <img
            src={`/api/${target.expectedSrc}`}
            alt={target.alt}
            className="h-16 w-24 object-contain"
          />
          <figcaption className="text-xs text-muted">Current</figcaption>
        </figure>
        {file && preview && (
          <figure>
            <img src={preview} alt={alt.trim()} className="h-16 w-24 object-contain" />
            <figcaption className="text-xs text-muted">Proposed</figcaption>
          </figure>
        )}
      </div>
      <label className="block text-sm">
        Choose a photo
        <input
          type="file"
          accept=".webp,.avif,.png,.jpg,.jpeg"
          className="mt-1 block w-full text-sm"
          disabled={busy}
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            const refusal = chosen && fileRefusal(chosen);
            setPreview(undefined);
            setFile(refusal ? undefined : chosen);
            setError(refusal);
            event.target.value = "";
          }}
        />
      </label>
      <label htmlFor={altId} className="block text-sm">
        What the new photo shows
      </label>
      <input
        id={altId}
        value={alt}
        onChange={(event) => setAlt(event.target.value)}
        className="w-full rounded border border-line bg-panel px-2 py-1 text-sm"
        disabled={busy}
      />
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || !file || !alt.trim()}>
          Apply replacement
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function ProjectMedia({
  content = emptyContent(),
  narrow,
  revision,
  project,
  refresh,
  onClose,
}: {
  content?: ContentIR;
  narrow: boolean;
  revision?: string;
  project?: string;
  refresh: () => Promise<unknown>;
  onClose: () => void;
}) {
  const assets = projectMedia(content);
  const [target, setTarget] = useState<PictureReplacement>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async (file: File, alt: string) => {
    if (!target || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(new Error("This file could not be read."));
        reader.readAsDataURL(file);
      });
      const { use, revision, project, expectedSrc } = target;
      const src = pictureName(
        use.page,
        use.section,
        PICTURE_TYPES[file.type] as string,
        Date.now(),
      );
      const result = await api.lookChange(
        "setSectionPicture",
        {
          page: use.page,
          section: use.section,
          ...(use.kind === "item" ? { item: use.item } : {}),
          src,
          alt,
          was: expectedSrc,
        },
        revision,
        project,
        { path: `public/${src}`, data },
      );
      if (!result.ok) throw new Error(result.output);
      setTarget(undefined);
      await refresh();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <StudioOverlay
      name="project-media"
      title="Photos & videos"
      narrow={narrow}
      width="wide"
      modal
      canClose={!busy}
      onClose={onClose}
    >
      <div className="p-4">
        {target ? (
          <PictureReplacementForm
            key={JSON.stringify(target.use)}
            target={target}
            busy={busy}
            onSave={(file, alt) => void save(file, alt)}
            onCancel={() => {
              setError(undefined);
              setTarget(undefined);
            }}
          />
        ) : assets.length === 0 ? (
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
                    {asset.uses.map((use) => {
                      const label = placement(content, use);
                      const key = JSON.stringify(use);
                      return (
                        <li key={key} className="flex flex-wrap items-center gap-2">
                          {label}
                          {(use.kind === "section" || use.kind === "item") &&
                            project &&
                            revision && (
                              <Button
                                type="button"
                                variant="ghost"
                                disabled={busy}
                                aria-label={`Replace photo at ${label}`}
                                onClick={() => {
                                  setError(undefined);
                                  setTarget({
                                    use,
                                    label,
                                    expectedSrc: asset.src,
                                    alt: pictureAt(content, use)?.alt ?? "",
                                    revision,
                                    project,
                                  });
                                }}
                              >
                                Replace
                              </Button>
                            )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {error}
          </p>
        )}
      </div>
    </StudioOverlay>
  );
}
