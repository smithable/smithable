// Smithable app kit: a picture shown whole. Previous and next when there are several (a landing
// page's gallery, a record's pictures). To change it, copy this file into src/custom/components/
// and edit the copy.
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useRef } from "react";
import { buttonVariants } from "#/components/ui/button";
import { AiMarked, type PictureKind } from "./AiMark";
import { w } from "./words";

/** Beside the picture, its caption and the buttons: the room around them, the dialog's own included. */
const beside = (target: EventTarget) =>
  !(target as Element).closest('img, [data-part="picture-caption"], [data-part="picture-buttons"]');

/** Shared full-image view: native focus/Escape plus gallery previous/next. */
export function PictureDialog({
  dialog,
  pictures,
  open,
  show,
  onClose,
}: {
  dialog: React.RefObject<HTMLDialogElement | null>;
  pictures: {
    image: { src: string; alt: string; generated?: boolean; kind?: PictureKind };
    caption?: string;
    /** Something to do under the caption (a record's Open). */
    action?: React.ReactNode;
  }[];
  /** The picture shown; outside the list (-1), none. */
  open: number;
  show: (index: number) => void;
  /** Called once the dialog closed, whichever way. */
  onClose?: () => void;
}) {
  const current = pictures[open];
  // A press that starts on the picture and ends beside it (a drag) is no click beside it.
  const pressed = useRef(false);
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-label={current?.image.alt}
      className="m-auto max-h-[92vh] w-[min(1200px,94vw)] bg-transparent p-0 backdrop:bg-black/85"
      onPointerDown={(e) => {
        pressed.current = beside(e.target);
      }}
      onClick={(e) => pressed.current && beside(e.target) && dialog.current?.close()}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") show(open + 1);
        if (e.key === "ArrowLeft") show(open - 1);
      }}
    >
      {current && (
        <figure className="relative">
          {/* As wide as the picture, so the mark sits on its corner. */}
          <AiMarked
            generated={current.image.generated}
            kind={current.image.kind}
            full
            className="mx-auto w-fit"
          >
            <img
              data-photo="full"
              src={current.image.src}
              alt={current.image.alt}
              // Never rounder than a card: fully round corners would cut the picture's ends away.
              className="mx-auto block max-h-[80vh] max-w-full rounded-[min(var(--picture-radius,var(--radius-lg)),var(--radius-lg))] object-contain"
            />
          </AiMarked>
          {(current.caption || current.action) && (
            <figcaption
              data-part="picture-caption"
              className="mx-auto mt-3 flex w-fit justify-center gap-3 text-center text-white"
            >
              {current.caption}
              {current.action}
            </figcaption>
          )}
          <div data-part="picture-buttons" className="mx-auto mt-3 flex w-fit justify-center gap-2">
            {pictures.length > 1 && (
              <button
                type="button"
                aria-label={w.previousPicture}
                className={buttonVariants({ variant: "secondary", size: "icon" })}
                onClick={() => show(open - 1)}
              >
                <ChevronLeft aria-hidden />
              </button>
            )}
            <button
              type="button"
              aria-label={w.close}
              className={buttonVariants({ variant: "secondary", size: "icon" })}
              onClick={() => dialog.current?.close()}
            >
              <X aria-hidden />
            </button>
            {pictures.length > 1 && (
              <button
                type="button"
                aria-label={w.nextPicture}
                className={buttonVariants({ variant: "secondary", size: "icon" })}
                onClick={() => show(open + 1)}
              >
                <ChevronRight aria-hidden />
              </button>
            )}
          </div>
        </figure>
      )}
    </dialog>
  );
}
