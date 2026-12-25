import { useEffect, useState } from "react";
import { cx } from "../ui";
import { CHIP_MAIN, SMITHS } from "./chat-style";

/** The hosted beta's facts (smith-first.md §8). */
export interface Beta {
  until?: string;
  invite?: string;
  guide?: string;
}

/** Whole minutes until `until`, counted again every half minute; none without it. */
export function useMinutesLeft(until: string | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    // Counted from now, not from when the panel opened: the beta file may come later.
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, [until]);
  if (!until || Number.isNaN(Date.parse(until))) return undefined;
  return Math.max(0, Math.ceil((Date.parse(until) - now) / 60_000));
}

/** "Ask for an invite": the invite page, the email filled in by the service where it knows it. */
export function InviteChip({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={CHIP_MAIN}>
      Ask for an invite
    </a>
  );
}

/**
 * The beta in Smith's words: what it is and the tester guide; in a sandbox how long it lasts and
 * that the app goes with it, again at fifteen minutes left, and at its end.
 */
export function BetaLines({ beta, left }: { beta: Beta; left: number | undefined }) {
  const guide = beta.guide && (
    <a href={beta.guide} target="_blank" rel="noreferrer" className="text-accent underline">
      the tester guide
    </a>
  );
  return (
    <>
      <div className={cx(SMITHS, "space-y-2")} data-beta="intro">
        <p>
          Smithable is in a private beta.{" "}
          {guide ? <>Everything a tester needs is in {guide}.</> : null}
          {beta.until && left !== undefined
            ? ` This is a sandbox, open until ${new Date(beta.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}, and your app is deleted with it. With an invite, the apps you make stay.`
            : ""}
        </p>
        {left !== undefined && beta.invite && <InviteChip href={beta.invite} />}
      </div>
      {left !== undefined && left <= 15 && left > 0 && (
        <p className={SMITHS} data-beta="soon">
          {left} minutes of the sandbox are left, and your app is deleted with it. An invite does
          not bring it back: copy your description now if you want to make it again.
        </p>
      )}
      {left === 0 && (
        <p className={SMITHS} data-beta="ended">
          The sandbox has ended and is being removed, your app with it. Copy your description if you
          want to make it again. With an invite, the apps you make stay.
        </p>
      )}
    </>
  );
}
