// Smithable app kit: the switch to see what is not on show, in a person's settings
// (docs/design/show-window.md §5). Off at first and kept per person; on, the reading pages
// also show them the records they may change that are waiting or ended, each with one badge.
// It adds nothing the rule does not already give them: the server reads it from their own row.
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { w } from "./words";

export interface SeesAllApi {
  get: () => Promise<boolean>;
  set: (on: boolean) => Promise<void>;
}

export function SeesAllChoice({ api }: { api: SeesAllApi }) {
  const router = useRouter();
  const [on, setOn] = useState<boolean>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    api.get().then(setOn, (error) => setProblem((error as Error).message));
  }, [api]);
  const change = async (next: boolean) => {
    setProblem(undefined);
    try {
      await api.set(next);
      setOn(next);
      // The page under the dialog reads again, with or without what is not on show.
      await router.invalidate();
    } catch (error) {
      setProblem((error as Error).message);
    }
  };
  return (
    <div data-kit="sees-all" className="space-y-1.5">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={on ?? false}
          disabled={on === undefined}
          onChange={(event) => void change(event.target.checked)}
        />
        {w.showHidden}
      </label>
      <p className="text-xs text-muted-foreground">{w.showHiddenHint}</p>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
