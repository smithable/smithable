// The Smithable engine in the browser tab (ARCHITECTURE §10.2): the spec, validated and
// summarized here, instantly and without a round trip to the daemon.
import {
  type AuthIR,
  type ContentIR,
  type Diagnostic,
  EDITABLE_FILES,
  type EditableFile,
  type Language,
  resolvePlugin,
  type SpecIR,
  type SpecPlugin,
  sectionImages,
  type ThemeIR,
  type UxIR,
  validateAuth,
  validateContent,
  validateContext,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { useEffect, useMemo, useState } from "react";
import type { Project } from "./api";

/**
 * The problems of one of the spec files as edited in the tab: its own, and what the edit does to
 * smithable.yml (a role it names gone). Each says which file it is in.
 */
export function checkFile(
  files: Project["files"],
  file: EditableFile,
  text: string,
  plugins: SpecPlugin[] = [],
  themes: ThemeIR[] = [],
): { diagnostics: Diagnostic[]; roles?: string[] } {
  if (file === "smithable.yml") {
    const { diagnostics, auth } = readSpec(files, text, plugins, themes);
    return { diagnostics, ...(auth ? { roles: auth.roles.map((r) => r.name) } : {}) };
  }
  const key = EDITABLE_FILES[file];
  const spec = readSpec({ ...files, [key]: text }, undefined, plugins, themes);
  const own =
    file === "smithable.auth.yml"
      ? validateAuth({ path: file, text }, spec.ir).diagnostics
      : file === "smithable.context.yml"
        ? validateContext({ path: file, text })
        : !spec.ir
          ? []
          : file === "smithable.ux.yml"
            ? validateUx(
                { path: file, text },
                spec.ir,
                themes,
                spec.auth,
                sectionImages(spec.content),
              ).diagnostics
            : validateContent({ path: file, text }, spec.ir).diagnostics;
  return { diagnostics: [...own, ...spec.diagnostics.filter((d) => d.severity === "error")] };
}

export interface Spec {
  ir?: SpecIR;
  auth?: AuthIR;
  content?: ContentIR;
  /** smithable.ux.yml: the theme, icons, columns and tones (Builder's Look tab). */
  ux?: UxIR;
  /** The project's plugins, loaded in this tab. */
  plugins?: SpecPlugin[];
  /** What validation says of smithable.yml, notes (advice with its fix) among them. */
  diagnostics?: Diagnostic[];
}

export function readSpec(
  files: Project["files"],
  specText = files.spec ?? "",
  plugins: SpecPlugin[] = [],
  themes: ThemeIR[] = [],
): Spec & { diagnostics: Diagnostic[] } {
  const auth = files.auth
    ? validateAuth({ path: "smithable.auth.yml", text: files.auth }).auth
    : undefined;
  const roles = auth?.roles.map((r) => r.name);
  const { ir, diagnostics } = validateSpec(
    { path: "smithable.yml", text: specText },
    { ...(roles ? { roles } : {}), plugins },
  );
  const own =
    ir && files.content
      ? validateContent({ path: "smithable.content.yml", text: files.content }, ir).content
      : undefined;
  // The other languages' files, read against the app's own (the Languages tab).
  const content =
    own && ir && files.translations
      ? {
          ...own,
          translations: Object.fromEntries(
            Object.entries(files.translations).flatMap(([language, text]) => {
              const read = validateContent(
                { path: `smithable.content.${language}.yml`, text },
                ir,
                { of: own, language: language as Language },
              ).content;
              return read ? [[language, read]] : [];
            }),
          ),
        }
      : own;
  const ux = ir
    ? validateUx(
        { path: "smithable.ux.yml", text: files.ux ?? "" },
        ir,
        themes,
        auth,
        sectionImages(content),
      ).ux
    : undefined;
  return {
    ...(ir ? { ir } : {}),
    ...(auth ? { auth } : {}),
    ...(content ? { content } : {}),
    ...(ux ? { ux } : {}),
    plugins,
    diagnostics,
  };
}

type Loaded = { plugins: SpecPlugin[] } | { refused: string[] };

const importPlugin = async (name: string, version: number): Promise<unknown> =>
  (
    (await import(/* @vite-ignore */ `/api/plugins/${name}.mjs?v=${version}`)) as {
      default: unknown;
    }
  ).default;

/** The declared plugins, or, when any of them did not load, why: in the words the CLI uses. */
export async function loadPlugins(
  declared: Project["plugins"],
  exported = importPlugin,
): Promise<Loaded> {
  const read = await Promise.all(
    declared.map(async (p) => {
      if ("refused" in p) return p.refused;
      try {
        return resolvePlugin(await exported(p.name, p.version), p.path, p.name);
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    }),
  );
  const refused = read.filter((r) => typeof r === "string");
  return refused.length ? { refused } : { plugins: read.filter((r) => typeof r !== "string") };
}

/**
 * The spec of a project with a plugin that did not load: only why, as in the CLI. Nothing is
 * validated without the plugin: its section would look unknown.
 */
export function refusedSpec(refused: string[], context = ""): Spec {
  const line = context.split("\n").findIndex((l) => l.startsWith("plugins:")) + 1;
  return {
    diagnostics: refused.map((message) => ({
      severity: "error",
      code: "plugin-not-loaded",
      message,
      plain: { message, path: [] },
      file: "smithable.context.yml",
      line: line || 1,
      column: 1,
    })),
  };
}

/**
 * The project's plugins (ARCHITECTURE §5.1), imported from Studio's server: each is one
 * module without imports, so the tab runs the same code as the CLI. Undefined while loading.
 */
function usePlugins(declared: Project["plugins"] = []): Loaded | undefined {
  // The list as a string: a refresh brings a new but equal list, which loads nothing.
  const key = JSON.stringify(declared);
  const [loaded, setLoaded] = useState<{ key: string; result: Loaded }>();
  useEffect(() => {
    let current = true;
    void loadPlugins(JSON.parse(key) as Project["plugins"]).then(
      (result) => current && setLoaded({ key, result }),
    );
    return () => {
      current = false;
    };
  }, [key]);
  if (declared.length === 0) return NO_PLUGINS;
  return loaded?.key === key ? loaded.result : undefined;
}
const NO_PLUGINS: Loaded = { plugins: [] };

export function useSpec(project?: Pick<Project, "files" | "plugins" | "ownThemes">): Spec {
  const loaded = usePlugins(project?.plugins);
  const files = project?.files;
  const themes = project?.ownThemes;
  // Until the plugins are in, nothing is validated: their sections would look unknown.
  return useMemo(() => {
    if (!files || !loaded) return {};
    return "refused" in loaded
      ? refusedSpec(loaded.refused, files.context)
      : readSpec(files, undefined, loaded.plugins, themes);
  }, [files, loaded, themes]);
}
