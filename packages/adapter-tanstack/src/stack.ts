/** The managed inputs also used to emit package.json and reconcile workspace overrides. */
export const STACK_INSTALL_INPUTS = {
  packageManager: "pnpm@12.6.0",
  dependencies: {
    "@tailwindcss/vite": "4.3.5",
    "@tanstack/react-router": "1.170.46",
    "@tanstack/react-start": "1.169.7",
    "better-auth": "1.7.30",
    // 12.x ships prebuilt binaries; 13.x always compiles from source (needs Python and a C++ compiler).
    "better-sqlite3": "12.11.1",
    "class-variance-authority": "0.7.1",
    clsx: "2.1.1",
    "drizzle-orm": "0.45.4",
    "drizzle-zod": "0.8.3",
    "lucide-react": "1.48.0",
    nodemailer: "10.6.9",
    react: "19.3.1",
    "react-dom": "19.3.1",
    srvx: "1.0.10",
    "tailwind-merge": "3.7.3",
    tailwindcss: "4.3.5",
    zod: "4.6.7",
  },
  /** For Markdown fields (MIT). In every app, like the fonts: see packageJson in generate.ts. */
  markdown: { "react-markdown": "10.1.0" },
  /**
   * Self-hosted fonts, every one under the SIL Open Font License 1.1 (OFL-1.1): every app has
   * the twenty, and imports the ones its theme uses (body, headings and labels).
   */
  fonts: {
    "@fontsource-variable/inter": "5.3.1", // OFL-1.1, Rasmus Andersson
    "@fontsource-variable/nunito-sans": "5.3.1", // OFL-1.1, Vernon Adams, Jacques Le Bailly
    "@fontsource-variable/source-sans-3": "5.3.2", // OFL-1.1, Adobe
    "@fontsource-variable/source-serif-4": "5.3.2", // OFL-1.1, Adobe
    "@fontsource-variable/fraunces": "5.3.1", // OFL-1.1, Undercase Type
    "@fontsource-variable/archivo-narrow": "5.3.1", // OFL-1.1, Omnibus-Type
    "@fontsource-variable/dm-sans": "5.3.1", // OFL-1.1, Colophon Foundry
    "@fontsource-variable/outfit": "5.3.1", // OFL-1.1, Rodrigo Fuenzalida
    "@fontsource-variable/hanken-grotesk": "5.3.1", // OFL-1.1, Hanken Design Co.
    "@fontsource-variable/instrument-sans": "5.3.1", // OFL-1.1, Rodrigo Fuenzalida, Jordan Egstad
    "@fontsource-variable/mona-sans": "5.3.1", // OFL-1.1, GitHub, Degarism
    "@fontsource-variable/bricolage-grotesque": "5.3.1", // OFL-1.1, Mathieu Triay
    "@fontsource-variable/oswald": "5.3.1", // OFL-1.1, Vernon Adams, Kalapi Gajjar, Cyreal
    "@fontsource-variable/big-shoulders-display": "5.3.1", // OFL-1.1, Patric King
    "@fontsource/instrument-serif": "5.3.1", // OFL-1.1, Rodrigo Fuenzalida, Jordan Egstad
    "@fontsource/young-serif": "5.3.1", // OFL-1.1, Bastien Sozeau, uplaod.fr
    "@fontsource-variable/newsreader": "5.3.1", // OFL-1.1, Production Type
    "@fontsource-variable/bodoni-moda": "5.3.1", // OFL-1.1, indestructible type*
    "@fontsource/zilla-slab": "5.3.1", // OFL-1.1, Typotheque, Mozilla
    "@fontsource-variable/jetbrains-mono": "5.3.1", // OFL-1.1, JetBrains, Philipp Nurullin, Konstantin Bulenkov
    "@fontsource/bungee": "5.3.1", // OFL-1.1, David Jonathan Ross
    "@fontsource-variable/chivo": "5.3.1", // OFL-1.1, Omnibus-Type
  },
  /**
   * Security fixes for dependencies of dependencies, kept in the project's pnpm-workspace.yaml
   * (pnpm reads overrides only there). Each names why.
   */
  overrides: {
    // Every esbuild in one patched version: drizzle-kit's @esbuild-kit loader pins 0.18
    // (GHSA-67mh-4wv8-2f99), and 0.25's binary is built with a Go affected by 22 advisories.
    // drizzle-kit stays in production images as an optional peer of better-auth.
    esbuild: "0.28.2",
  },
  /** Overrides earlier profiles set, which Smithable removes again. */
  retiredOverrides: ["@esbuild-kit/core-utils>esbuild"],
  devDependencies: {
    "@playwright/test": "1.63.0",
    "@tanstack/router-cli": "1.167.46",
    "@types/better-sqlite3": "9.6.0",
    "@types/nodemailer": "8.0.2",
    "@types/node": "26.6.11",
    "@types/react": "19.3.3",
    "@types/react-dom": "19.3.0",
    "@vitejs/plugin-react": "6.1.2",
    "drizzle-kit": "0.31.11",
    tsx: "4.23.15",
    typescript: "6.0.3",
    vite: "8.3.8",
    vitest: "5.0.5",
  },
} as const;

/**
 * The install's release-age policy, in every app's pnpm-workspace.yaml (T4044): a version is taken
 * only when it is a full day old (scripts/stack-release-age.mjs and advisories.ts's RELEASE_AGE_MS
 * check the same day), a range with no old enough version fails the install instead of falling
 * back to a younger one or writing an exception into the file, and a release whose age the registry
 * does not say fails too. pnpm 12 alone treats its built-in 1440 minutes as non-strict: it takes a
 * younger version and records it in minimumReleaseAgeExclude.
 */
export const RELEASE_POLICY = {
  minimumReleaseAge: 1440,
  minimumReleaseAgeStrict: true,
  minimumReleaseAgeIgnoreMissingTime: false,
} as const;

/**
 * Settings that exempt a package from that age: pnpm's non-strict mode writes one, and nothing stays
 * in it but RELEASE_AGE_EXCEPTIONS.
 */
export const RELEASE_EXCLUSIONS = ["minimumReleaseAgeExclude"] as const;

/**
 * Releases taken before they are a day old (F714): only the exact version that a published advisory
 * names as its fix, of a package the profile pins at that version, after a second model has read the
 * release's diff and the lockfile's. The checks below see only the entry's form; that the advisories
 * name this release and that the reads were done is checked by hand, and the task holds it. The pin and lock
 * checks (scripts/stack-release-age.mjs) and every app's pnpm-workspace.yaml exempt exactly these
 * name@version pairs: no other version of the package and no other package. An entry goes once its
 * release is a day old; the template's minimumReleaseAgeExclude lists the same pairs.
 */
export const RELEASE_AGE_EXCEPTIONS: readonly {
  name: string;
  version: string;
  advisories: readonly string[];
  task: string;
}[] = [
  {
    name: "nodemailer",
    version: "10.6.9",
    advisories: ["GHSA-88gx-fmgj-xx9h", "GHSA-x4pp-6hmm-9gm8"],
    task: "T4524",
  },
];

/** The tested stack profile and the managed pins installed with it. */
export const STACK_PROFILE = {
  id: "2026-09",
  ...STACK_INSTALL_INPUTS,
  /**
   * Advisories that name a pinned version and do not reach a generated app, each with why.
   * `smithable security` and scripts/stack-advisories.mjs show them at every run and do not
   * fail for them. An advisory with a fixed version is never listed here: the pin moves.
   */
  advisories: {
    // In 1.6.14 and later by the library's own choice, so no version fixes it.
    "GHSA-fmh4-wcc4-5jm3":
      "it is in Better Auth's organization plugin, which a generated app does not use",
  } as Record<string, string>,
} as const;
