// Smithable app kit: who has access. Users with their role, open invitations, and what an
// administrator does with them: invite by email address, change a role or a name, resend or withdraw
// an invitation, remove a user. The rules (not yourself, the last administrator stays) are checked
// on the server; this only shows their answers. A table from tablet width, cards on a phone.
// To customize it, copy this file into src/custom/components/ and edit the copy.
import { useRef, useState } from "react";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { Input, Label, NativeSelect } from "#/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { ConfirmDialog } from "./ConfirmDialog";
import { instantText } from "./format";
import { NameDialog } from "./NameDialog";
import { refusalText } from "./refusal";
import { w } from "./words";

export interface RoleOption {
  value: string;
  label: string;
  description?: string;
}

export interface UserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  /** One of the sample users the development door acts as (development and demo builds). */
  sample?: boolean;
  /** An address the sign-in provider never confirmed: anyone may have typed it. */
  unproven?: boolean;
}

export interface InvitationRow {
  id: string;
  email: string;
  role: string;
  expiresAt: Date | string;
  /** The link the invitation mail carries; shown so it can be sent by hand too. */
  link: string;
}

interface UsersProps {
  /** The signed-in user: their own role and account are not theirs to change here. */
  viewerId?: string;
  roles: RoleOption[];
  /**
   * The roles the viewer may give, take or remove (an administrator any; a manager those whose
   * rights are its own); unsaid, all. Others are shown, never offered. A role the app no longer
   * has is nobody's to give, and an administrator's to take away.
   */
  grantable?: string[];
  users: UserRow[];
  invitations: InvitationRow[];
  /** Whether anyone may sign up: someone removed can then come back without an invitation. */
  openSignUp?: boolean;
  /** Resolves to whether the invitation stayed in the outbox (the preview sends no mail). */
  onInvite: (email: string, role: string) => Promise<{ kept?: boolean } | undefined>;
  onSetRole: (userId: string, role: string) => Promise<unknown>;
  /** Corrects a person's name; only for an administrator. */
  onRename?: (userId: string, name: string) => Promise<unknown>;
  /** Whether only administrators change names: an invited person then does not choose their own. */
  namesByAdmins?: boolean;
  /** Removes a person; what names them goes to the heir, else what may be empty is cleared. */
  onRemove: (userId: string, heirId?: string) => Promise<unknown>;
  /** The records that name a person (an assignee, the records that are theirs). */
  usesOf?: (userId: string) => Promise<UserUse[]>;
  onResend: (invitationId: string) => Promise<{ kept?: boolean } | undefined>;
  onWithdraw: (invitationId: string) => Promise<unknown>;
}

/** What a person is called: their name, or their address while they have given none. */
const called = (u: UserRow) => u.name || u.email;

const date = (value: Date | string) => instantText(value, undefined, { year: true });

/** What names a person: records of one kind by one column (users.server.ts). */
interface UserUse {
  field: string | null;
  noun: [string, string];
  required: boolean;
  count: number;
}

/** A row's cell; the one that names the person heads the row, and looks as the others (TableCell). */
function WhoCell({
  names,
  className = "font-normal",
  ...props
}: React.ComponentProps<"th"> & { names: boolean }) {
  if (!names) return <TableCell className={className} {...props} />;
  const look = "h-row px-cell py-2 text-left align-middle";
  return <th scope="row" className={`${look} ${className}`} {...props} />;
}

export function Users({
  viewerId,
  roles,
  grantable,
  users,
  invitations,
  openSignUp,
  onInvite,
  onSetRole,
  onRename,
  namesByAdmins,
  onRemove,
  usesOf,
  onResend,
  onWithdraw,
}: UsersProps) {
  const [email, setEmail] = useState("");
  // Whether the viewer may give, take or remove a role; and the roles it may give.
  const may = (value: string) => !grantable || grantable.includes(value);
  const gone = (value: string) => !roles.some((r) => r.value === value);
  const mayTake = (value: string) => may(value) || (gone(value) && may("admin"));
  const offered = roles.filter((r) => may(r.value));
  const [picked, setRole] = useState(
    offered.find((r) => r.value !== "admin")?.value ?? offered[0]?.value ?? "",
  );
  // A role no longer offered (the page loaded again with fewer) is not sent: the first offered is.
  const role = offered.some((r) => r.value === picked) ? picked : (offered[0]?.value ?? "");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [removing, setRemoving] = useState<UserRow>();
  const [naming, setNaming] = useState<UserRow>();
  // What names the person being removed, and whom it goes to ("" is nobody).
  const [uses, setUses] = useState<UserUse[] | "failed">();
  const [heir, setHeir] = useState("");
  // Each opening of the dialog checks anew: a late answer from an earlier opening is dropped.
  const checking = useRef(0);
  const needsHeir = Array.isArray(uses) && uses.some((u) => u.required);
  // Only an administrator gives what names a person to someone else (the server holds to it too).
  const choosesHeir = may("admin");
  // Why Remove waits, if it does: the check runs or failed, or an heir is needed first.
  const removeWaits =
    uses === undefined
      ? w.checkingTheirRecords
      : uses === "failed"
        ? w.checkFailedTryAgain
        : needsHeir && !heir
          ? choosesHeir
            ? w.chooseHeirFirst
            : w.adminGivesThemOver
          : undefined;
  const confirmRemove = useRef<HTMLDialogElement>(null);
  const label = (value: string) =>
    roles.find((r) => r.value === value)?.label ?? w.removedRole(value);
  const chosen = roles.find((r) => r.value === role);

  async function run(action: () => Promise<unknown>, done?: string | (() => string)) {
    setBusy(true);
    setFailure(undefined);
    setNotice(undefined);
    try {
      await action();
      if (done) setNotice(typeof done === "function" ? done() : done);
    } catch (error) {
      setFailure(refusalText(error, w.tryAgain));
    } finally {
      setBusy(false);
    }
  }

  async function invite(event: React.FormEvent) {
    event.preventDefault();
    const address = email.trim();
    if (!address) return;
    let kept = false;
    await run(
      async () => {
        kept = Boolean((await onInvite(address, role))?.kept);
        setEmail("");
      },
      () => (kept ? w.invitationKept(address) : w.invitationSentTo(address)),
    );
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setNotice(w.invitationLinkCopied);
    } catch {
      setNotice(link);
    }
  }

  // The same controls in the table and in the phone cards.
  const roleControl = (u: UserRow) =>
    u.id === viewerId || !mayTake(u.role) ? (
      <span>{label(u.role)}</span>
    ) : (
      <NativeSelect
        aria-label={w.roleOf(called(u))}
        className="h-9 w-auto"
        value={u.role}
        disabled={busy}
        onChange={(e) => run(() => onSetRole(u.id, e.target.value))}
      >
        {gone(u.role) && (
          <option value={u.role} disabled>
            {label(u.role)}
          </option>
        )}
        {offered.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </NativeSelect>
    );
  const nameButton = (u: UserRow) =>
    onRename && (
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-description={[u.name, u.email].filter(Boolean).join(", ")}
        disabled={busy}
        onClick={() => setNaming(u)}
      >
        {w.changeName}
      </Button>
    );
  const removeButton = (u: UserRow) =>
    u.id !== viewerId &&
    mayTake(u.role) && (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="border-destructive text-destructive"
        aria-description={[u.name, u.email].filter(Boolean).join(", ")}
        disabled={busy}
        onClick={() => {
          setRemoving(u);
          setHeir("");
          setUses(usesOf ? undefined : []);
          const check = ++checking.current;
          usesOf?.(u.id).then(
            (found) => checking.current === check && setUses(found),
            () => checking.current === check && setUses("failed"),
          );
          confirmRemove.current?.showModal();
        }}
      >
        {w.remove}
      </Button>
    );
  const expired = (i: InvitationRow) => new Date(i.expiresAt).getTime() < Date.now();
  const invitationStatus = (i: InvitationRow) =>
    expired(i) ? (
      <Badge variant="danger">{w.invitationExpired}</Badge>
    ) : (
      <Badge variant="warning">{w.invitedUntil(date(i.expiresAt))}</Badge>
    );
  const invitationActions = (i: InvitationRow) =>
    mayTake(i.role) && (
      <div className="flex flex-wrap gap-2 md:justify-end">
        {!gone(i.role) && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-description={i.email}
              disabled={busy || expired(i)}
              onClick={() => copy(i.link)}
            >
              {w.copyLink}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-description={i.email}
              disabled={busy}
              onClick={() => {
                let kept = false;
                return run(
                  async () => {
                    kept = Boolean((await onResend(i.id))?.kept);
                  },
                  () => (kept ? w.invitationKept(i.email) : w.invitationSentAgain(i.email)),
                );
              }}
            >
              {w.resend}
            </Button>
          </>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-description={i.email}
          disabled={busy}
          onClick={() => run(() => onWithdraw(i.id))}
        >
          {w.withdraw}
        </Button>
      </div>
    );
  // A sample user is a person of the sample data the development door acts as, not someone who signs in.
  const status = (u: UserRow) =>
    u.sample ? (
      <Badge>{w.sampleUser}</Badge>
    ) : u.unproven ? (
      <Badge variant="warning">{w.addressUnconfirmed}</Badge>
    ) : (
      <Badge variant="success">{w.active}</Badge>
    );
  const you = (u: UserRow) =>
    u.id === viewerId && <span className="text-muted-foreground"> {w.you}</span>;

  return (
    <div data-kit="users" className="space-y-6">
      {/* What the app is, for the administrators: its card (docs/design/app-card.md §4). */}
      <p className="text-right text-sm">
        <a href="/app-card" className="underline">
          {w.card.link}
        </a>
      </p>
      <Card className="p-card">
        <form
          method="post"
          onSubmit={invite}
          className="flex flex-col gap-4 sm:flex-row sm:items-end"
        >
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="invite-email">
              {w.emailAddress}
              <span aria-hidden className="text-destructive">
                {" "}
                *
              </span>
            </Label>
            <Input
              id="invite-email"
              type="email"
              required
              value={email}
              placeholder="name@example.com"
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
            />
          </div>
          <div className="space-y-1.5 sm:w-56">
            <Label htmlFor="invite-role">{w.role}</Label>
            <NativeSelect
              id="invite-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              disabled={busy}
            >
              {offered.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <Button type="submit" disabled={busy || !role}>
            {w.sendInvitation}
          </Button>
        </form>
        {chosen?.description && (
          <p className="mt-2 text-sm text-muted-foreground">{chosen.description}</p>
        )}
        <p className="mt-2 text-sm text-muted-foreground">
          {namesByAdmins ? w.invitedNameByAdmin : w.invitedNameLater}
        </p>
      </Card>
      {failure && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {failure}
        </p>
      )}
      {notice && (
        <p role="status" className="break-all rounded-md bg-accent p-3 text-sm">
          {notice}
        </p>
      )}
      {users.length + invitations.length === 0 && (
        <Card className="px-6 py-16 text-center text-muted-foreground">{w.nobodyYet}</Card>
      )}
      <ul className="space-y-3 md:hidden">
        {users.map((u) => (
          <li key={u.id}>
            <Card className="space-y-3 p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">
                    {u.name}
                    {you(u)}
                  </p>
                  <p className="truncate text-sm text-muted-foreground">{u.email}</p>
                </div>
                {status(u)}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {roleControl(u)}
                <div className="flex flex-wrap gap-2">
                  {nameButton(u)}
                  {removeButton(u)}
                </div>
              </div>
            </Card>
          </li>
        ))}
        {invitations.map((i) => (
          <li key={i.id}>
            <Card className="space-y-3 p-5">
              <div className="min-w-0">
                <p className="truncate font-semibold">{i.email}</p>
                <p className="text-sm text-muted-foreground">{label(i.role)}</p>
              </div>
              {invitationStatus(i)}
              {invitationActions(i)}
            </Card>
          </li>
        ))}
      </ul>
      {users.length + invitations.length > 0 && (
        <Card className="hidden overflow-hidden md:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{w.name}</TableHead>
                <TableHead>{w.email}</TableHead>
                <TableHead>{w.role}</TableHead>
                <TableHead>{w.status}</TableHead>
                <TableHead className="text-right">{w.actions}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id}>
                  <WhoCell names={Boolean(u.name)} className="font-medium">
                    {u.name}
                    {you(u)}
                  </WhoCell>
                  <WhoCell names={!u.name}>{u.email}</WhoCell>
                  <TableCell>{roleControl(u)}</TableCell>
                  <TableCell>{status(u)}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap justify-end gap-2">
                      {nameButton(u)}
                      {removeButton(u)}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {invitations.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="text-muted-foreground">—</TableCell>
                  <WhoCell names>{i.email}</WhoCell>
                  <TableCell>{label(i.role)}</TableCell>
                  <TableCell>{invitationStatus(i)}</TableCell>
                  <TableCell className="text-right">{invitationActions(i)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      {naming && onRename && (
        <NameDialog
          label={naming.id === viewerId ? w.yourName : w.nameOfPerson(called(naming))}
          name={naming.name}
          own={naming.id === viewerId}
          onSave={(name) => onRename(naming.id, name)}
          onClose={() => setNaming(undefined)}
        />
      )}
      <ConfirmDialog
        dialog={confirmRemove}
        title={w.removeWho(removing ? called(removing) : w.thisUser)}
        action={w.removeUser}
        waits={removeWaits}
        onConfirm={() => {
          confirmRemove.current?.close();
          if (removing) run(() => onRemove(removing.id, heir || undefined));
        }}
      >
        <p className="mt-2 text-muted-foreground">
          {openSignUp ? w.removedUserMayReturn : w.removedUserNote}
        </p>
        {removing && Array.isArray(uses) && uses.length > 0 && (
          <div data-part="uses" className="mt-4 space-y-3">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {uses.map((u) => {
                const noun = u.count === 1 ? u.noun[0] : u.noun[1];
                const name = called(removing);
                return (
                  <li key={`${u.noun[0]}-${u.field}`}>
                    {u.field
                      ? w.namedAs(u.count, noun, name, u.field)
                      : w.belongTo(u.count, noun, name)}
                  </li>
                );
              })}
            </ul>
            {choosesHeir && (
              <div className="space-y-1.5">
                <Label htmlFor="remove-heir">{w.giveThemTo}</Label>
                <NativeSelect
                  id="remove-heir"
                  value={heir}
                  onChange={(e) => setHeir(e.target.value)}
                >
                  <option value="">{needsHeir ? w.chooseSomeone : w.nobodyLeaveEmpty}</option>
                  {users
                    .filter((other) => other.id !== removing.id)
                    .map((other) => (
                      <option key={other.id} value={other.id}>
                        {called(other)}
                      </option>
                    ))}
                </NativeSelect>
              </div>
            )}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
