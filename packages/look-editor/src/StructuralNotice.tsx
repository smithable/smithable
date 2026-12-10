import type { previewProjectLook } from "./project-look";

/** On the stage when the look changes how the pages are built, which the CSS preview cannot show. */
export function StructuralNotice({
  STUDIO,
  projectPreview,
  PUBLIC,
}: {
  STUDIO: boolean;
  projectPreview: ReturnType<typeof previewProjectLook> | undefined;
  PUBLIC: boolean;
}) {
  return (
    <div className="structural-unavailable" role="status">
      <p>
        {STUDIO
          ? "A full preview of this layout is not available yet."
          : "Structural preview unavailable."}
      </p>
      <p>
        {projectPreview?.impact.reasons.join(", ") ||
          (STUDIO
            ? "This look changes how the pages are built, not only their colors and type."
            : "This theme changes generated presentation.")}
      </p>
      <p>
        {PUBLIC
          ? "Download the theme to use it in a project."
          : STUDIO
            ? "Apply makes the app anew with it. The draft is kept; choose another look, or Undo draft to see the preview again."
            : "Apply will regenerate the app. This draft is kept; choose another look or Undo to return to a CSS preview."}
      </p>
    </div>
  );
}
