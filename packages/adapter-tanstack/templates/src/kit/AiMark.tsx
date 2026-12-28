// Smithable app kit: the EU's common icon for AI-generated content on a picture an AI made that
// could pass for a photograph, drawn from the EU's own files, unaltered, so no app loads it. It
// sits in the picture's bottom right corner, away from menus and
// buttons, with nothing over it, and is one badge: on a small picture the basic icon alone; on one
// across the page the EU's worded label ("AI GENERATED") in English, and in another language the
// icon with the app's own words joined to it. A picture under a
// hero's wash is marked where a part of it is shown clear, text over it or not (HeroMark); one
// darkened evenly is not. A theme's picture treatment does not lift the mark: a tinted
// photograph can still pass for one. A maker's own pictures are marked only when they say so. Each mark
// says its picture's kind (data-kind): the theme hides a drawn one's while the owner has not
// chosen (aiBadge unsaid in the app's presentation settings), and every one when the owner
// switched the badge off (aiBadge: false); a picture without a kind counts as looking real.
import type { ReactNode } from "react";
import { cn } from "#/lib/utils";
import { language, w } from "./words";

/** What a picture is, as the image library said when it was placed (picture-kinds.md §2). */
export type PictureKind = "ai-realistic" | "ai-drawn" | "photograph";

/** The EU's basic icon, its own paths; the view box is the disc's square. */
function AiIcon({ className, label }: { className: string; label?: string }) {
  return (
    <svg
      viewBox="89.28 100.72 365.49 365.49"
      className={cn("shrink-0", className)}
      role="img"
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path
        fill="#000"
        fillRule="evenodd"
        d="M272.03,100.72c100.92,0,182.74,81.82,182.74,182.75s-81.82,182.74-182.74,182.74-182.75-81.82-182.75-182.74,81.82-182.75,182.75-182.75"
      />
      <path
        fill="#fff"
        d="M170.79,353.74c-1.08,0-2.05-.43-2.92-1.31-.88-.87-1.31-1.84-1.31-2.92,0-.67.07-1.27.2-1.81l47.34-129.32c.4-1.48,1.24-2.79,2.52-3.93,1.27-1.14,3.05-1.71,5.34-1.71h29.81c2.28,0,4.06.57,5.34,1.71,1.27,1.14,2.11,2.45,2.52,3.93l47.14,129.32c.27.54.4,1.14.4,1.81,0,1.08-.44,2.05-1.31,2.92s-1.91,1.31-3.12,1.31h-24.78c-2.01,0-3.52-.5-4.53-1.51-1.01-1.01-1.65-1.91-1.91-2.72l-7.86-20.55h-53.78l-7.65,20.55c-.27.81-.88,1.71-1.81,2.72-.94,1.01-2.55,1.51-4.83,1.51h-24.78ZM218.13,299.96h37.47l-18.93-53.18-18.53,53.18Z"
      />
      <path
        fill="#fff"
        d="M328.11,353.74c-1.48,0-2.69-.47-3.63-1.41-.94-.94-1.41-2.15-1.41-3.63v-130.93c0-1.48.47-2.68,1.41-3.63s2.15-1.41,3.63-1.41h26.99c1.48,0,2.68.47,3.63,1.41.94.94,1.41,2.15,1.41,3.63v130.93c0,1.48-.47,2.69-1.41,3.63-.94.94-2.15,1.41-3.63,1.41h-26.99Z"
      />
    </svg>
  );
}

/**
 * The EU's worded label in English ("AI GENERATED"), its own paths, unaltered; the view box is the
 * label's own pill, 5.2 to 1.
 */
function AiLabel({ className, label }: { className: string; label: string }) {
  return (
    <svg
      viewBox="207.3 144.36 1384.24 266.41"
      className={cn("shrink-0", className)}
      role="img"
      aria-label={label}
    >
      <path
        fill="#000"
        fillRule="evenodd"
        d="M352.84,410.77h1093.16c85.55,0,145.54-59.94,145.54-133.2h0c0-73.27-59.99-133.21-145.54-133.21H352.84c-85.55,0-145.54,59.94-145.54,133.2h0c0,73.26,64.99,133.2,150.54,133.2"
      />
      <path
        fill="#fff"
        d="M326.09,341c-.98,0-1.87-.4-2.66-1.19-.8-.8-1.19-1.68-1.19-2.66,0-.61.06-1.16.18-1.65l43.18-117.96c.37-1.35,1.13-2.54,2.3-3.58,1.16-1.04,2.79-1.56,4.87-1.56h27.19c2.08,0,3.7.52,4.87,1.56,1.16,1.04,1.93,2.24,2.3,3.58l42.99,117.96c.24.49.37,1.04.37,1.65,0,.98-.4,1.87-1.19,2.66-.8.8-1.75,1.19-2.85,1.19h-22.6c-1.84,0-3.22-.46-4.13-1.38-.92-.92-1.5-1.75-1.75-2.48l-7.17-18.74h-49.06l-6.98,18.74c-.25.73-.8,1.56-1.65,2.48-.86.92-2.33,1.38-4.41,1.38h-22.6ZM369.27,291.94h34.18l-17.27-48.51-16.9,48.51Z"
      />
      <path
        fill="#fff"
        d="M469.58,341c-1.35,0-2.45-.43-3.31-1.29-.86-.86-1.29-1.96-1.29-3.31v-119.43c0-1.35.43-2.45,1.29-3.31s1.96-1.29,3.31-1.29h24.62c1.35,0,2.45.43,3.31,1.29.86.86,1.29,1.96,1.29,3.31v119.43c0,1.35-.43,2.45-1.29,3.31s-1.96,1.29-3.31,1.29h-24.62Z"
      />
      <path
        fill="#fff"
        d="M639.25,325.87c-8.43,0-15.63-1.41-21.59-4.24-5.97-2.83-10.58-6.95-13.86-12.38-3.27-5.43-5.04-11.99-5.31-19.71-.09-3.85-.13-7.98-.13-12.38s.04-8.56.13-12.51c.27-7.53,2.04-13.94,5.31-19.24,3.27-5.29,7.94-9.35,13.99-12.17,6.05-2.83,13.2-4.24,21.46-4.24,6.64,0,12.46.85,17.49,2.56,5.02,1.7,9.24,3.92,12.65,6.66,3.41,2.74,6.01,5.72,7.8,8.95,1.79,3.23,2.74,6.32,2.83,9.28,0,.81-.27,1.5-.81,2.08-.54.58-1.26.87-2.15.87h-16.68c-.9,0-1.59-.18-2.08-.54-.49-.36-.92-.9-1.28-1.61-.63-1.61-1.64-3.25-3.03-4.91-1.39-1.66-3.25-3.07-5.58-4.24-2.33-1.16-5.38-1.75-9.15-1.75-5.65,0-10.11,1.48-13.39,4.44-3.27,2.96-5.04,7.8-5.31,14.53-.27,7.71-.27,15.56,0,23.54.27,7,2.08,12.02,5.45,15.07,3.36,3.05,7.87,4.57,13.52,4.57,3.68,0,6.97-.65,9.89-1.95,2.91-1.3,5.22-3.34,6.93-6.12,1.7-2.78,2.56-6.32,2.56-10.63v-3.36h-14.66c-.9,0-1.66-.34-2.29-1.01-.63-.67-.94-1.46-.94-2.35v-8.61c0-.99.31-1.79.94-2.42.63-.63,1.39-.94,2.29-.94h32.96c.99,0,1.79.31,2.42.94.63.63.94,1.44.94,2.42v14.66c0,7.71-1.68,14.31-5.04,19.77-3.36,5.47-8.16,9.66-14.39,12.58-6.23,2.92-13.52,4.37-21.86,4.37Z"
      />
      <path
        fill="#fff"
        d="M710.73,324.52c-.99,0-1.79-.31-2.42-.94-.63-.63-.94-1.43-.94-2.42v-87.44c0-.99.31-1.79.94-2.42.63-.63,1.43-.94,2.42-.94h60.94c.99,0,1.79.31,2.42.94.63.63.94,1.44.94,2.42v10.76c0,.9-.32,1.66-.94,2.29-.63.63-1.44.94-2.42.94h-43.59v21.12h40.63c.99,0,1.79.32,2.42.94.63.63.94,1.44.94,2.42v9.95c0,.9-.32,1.66-.94,2.29s-1.44.94-2.42.94h-40.63v21.79h44.66c.99,0,1.79.32,2.42.94.63.63.94,1.44.94,2.42v10.63c0,.99-.32,1.8-.94,2.42s-1.44.94-2.42.94h-62.02Z"
      />
      <path
        fill="#fff"
        d="M805.88,324.52c-.99,0-1.79-.31-2.42-.94-.63-.63-.94-1.43-.94-2.42v-87.44c0-.99.31-1.79.94-2.42.63-.63,1.43-.94,2.42-.94h12.24c1.34,0,2.33.31,2.96.94.63.63,1.03,1.12,1.21,1.48l35.92,56.1v-55.15c0-.99.31-1.79.94-2.42.63-.63,1.39-.94,2.29-.94h13.72c.99,0,1.79.31,2.42.94.63.63.94,1.44.94,2.42v87.44c0,.9-.32,1.68-.94,2.35-.63.67-1.44,1.01-2.42,1.01h-12.38c-1.35,0-2.31-.34-2.89-1.01-.58-.67-1.01-1.14-1.28-1.41l-35.78-54.35v53.41c0,.99-.32,1.8-.94,2.42s-1.44.94-2.42.94h-13.59Z"
      />
      <path
        fill="#fff"
        d="M912.19,324.52c-.99,0-1.79-.31-2.42-.94-.63-.63-.94-1.43-.94-2.42v-87.44c0-.99.31-1.79.94-2.42.63-.63,1.43-.94,2.42-.94h60.94c.99,0,1.79.31,2.42.94.63.63.94,1.44.94,2.42v10.76c0,.9-.32,1.66-.94,2.29-.63.63-1.44.94-2.42.94h-43.59v21.12h40.63c.99,0,1.79.32,2.42.94.63.63.94,1.44.94,2.42v9.95c0,.9-.32,1.66-.94,2.29s-1.44.94-2.42.94h-40.63v21.79h44.66c.99,0,1.79.32,2.42.94.63.63.94,1.44.94,2.42v10.63c0,.99-.32,1.8-.94,2.42s-1.44.94-2.42.94h-62.02Z"
      />
      <path
        fill="#fff"
        d="M1007.35,324.52c-.99,0-1.79-.31-2.42-.94-.63-.63-.94-1.43-.94-2.42v-87.44c0-.99.31-1.79.94-2.42.63-.63,1.43-.94,2.42-.94h35.65c11.21,0,20.04,2.58,26.5,7.73,6.46,5.16,9.69,12.58,9.69,22.26,0,6.55-1.57,12.02-4.71,16.41-3.14,4.4-7.35,7.67-12.65,9.82l18.97,33.63c.27.54.4,1.03.4,1.48,0,.72-.27,1.37-.81,1.95-.54.58-1.21.87-2.02.87h-14.93c-1.61,0-2.82-.42-3.63-1.28-.81-.85-1.39-1.64-1.75-2.35l-16.41-30.81h-16.28v31.07c0,.99-.32,1.8-.94,2.42s-1.44.94-2.42.94h-14.66ZM1025.38,273h17.22c4.93,0,8.59-1.12,10.96-3.36,2.38-2.24,3.56-5.38,3.56-9.42s-1.17-7.22-3.5-9.55c-2.33-2.33-6.01-3.5-11.03-3.5h-17.22v25.83Z"
      />
      <path
        fill="#fff"
        d="M1100.62,324.52c-.81,0-1.48-.29-2.02-.87-.54-.58-.81-1.23-.81-1.95,0-.45.04-.85.13-1.21l32.02-86.5c.27-.99.81-1.84,1.61-2.56.81-.72,1.93-1.08,3.36-1.08h17.22c1.43,0,2.56.36,3.36,1.08.81.72,1.35,1.57,1.61,2.56l32.02,86.5c.09.36.13.76.13,1.21,0,.72-.27,1.37-.81,1.95-.54.58-1.21.87-2.02.87h-13.99c-1.35,0-2.33-.31-2.96-.94-.63-.63-1.03-1.21-1.21-1.75l-5.78-15.07h-37.94l-5.78,15.07c-.18.54-.58,1.12-1.21,1.75-.63.63-1.61.94-2.96.94h-13.99ZM1129.54,289.41h27.85l-13.86-38.74-13.99,38.74Z"
      />
      <path
        fill="#fff"
        d="M1225.64,324.52c-.99,0-1.79-.31-2.42-.94-.63-.63-.94-1.43-.94-2.42v-72.1h-24.48c-.9,0-1.66-.31-2.29-.94-.63-.63-.94-1.39-.94-2.29v-12.11c0-.99.31-1.79.94-2.42.63-.63,1.39-.94,2.29-.94h70.49c.99,0,1.79.31,2.42.94.63.63.94,1.44.94,2.42v12.11c0,.9-.32,1.66-.94,2.29-.63.63-1.44.94-2.42.94h-24.35v72.1c0,.99-.32,1.8-.94,2.42s-1.44.94-2.42.94h-14.93Z"
      />
      <path
        fill="#fff"
        d="M1298.32,324.52c-.99,0-1.79-.31-2.42-.94-.63-.63-.94-1.43-.94-2.42v-87.44c0-.99.31-1.79.94-2.42.63-.63,1.43-.94,2.42-.94h60.94c.99,0,1.79.31,2.42.94.63.63.94,1.44.94,2.42v10.76c0,.9-.32,1.66-.94,2.29-.63.63-1.44.94-2.42.94h-43.59v21.12h40.63c.99,0,1.79.32,2.42.94.63.63.94,1.44.94,2.42v9.95c0,.9-.32,1.66-.94,2.29s-1.44.94-2.42.94h-40.63v21.79h44.66c.99,0,1.79.32,2.42.94.63.63.94,1.44.94,2.42v10.63c0,.99-.32,1.8-.94,2.42s-1.44.94-2.42.94h-62.02Z"
      />
      <path
        fill="#fff"
        d="M1393.48,324.52c-.99,0-1.79-.31-2.42-.94-.63-.63-.94-1.43-.94-2.42v-87.44c0-.99.31-1.79.94-2.42.63-.63,1.43-.94,2.42-.94h33.77c8.97,0,16.46,1.41,22.46,4.24,6.01,2.83,10.6,6.95,13.79,12.38,3.18,5.43,4.86,12.13,5.04,20.11.09,3.95.13,7.4.13,10.36s-.05,6.37-.13,10.22c-.27,8.34-1.93,15.25-4.98,20.72-3.05,5.47-7.53,9.53-13.45,12.17-5.92,2.65-13.32,3.97-22.2,3.97h-34.44ZM1411.51,307.17h15.74c4.48,0,8.16-.67,11.03-2.02,2.87-1.35,5-3.47,6.39-6.39,1.39-2.91,2.13-6.7,2.22-11.37.09-2.6.16-4.93.2-7,.04-2.06.04-4.12,0-6.19-.05-2.06-.11-4.35-.2-6.86-.18-6.73-1.91-11.68-5.18-14.86-3.27-3.18-8.32-4.78-15.13-4.78h-15.07v59.46Z"
      />
    </svg>
  );
}

/** The badge of a picture across the page, placed by its own classes. */
function AiMark({ kind, className }: { kind?: PictureKind | undefined; className: string }) {
  return (
    <span
      data-part="ai-mark"
      data-kind={kind}
      className={cn("pointer-events-none absolute z-10", className)}
    >
      {language().startsWith("en") ? (
        <AiLabel className="h-5" label={w.aiGenerated} />
      ) : (
        // The EU's set has the worded label in English alone: elsewhere the icon carries the
        // app's own words, joined to it on one black surface as one badge.
        <span className="flex items-center gap-1 rounded-full bg-black pr-2 text-xs font-medium whitespace-nowrap text-white">
          <AiIcon className="size-5" />
          {w.aiGenerated}
        </span>
      )}
    </span>
  );
}

/**
 * The badge of a hero's picture or film across the section, above its wash, where the section says
 * the picture is shown clear (data-clear): at its foot, or with top, up to the lg width, over the
 * text, below a header standing over the picture. A hero that says nothing has no badge. Clear of
 * the shortcuts over its foot, and of a film's pause button (besidePause).
 */
export function HeroMark({
  generated,
  kind,
  besidePause,
  className,
}: {
  generated?: boolean | undefined;
  kind?: PictureKind | undefined;
  besidePause?: boolean;
  className?: string | undefined;
}) {
  if (!generated) return null;
  return (
    <AiMark
      kind={kind}
      className={cn(
        "bottom-2 hidden [[data-clear]_&]:flex [[data-shortcuts]_&]:bottom-16",
        "max-lg:[[data-clear=top]_&]:top-2 max-lg:[[data-clear=top]_&]:bottom-auto! max-lg:[[data-header=over]_[data-clear=top]_&]:top-[4.75rem]",
        besidePause ? "right-16" : "right-2",
        className,
      )}
    />
  );
}

/**
 * The picture, marked when an AI made it; `full` for one across the page, `tiny` for a thumbnail
 * or an avatar of a few rem, where the mark sits in the very corner.
 */
export function AiMarked({
  generated,
  kind,
  full,
  tiny,
  className,
  children,
}: {
  generated?: boolean | undefined;
  kind?: PictureKind | undefined;
  full?: boolean;
  tiny?: boolean;
  className?: string;
  children: ReactNode;
}) {
  if (!generated) return children;
  return (
    <span className={cn("relative block", className)}>
      {children}
      {full ? (
        <AiMark kind={kind} className="right-2 bottom-2 flex" />
      ) : (
        <span
          data-part="ai-mark"
          data-kind={kind}
          className={cn(
            "pointer-events-none absolute z-10 flex",
            tiny ? "right-0.5 bottom-0.5" : "right-2 bottom-2",
          )}
        >
          <AiIcon className={tiny ? "size-4" : "size-6"} label={w.aiGenerated} />
        </span>
      )}
    </span>
  );
}
