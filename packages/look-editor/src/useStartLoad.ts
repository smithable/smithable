import { BUILT_IN_THEMES, lookAuthorship } from "@smithable/core";
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from "react";
import { assertHostContext, readHostJson } from "./host-context";
import type { Frames, LookEditorHost, Start } from "./LookEditor";
import { openProjectLook } from "./project-look";
import { type DraftHistory, draftHistory } from "./theme-draft";
import { themeText } from "./theme-text";

/** The start read from the host, read again on Retry; a failed read keeps the draft. */
export function useStartLoad({
  host,
  PUBLIC,
  initialTarget,
  initialTheme,
  targetRef,
  setStartingTheme,
  setHistory,
  setTargetPage,
  setInitialText,
  setBaseScope,
  setPage,
  setStart,
}: {
  host: LookEditorHost;
  PUBLIC: boolean;
  initialTarget?: string | null;
  initialTheme?: string;
  targetRef: RefObject<string | null>;
  setStartingTheme: Dispatch<SetStateAction<string>>;
  setHistory: Dispatch<SetStateAction<DraftHistory>>;
  setTargetPage: Dispatch<SetStateAction<string | null>>;
  setInitialText: Dispatch<SetStateAction<string>>;
  setBaseScope: Dispatch<SetStateAction<string | null>>;
  setPage: Dispatch<SetStateAction<string | undefined>>;
  setStart: Dispatch<SetStateAction<Start | undefined>>;
}) {
  const [loadError, setLoadError] = useState<string>();
  const [keptDraft, setKeptDraft] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const dirtyRef = useRef(false);
  const loadedOnce = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: loadAttempt deliberately retries this read-only host request.
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setLoadError(undefined);
    setKeptDraft(false);
    void (async () => {
      try {
        const response = await host.request(PUBLIC ? "start.json" : "/api/start", {
          signal: controller.signal,
        });
        const raw = await readHostJson(response);
        let data: Start;
        if (PUBLIC) {
          const starters = raw.starters as {
            name: string;
            frames: Frames;
            identity?: { engine: string; kit: string; fonts: string };
          }[];
          data = {
            preview: new URL(".", location.href).href.replace(/\/$/, ""),
            frames: starters[0]?.frames ?? [],
            starters: starters.map((s) => s.name),
            starter: starters[0]?.name,
            sets: Object.fromEntries(starters.map((s) => [s.name, s.frames])),
            themes: [],
            project: false,
            projectId: "public-export",
            target: "",
            staticIdentities: Object.fromEntries(
              starters.map((s) => [
                s.name,
                s.identity
                  ? `${s.identity.engine} / kit ${s.identity.kit.slice(0, 12)} / fonts ${s.identity.fonts.slice(0, 12)}`
                  : "unversioned export",
              ]),
            ),
          };
        } else {
          assertHostContext(raw);
          data = raw as unknown as Start;
        }
        if (!alive) return;
        if (data.look) {
          const selected = loadedOnce.current
            ? targetRef.current
            : initialTarget !== undefined
              ? initialTarget
              : data.look.page && lookAuthorship(data.look.uxText)?.pages[data.look.page]?.preset
                ? data.look.page
                : null;
          if (
            selected &&
            !data.look.ir.pages.some(
              (page) => page.id === selected && page.pattern.kind === "landing",
            )
          )
            throw new Error(
              "This landing page is no longer available. Reopen the current project.",
            );
          const opened = openProjectLook(data.look, selected);
          const requested = !loadedOnce.current ? initialTheme : undefined;
          const file = requested && data.look.themeFiles.find((theme) => theme.name === requested);
          const builtIn = requested && BUILT_IN_THEMES.find((theme) => theme.name === requested);
          const draftText = requested
            ? file
              ? file.text
              : builtIn
                ? themeText(builtIn)
                : undefined
            : opened.text;
          if (draftText === undefined)
            throw new Error("This theme is no longer available. Reopen the current project.");
          // Retrying a failed read must not replace edits made while it was unavailable.
          if (!dirtyRef.current) {
            setStartingTheme(
              requested
                ? file
                  ? `shown:${requested}`
                  : requested
                : opened.look.theme.source === "project"
                  ? `shown:${opened.look.theme.name}`
                  : opened.look.theme.name,
            );
            setHistory(draftHistory(draftText));
          }
          // Before the first successful read, the target is only a placeholder.
          if (!loadedOnce.current) setTargetPage(selected);
          setInitialText(opened.text);
          setBaseScope(selected);
        }
        setPage((current) => current ?? data.open);
        setStart(data);
        loadedOnce.current = true;
      } catch (error) {
        if (alive && !controller.signal.aborted)
          setLoadError(error instanceof Error ? error.message : String(error));
      }
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [host, PUBLIC, loadAttempt]);
  return { loadError, setLoadError, keptDraft, setKeptDraft, setLoadAttempt, dirtyRef };
}
