// Smithable app kit: whether orders are taken changes while a page is open: at the next change, when
// its tab is returned to, and now and then for what somebody else decided.
import { useEffect, useEffectEvent } from "react";

/** `until` is the next change (an ISO time), null when none is known; undefined asks for nothing. */
export function useOpeningRefresh(until: string | null | undefined, refresh: () => unknown) {
  const look = useEffectEvent(() => {
    if (!document.hidden) void refresh();
  });
  const asks = until !== undefined;
  useEffect(() => {
    if (!asks) return;
    const poll = window.setInterval(() => look(), 30_000);
    const delay = until ? Date.parse(until) - Date.now() : 0;
    const timer =
      delay > 0 ? window.setTimeout(() => look(), Math.min(delay + 100, 2_147_483_647)) : undefined;
    const back = () => look();
    document.addEventListener("visibilitychange", back);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", back);
    };
  }, [until, asks]);
}
