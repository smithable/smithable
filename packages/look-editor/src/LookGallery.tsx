import { type ThemeIR, themeThumbnail } from "@smithable/core";

/** Every look as a card of its colors and type; choosing one starts the draft from it. */
export function LookGallery({
  PUBLIC,
  galleryThemes,
  theme,
  startFrom,
}: {
  PUBLIC: boolean;
  galleryThemes: { value: string; theme: ThemeIR }[];
  theme: ThemeIR | undefined;
  startFrom: (value: string) => void;
}) {
  return (
    <section className="look-gallery" aria-label="Look gallery">
      <p>
        {PUBLIC
          ? "Each card is a sample of a look's colors and type. The page below is a saved picture of a starter app."
          : "Choose a look for this app. The settings you made yourself stay; Apply saves it as one change you can undo."}
      </p>
      <ul
        onKeyDown={(event) => {
          if (
            !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
          )
            return;
          const choices = [
            ...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-look-choice]"),
          ];
          const index = choices.indexOf(document.activeElement as HTMLButtonElement);
          if (index < 0) return;
          event.preventDefault();
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? choices.length - 1
                : (index +
                    (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1) +
                    choices.length) %
                  choices.length;
          choices[next]?.focus();
        }}
      >
        {galleryThemes.map(({ value, theme: candidate }, index) => (
          <li key={value}>
            <button
              type="button"
              data-look-choice=""
              aria-label={`Choose ${candidate.name}`}
              aria-pressed={theme?.name === candidate.name}
              tabIndex={
                theme?.name === candidate.name ||
                (!galleryThemes.some((item) => item.theme.name === theme?.name) && index === 0)
                  ? 0
                  : -1
              }
              onClick={() => startFrom(value)}
            >
              <img
                src={`data:image/svg+xml;utf8,${encodeURIComponent(themeThumbnail(candidate))}`}
                alt=""
                width={320}
                height={100}
                loading="lazy"
              />
              <span>{candidate.name}</span>
              <small>A sample of its colors and type</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
