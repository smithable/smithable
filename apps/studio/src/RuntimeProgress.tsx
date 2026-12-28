import { useEffect, useState } from "react";

const stages = {
  preparing: "Preparing runtime update",
  dependencies: "Preparing dependencies",
  routes: "Preparing app pages",
  typecheck: "Checking the app's code",
  tests: "Running the app's checks",
  publishing: "Updating app runtime",
  "applying-edit": "Applying your edit",
};

export type RuntimeProgress = { stage: keyof typeof stages; startedLocallyAt: number };

export function readRuntimeProgress(data: unknown): RuntimeProgress | null {
  if (
    !data ||
    typeof data !== "object" ||
    !("stage" in data) ||
    !("startedAt" in data) ||
    !("observedAt" in data)
  )
    return null;
  const { stage, startedAt, observedAt } = data;
  if (
    typeof stage !== "string" ||
    !Object.hasOwn(stages, stage) ||
    typeof startedAt !== "number" ||
    !Number.isSafeInteger(startedAt) ||
    startedAt <= 0 ||
    typeof observedAt !== "number" ||
    !Number.isSafeInteger(observedAt)
  )
    return null;
  // Use the time already spent on the server, then advance with the browser's monotonic clock.
  return {
    stage: stage as keyof typeof stages,
    startedLocallyAt: performance.now() - Math.max(0, observedAt - startedAt),
  };
}

export function RuntimeProgressText({ progress }: { progress: RuntimeProgress }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - progress.startedLocallyAt) / 1000));
  return (
    <>
      {stages[progress.stage]}…<span aria-hidden="true"> · {elapsed}s</span>
    </>
  );
}
