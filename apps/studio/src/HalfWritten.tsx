import { useState } from "react";
import { api, StudioRequestError } from "./api";
import { Button } from "./ui";

type Asked = NonNullable<StudioRequestError["cutOff"]>;

/** Studio starts once the change has gone back: how often it is looked for, a second apart. */
const LOOKS = 90;

/**
 * Waits for Studio itself, which opens at the same address once the answer is in; the page is then
 * loaded anew, since nothing of it could be read before. Another question may have come instead.
 */
export async function untilOpen(
  read: () => Promise<unknown>,
  pause: () => Promise<unknown>,
): Promise<{ open: boolean; asked?: Asked }> {
  for (let look = 0; look < LOOKS; look++) {
    try {
      await read();
      return { open: true };
    } catch (error) {
      if (error instanceof StudioRequestError && error.cutOff)
        return { open: false, asked: error.cutOff };
    }
    await pause();
  }
  return { open: false };
}

/**
 * All that Studio shows of a project whose files a change left half written, with records entered
 * since: whether the change goes back, with what each answer does to the records.
 */
export function HalfWritten({ asked: first }: { asked: Asked }) {
  const [asked, setAsked] = useState(first);
  const [state, setState] = useState<"asks" | "kept" | "going">("asks");
  const [said, setSaid] = useState("");
  const goBack = async () => {
    setState("going");
    setSaid("");
    let why = "";
    try {
      const { ok, cutOff, output } = await api.goBack(asked.digest);
      if (cutOff) {
        setAsked(cutOff);
        setSaid("More was entered in the app meanwhile. Nothing was changed: read it once more.");
        setState("asks");
        return;
      }
      if (!ok) why = output;
    } catch (error) {
      // The answer may have been lost, or another tab was first: whether Studio opens tells.
      if (error instanceof StudioRequestError) why = error.message;
    }
    if (!why) {
      const { open, asked: again } = await untilOpen(
        () => api.project(),
        () => new Promise((done) => setTimeout(done, 1000)),
      );
      if (open) return location.reload();
      if (again) setAsked(again);
      why = again
        ? "Nothing was changed yet."
        : "Studio has not opened yet. Try again in a moment.";
    }
    setSaid(why);
    setState("asks");
  };
  const going = state === "going";
  return (
    <main className="mx-auto max-w-lg space-y-4 p-6 text-sm sm:pt-24">
      <h1 className="text-lg font-semibold">A change was interrupted half way</h1>
      <p>
        Studio cannot open the app as that change left it: its description is only half written.
        Nothing has been put back yet, since records were entered in the app after the change began.
      </p>
      <dl className="space-y-3 rounded-lg border border-line bg-panel p-4">
        <div>
          <dt className="font-medium">Go back and open the app</dt>
          <dd className="mt-1 text-quiet">{asked.question}</dd>
        </div>
        <div>
          <dt className="font-medium">Keep it as it is</dt>
          <dd className="mt-1 text-quiet">
            Nothing is changed and every record stays. Studio stays closed until the change has gone
            back; you can do that here later.
          </dd>
        </div>
      </dl>
      {state === "kept" && (
        <p role="status">
          Nothing was changed. You can close this page: the question is here when you come back.
        </p>
      )}
      {going && <p role="status">Going back and opening the app…</p>}
      {said && (
        <p role="alert" className="whitespace-pre-wrap">
          {said}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" disabled={going} onClick={() => void goBack()}>
          Go back and open the app
        </Button>
        {state !== "kept" && (
          <Button variant="ghost" disabled={going} onClick={() => setState("kept")}>
            Keep it as it is
          </Button>
        )}
      </div>
    </main>
  );
}
