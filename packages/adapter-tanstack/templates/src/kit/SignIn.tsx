// Smithable app kit: the sign-in card: an address and then a code by mail, a button per other
// sign-in provider, and in development signing in as any role without contacting a provider.
import { useEffect, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { Input, Label } from "#/components/ui/input";
import { focusIfLost, useAfterDraw } from "./focus";
import { refusalText } from "./refusal";
import { w } from "./words";

const PROVIDER_LABELS: Record<string, string> = { google: "Google", facebook: "Facebook" };

export function SignIn({
  appName,
  providers,
  missing,
  invitation,
  invitedOnly,
  devRoles,
  demo,
  onProvider,
  onDevRole,
  codes,
  kept,
  onSendCode,
  onCode,
}: {
  appName: string;
  /** Providers that are set up, in button order. */
  providers: string[];
  /** Providers in the spec whose keys are not configured yet. */
  missing: string[];
  /** Whom the invitation link that opened the page is for; the address must sign in itself. */
  invitation?: { email: string; role: string } | null;
  /** Only invited people may sign in (and the administrators). */
  invitedOnly?: boolean;
  /** Roles to sign in as; given in development, and in a demo. */
  devRoles?: string[];
  /** A demo: the role buttons are the way in, not a development aid. */
  demo?: boolean;
  onProvider: (provider: string) => Promise<unknown>;
  onDevRole?: (role: string) => Promise<unknown>;
  /** Signing in by a code by mail: whether codes can reach people (mail settings, or development). */
  codes?: boolean;
  /** A code stays in the outbox (the preview sends no mail): the page says where it is. */
  kept?: boolean;
  onSendCode?: (address: string) => Promise<unknown>;
  onCode?: (address: string, code: string) => Promise<unknown>;
}) {
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The address a code went to; then the page asks for the code.
  const [sentTo, setSentTo] = useState<string>();
  const [address, setAddress] = useState(invitation?.email ?? "");
  const [code, setCode] = useState("");
  // The address and the code replace each other, and the focus goes along.
  const addressField = useRef<HTMLInputElement>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const afterDraw = useAfterDraw();
  // Back from a provider's page can show this one as it was left, its buttons off.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => e.persisted && setBusy(false);
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  /**
   * The buttons are off until the action is over, its way to the next page included; they are on
   * again after it, for the page can still be here (the session did not hold). An action that
   * `leaves` for a provider's site is over before the browser has gone: they stay off.
   */
  async function run(action: () => Promise<unknown>, leaves = false) {
    setBusy(true);
    setFailure(undefined);
    try {
      await action();
      if (!leaves) setBusy(false);
    } catch (error) {
      setFailure(refusalText(error, w.couldNotSignIn));
      setBusy(false);
    }
  }
  return (
    <Card data-kit="sign-in" className="mx-auto mt-10 max-w-sm space-y-5 p-card">
      <h1 className="text-2xl">{w.signInTo(appName)}</h1>
      {invitedOnly && !invitation && (
        <p className="text-sm text-muted-foreground">{w.legalInvitedOnly}</p>
      )}
      {invitation && (
        <p className="rounded-md bg-accent p-3 text-sm">
          {w.invitedAs(appName, invitation.role)} <strong>{invitation.email}</strong>.
        </p>
      )}
      {providers.includes("email") &&
        onSendCode &&
        onCode &&
        (codes === false ? (
          <p className="text-muted-foreground">{w.noMailYet(appName)}</p>
        ) : sentTo ? (
          <form
            method="post"
            data-part="code"
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => onCode(sentTo, code));
            }}
          >
            <p className="text-sm" role="status">
              {kept ? (
                w.codeKept
              ) : (
                <>
                  {w.if} <strong>{sentTo}</strong> {w.codeOnItsWay}
                </>
              )}
            </p>
            <div className="space-y-1">
              <Label htmlFor="sign-in-code">
                {w.code}
                <span aria-hidden className="text-destructive">
                  {" "}
                  *
                </span>
              </Label>
              <Input
                ref={codeField}
                id="sign-in-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {w.signIn}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={() => {
                setSentTo(undefined);
                setCode("");
                setFailure(undefined);
                afterDraw(() => focusIfLost(() => addressField.current));
              }}
            >
              {w.useAnotherAddress}
            </Button>
          </form>
        ) : (
          <form
            method="post"
            data-part="email"
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setFailure(undefined);
              try {
                await onSendCode(address.trim());
                setSentTo(address.trim());
                afterDraw(() => focusIfLost(() => codeField.current));
              } catch (error) {
                setFailure(refusalText(error, w.couldNotSendCode));
              }
              setBusy(false);
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="sign-in-email">
                {w.emailAddress}
                <span aria-hidden className="text-destructive">
                  {" "}
                  *
                </span>
              </Label>
              <Input
                ref={addressField}
                id="sign-in-email"
                type="email"
                autoComplete="email"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {w.sendMeACode}
            </Button>
          </form>
        ))}
      {providers
        .filter((provider) => provider !== "email")
        .map((provider) => (
          <Button
            key={provider}
            className="w-full"
            disabled={busy}
            onClick={() => run(() => onProvider(provider), true)}
          >
            {w.continueWith(PROVIDER_LABELS[provider] ?? provider)}
          </Button>
        ))}
      {/* Setup notes are for the developer, not a demo's visitors; others only learn that sign-in is unavailable. */}
      {devRoles && !demo && missing.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Sign-in with {missing.map((p) => PROVIDER_LABELS[p] ?? p).join(" and ")} is not set up
          yet: its keys are missing from the environment. See the README.
        </p>
      )}
      {!devRoles && providers.length === 0 && (
        <p className="text-muted-foreground">{w.signInUnavailable(appName)}</p>
      )}
      {failure && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {failure}
        </p>
      )}
      {devRoles && onDevRole && (
        <div className="space-y-2 border-t pt-4">
          <p className="text-xs font-medium label-text text-muted-foreground">
            {demo ? w.tryItAs : w.developmentOnly}
          </p>
          {devRoles.map((role) => (
            <Button
              key={role}
              data-dev-role={role}
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() => run(() => onDevRole(role))}
            >
              {w.signInAs(role)}
            </Button>
          ))}
        </div>
      )}
    </Card>
  );
}
