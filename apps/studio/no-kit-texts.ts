import type { Plugin } from "vite";

/** The module that holds every kit file as text (scripts/embed.mjs writes it). */
const KIT_TEXTS = /[\\/]adapter-tanstack[\\/](dist|src)[\\/]templates\.gen\.[jt]s$/;

/**
 * Fails the build when a file of it holds the app kit's texts. They come with the adapter's main
 * entry, the whole generator, over 2 MB; what Studio needs of the adapter has an entry of its own
 * (@smithable/adapter-tanstack/themes).
 */
export const noKitTexts = (): Plugin => ({
  name: "smithable:no-kit-texts",
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle))
      if (file.type === "chunk" && file.moduleIds.some((id) => KIT_TEXTS.test(id)))
        this.error(
          `${file.fileName} holds the app kit's texts: import from an entry of @smithable/adapter-tanstack that leaves the generator out, such as /themes.`,
        );
  },
});
