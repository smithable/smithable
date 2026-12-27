import type { LanguageData } from "./language.js";

/** Finnish so far: a request in it is recognised, but the app kit has no words in it. */
export const fi: Pick<LanguageData, "requests"> = {
  requests: {
    openers: ["voisitko", "voitko", "haluan että", "haluan", "haluamme"],
    verbs: [
      "lisää",
      "lisätä",
      "poista",
      "poistaa",
      "muuta",
      "muuttaa",
      "vaihda",
      "vaihtaa",
      "aseta",
      "asettaa",
      "piilota",
      "piilottaa",
      "käytä",
      "käyttää",
      "järjestä",
      "järjestää",
      "siirrä",
      "siirtää",
    ],
  },
};
