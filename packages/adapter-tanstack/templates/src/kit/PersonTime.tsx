// Smithable app kit: a person's own time zone and clock. In the settings window
// (src/kit/Settings.tsx), kept with a button, since the page is then read again.
import { useId, useLayoutEffect, useState } from "react";
import { Button } from "#/components/ui/button";
import { Input, Label, NativeSelect } from "#/components/ui/input";
import { type Person, personNow } from "./time-text";
import { w } from "./words";

export function PersonTime({
  onTime,
  onStatus,
}: {
  onTime: (time: Person) => Promise<void>;
  onStatus?: (status: { dirty: boolean; busy: boolean }) => void;
}) {
  const [before, setBefore] = useState(personNow);
  const [time, setTime] = useState(before);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const id = useId();
  const changed = time.zone !== before.zone || time.clock !== before.clock;
  useLayoutEffect(() => onStatus?.({ dirty: changed, busy }), [changed, busy, onStatus]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(undefined);
    try {
      await onTime(time);
      setBefore(time);
    } catch {
      setFailure(w.tryAgain);
    }
    setBusy(false);
  }
  return (
    <form method="post" onSubmit={save} className="space-y-5">
      <div className="space-y-1.5">
        {/* The browser's own list: it filters as one types, and no dialog's edge clips it. */}
        <datalist id={`${id}zones`}>
          {Intl.supportedValuesOf("timeZone").map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>
        <Label htmlFor={`${id}zone`}>{w.yourTimeZone}</Label>
        <Input
          id={`${id}zone`}
          list={`${id}zones`}
          autoComplete="off"
          placeholder={w.asTheApp}
          value={time.zone ?? ""}
          onChange={(e) => setTime({ ...time, zone: e.target.value.trim() || undefined })}
          disabled={busy}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}clock`}>{w.yourClock}</Label>
        <NativeSelect
          id={`${id}clock`}
          value={time.clock ?? ""}
          onChange={(e) =>
            setTime({ ...time, clock: (e.target.value || undefined) as Person["clock"] })
          }
          disabled={busy}
        >
          <option value="">{w.asTheApp}</option>
          <option value="12h">{w.clock12}</option>
          <option value="24h">{w.clock24}</option>
        </NativeSelect>
      </div>
      {failure && (
        <p role="alert" className="text-destructive">
          {failure}
        </p>
      )}
      {changed && (
        <Button type="submit" disabled={busy}>
          {busy ? w.saving : w.saveChanges}
        </Button>
      )}
    </form>
  );
}
