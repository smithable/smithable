// An old version opened in a tab of its own, and closing it to come back to the current one.
import { useRef, useState } from "react";
import { type ApplyVersionResult, api, type Project, type TraceEntry } from "./api";
import { entryText, type Words } from "./history";
import { type OpenOld, openOldTab } from "./OldVersion";
import { loadedOrLate } from "./open-latest";

export function useOldVersion({
  project,
  latest,
  words,
  setMessage,
}: {
  project?: Project;
  /** Loads the project as it is now. */
  latest: () => Promise<Project | undefined>;
  words: Words;
  setMessage: (message: { ok: boolean; text: string }) => void;
}) {
  const [old, setOld] = useState<OpenOld>();
  const [opening, setOpening] = useState<string>();
  const [closingOld, setClosingOld] = useState(false);
  const [oldCloseError, setOldCloseError] = useState<string>();
  const [versionApply, setVersionApply] = useState<{
    commit: string;
    revision: string;
    result?: ApplyVersionResult;
  }>();
  const [applyingVersion, setApplyingVersion] = useState(false);
  const oldRequest = useRef<{
    result: ReturnType<typeof api.openOldVersion>;
    cancelled: boolean;
  }>(undefined);
  const oldTab = useRef<Window | null>(null);
  const viewingOld = old !== undefined || opening !== undefined;
  const seeVersion = async (entry: TraceEntry) => {
    if (viewingOld) return;
    const tab = openOldTab();
    if (!tab) {
      setMessage({ ok: false, text: "Allow Studio to open a tab to preview this version." });
      return;
    }
    oldTab.current = tab;
    const description = entryText(entry, words);
    setOpening(description);
    const request = {
      result: api
        .openOldVersion(entry.id)
        .catch((e: Error) => ({ ok: false as const, message: e.message })),
      cancelled: false,
    };
    oldRequest.current = request;
    const result = await request.result;
    if (request.cancelled) return;
    // Its Apply is bound to the app as it is now: on an older copy's revision it would be refused
    // until this version was closed and opened again.
    let now = project;
    if (result.ok)
      await loadedOrLate(async () => {
        now = (await latest()) ?? now;
      });
    if (request.cancelled) return;
    oldRequest.current = undefined;
    setOpening(undefined);
    if (!result.ok) {
      tab.close();
      oldTab.current = null;
      setMessage({ ok: false, text: result.message });
      return;
    }
    if (!tab.closed) tab.location.href = result.url;
    setOld({
      commit: result.commit,
      revision: now?.revision,
      closeKey: result.closeKey,
      url: result.url,
      description,
      at: entry.at,
      data: result.data,
      pictures: result.pictures,
    });
  };
  const backToCurrent = async (closeTab = false) => {
    if (closingOld) return;
    const request = oldRequest.current;
    if (request) request.cancelled = true;
    setClosingOld(true);
    setOldCloseError(undefined);
    try {
      if (closeTab && old?.closeKey) {
        oldTab.current?.postMessage(
          { type: "smithable:close-old-version", key: old.closeKey },
          new URL(old.url).origin,
        );
      }
      await api.closeOldVersion();
      // The DELETE may have reached Studio before the opening request did.
      if (request && (await request.result).ok) await api.closeOldVersion();
      if (request || (closeTab && !old?.closeKey)) oldTab.current?.close();
      oldTab.current = null;
      oldRequest.current = undefined;
      setOpening(undefined);
      setOld(undefined);
    } catch (error) {
      setOldCloseError((error as Error).message);
    } finally {
      setClosingOld(false);
    }
  };
  const showOldTab = () => {
    if (!old) return;
    if (oldTab.current && !oldTab.current.closed) {
      oldTab.current.focus();
      return;
    }
    const tab = openOldTab();
    if (tab) {
      oldTab.current = tab;
      tab.location.href = old.url;
    }
  };
  return {
    old,
    opening,
    closingOld,
    oldCloseError,
    versionApply,
    setVersionApply,
    applyingVersion,
    setApplyingVersion,
    viewingOld,
    seeVersion,
    backToCurrent,
    showOldTab,
  };
}
