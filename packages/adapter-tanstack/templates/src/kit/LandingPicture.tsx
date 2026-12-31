// Smithable app kit: a landing section's own picture, beside its content or behind it. To change it,
// copy this file into src/custom/components/ and edit the copy.
import { cn } from "#/lib/utils";
import { AiMarked } from "./AiMark";
import type { LandingImage } from "./LandingSection";

/** A section's picture and where it stands: beside the content from a wide screen, or behind it. */
export type PlacedPicture = LandingImage & { at: "right" | "left" | "behind" };

/**
 * What the section's own element takes for its picture. Behind the content: the frame of a section
 * on a photo, its cards, lines and buttons in that photo's light on dark (data-band). Beside it: two
 * columns from lg, the heading over the content in one and the picture as tall as they are in the
 * other, with fewer cards side by side in the half.
 */
export function pictureSection(
  picture: PlacedPicture | undefined,
  onPhoto: (image: LandingImage) => object,
  className: string,
) {
  if (!picture) return {};
  if (picture.at === "behind") return { ...onPhoto(picture), "data-band": "photo" };
  return {
    className: cn(
      className,
      "[&>*]:min-w-0 lg:grid lg:grid-cols-2 lg:grid-rows-[auto_auto_auto_minmax(16rem,1fr)] lg:gap-x-12",
      // The content in the last row, which takes the height the heading leaves.
      "lg:[&>:nth-last-child(2)]:row-start-4",
      picture.at === "left" && "lg:[&>:not(figure)]:col-start-2",
      "lg:[&_ul]:grid-cols-1 lg:data-[layout=grid]:[&_ul]:grid-cols-2 xl:data-[layout=cards]:[&_ul]:grid-cols-2",
    ),
  };
}

/** The picture beside the content: after it for a screen reader and on a phone, whatever its side. */
export function BesidePicture({ picture }: { picture: PlacedPicture }) {
  const fill = "absolute inset-0 size-full";
  return (
    <figure
      data-part="section-picture"
      className={cn(
        "relative mt-8 aspect-[3/2] overflow-hidden rounded-[min(var(--picture-radius,var(--radius-lg)),var(--radius-lg))] bg-muted lg:row-span-4 lg:row-start-1 lg:mt-0 lg:aspect-auto",
        picture.at === "left" ? "lg:col-start-1" : "lg:col-start-2",
      )}
    >
      <AiMarked generated={picture.generated} kind={picture.kind} className={fill}>
        <img
          data-photo="full"
          src={picture.src}
          alt={picture.alt}
          srcSet={picture.srcSet}
          sizes={picture.srcSet && "(min-width: 1024px) 50vw, 100vw"}
          loading="lazy"
          className={cn(fill, "object-cover [--photo-radius:var(--radius-lg)]")}
        />
      </AiMarked>
    </figure>
  );
}
