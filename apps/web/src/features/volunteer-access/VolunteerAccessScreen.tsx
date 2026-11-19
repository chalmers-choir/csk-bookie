import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";
import type { DoorStaffGrant, IssuedDoorStaffGrant } from "~/api/generated/types.gen";
import { organizerEventQuery } from "~/features/events/staff-events";
import { formatInEventTime } from "~/shared/event-time";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/shared/ui/alert-dialog";
import { Button } from "~/shared/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import {
  type CodeOutcome,
  doorStaffGrantsQuery,
  type GrantProblem,
  issueCode,
  revokeGrant,
  rotateCode,
} from "./door-staff-grants";

const problemMessages: Record<GrantProblem | "failed", string> = {
  event_access_ended: "Volunteer access for this Event has ended. Its cutoff has passed.",
  event_missing: "This Event no longer exists.",
  grant_inactive: "That grant is no longer active, so its code can’t be rotated.",
  grant_missing: "That grant no longer exists.",
  failed: "The request failed. Check your connection and try again.",
};

const statusLabels: Record<DoorStaffGrant["status"], string> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
};

type PendingChange = { kind: "rotate" | "revoke"; grant: DoorStaffGrant };

export function VolunteerAccessScreen({ eventId }: { eventId: string }) {
  const id = useId();
  const queryClient = useQueryClient();
  const event = useQuery(organizerEventQuery(eventId));
  const grantsQuery = doorStaffGrantsQuery(eventId);
  const grants = useQuery(grantsQuery);

  // Raw codes live only in this state: shown once after issue or rotation, never cached.
  const [revealed, setRevealed] = useState<IssuedDoorStaffGrant | null>(null);
  const [problem, setProblem] = useState<GrantProblem | "failed" | null>(null);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [nameError, setNameError] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);

  function settle(outcome: CodeOutcome | { revoked: DoorStaffGrant } | { problem: GrantProblem }) {
    void queryClient.invalidateQueries({ queryKey: grantsQuery.queryKey });
    if ("problem" in outcome) {
      setProblem(outcome.problem);
      return;
    }
    setProblem(null);
    if ("issued" in outcome) setRevealed(outcome.issued);
    if ("revoked" in outcome && revealed?.grant.id === outcome.revoked.id) setRevealed(null);
  }

  const issue = useMutation({
    mutationFn: (name: string) => issueCode(eventId, name),
    gcTime: 0,
    retry: false,
    onSuccess: (outcome) => {
      settle(outcome);
      if ("issued" in outcome) setDisplayName("");
    },
    onError: () => setProblem("failed"),
  });

  const change = useMutation({
    mutationFn: ({ kind, grant }: PendingChange) =>
      kind === "rotate" ? rotateCode(grant.id) : revokeGrant(grant.id),
    gcTime: 0,
    retry: false,
    onSuccess: settle,
    onError: () => setProblem("failed"),
    onSettled: () => setPending(null),
  });

  if (event.isPending) return <p role="status">Loading Event…</p>;
  if (event.isError || event.data === null) {
    return (
      <section className="notice">
        <h1>Volunteer access</h1>
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>
            {event.data === null ? "This Event no longer exists." : "Couldn’t load the Event."}{" "}
            <Link to="/staff" search={{}}>
              Choose an Event
            </Link>
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  const { timeZone } = event.data;
  const cutoff = (grant: DoorStaffGrant) => formatInEventTime(grant.expiresAt, timeZone);

  return (
    <section className="notice volunteer-access">
      <p>
        <Link to="/staff" search={{}}>
          All Events
        </Link>
      </p>
      <h1>Volunteer access</h1>
      <h2>{event.data.title}</h2>
      <p>
        {formatInEventTime(event.data.startsAt, timeZone)} · {event.data.venue}
      </p>
      <p className="text-muted-foreground">
        Each named volunteer gets a Door Staff code for this Event only. Codes stop working six
        hours after the scheduled start.
      </p>

      {problem && (
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>{problemMessages[problem]}</AlertDescription>
        </Alert>
      )}

      <form
        className="mt-6 grid max-w-sm gap-4"
        noValidate
        aria-busy={issue.isPending}
        onSubmit={(submitEvent) => {
          submitEvent.preventDefault();
          const name = displayName.trim();
          setNameError(!name);
          if (!name) {
            nameInput.current?.focus();
            return;
          }
          setRevealed(null);
          issue.mutate(name);
        }}
      >
        <Field data-invalid={nameError}>
          <FieldLabel htmlFor={`${id}-name`}>Volunteer name</FieldLabel>
          <Input
            ref={nameInput}
            id={`${id}-name`}
            value={displayName}
            onChange={(changeEvent) => setDisplayName(changeEvent.target.value)}
            maxLength={80}
            autoComplete="off"
            aria-invalid={nameError}
            aria-describedby={`${id}-name-hint${nameError ? ` ${id}-name-error` : ""}`}
          />
          <FieldDescription id={`${id}-name-hint`}>
            Shown on payments and check-ins they record.
          </FieldDescription>
          {nameError && (
            <FieldError id={`${id}-name-error`}>Enter the volunteer’s name.</FieldError>
          )}
        </Field>
        <Button type="submit" disabled={issue.isPending}>
          Issue sign-in code
        </Button>
      </form>

      {revealed && (
        <RevealedCode
          issued={revealed}
          cutoff={cutoff(revealed.grant)}
          timeZone={timeZone}
          onDone={() => setRevealed(null)}
        />
      )}

      <h2 className="mt-8">Issued access</h2>
      {grants.isPending && <p role="status">Loading volunteer access…</p>}
      {grants.isError && (
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>
            Couldn’t load volunteer access.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => void grants.refetch()}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {grants.data?.length === 0 && <p>No volunteer codes issued for this Event yet.</p>}
      {grants.data && grants.data.length > 0 && (
        <table className="grant-table">
          <thead>
            <tr>
              <th scope="col">Volunteer</th>
              <th scope="col">Status</th>
              <th scope="col">Cutoff ({timeZone})</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {grants.data.map((grant) => (
              <tr key={grant.id}>
                <td>{grant.displayName}</td>
                <td>{statusLabels[grant.status]}</td>
                <td>{cutoff(grant)}</td>
                <td>
                  {grant.status === "active" && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Rotate code for ${grant.displayName}`}
                        onClick={() => setPending({ kind: "rotate", grant })}
                      >
                        Rotate code
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        aria-label={`Revoke access for ${grant.displayName}`}
                        onClick={() => setPending({ kind: "revoke", grant })}
                      >
                        Revoke
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !change.isPending) setPending(null);
        }}
      >
        <AlertDialogContent>
          {pending && <ChangeConfirmation change={pending} cutoff={cutoff(pending.grant)} />}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={change.isPending}>Cancel</AlertDialogCancel>
            <Button
              variant={pending?.kind === "revoke" ? "destructive" : "default"}
              disabled={change.isPending}
              onClick={() => pending && change.mutate(pending)}
            >
              {pending?.kind === "revoke" ? "Revoke access" : "Rotate code"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function ChangeConfirmation({ change, cutoff }: { change: PendingChange; cutoff: string }) {
  const name = change.grant.displayName;
  return change.kind === "rotate" ? (
    <AlertDialogHeader>
      <AlertDialogTitle>Rotate {name}’s code?</AlertDialogTitle>
      <AlertDialogDescription>
        The current code stops working and {name} is signed out. Give them the new code. The cutoff
        stays {cutoff}.
      </AlertDialogDescription>
    </AlertDialogHeader>
  ) : (
    <AlertDialogHeader>
      <AlertDialogTitle>Revoke {name}’s access?</AlertDialogTitle>
      <AlertDialogDescription>
        {name} is signed out and the code stops working for good. Payments and check-ins they
        recorded stay attributed to them.
      </AlertDialogDescription>
    </AlertDialogHeader>
  );
}

function RevealedCode({
  issued,
  cutoff,
  timeZone,
  onDone,
}: {
  issued: IssuedDoorStaffGrant;
  cutoff: string;
  timeZone: string;
  onDone: () => void;
}) {
  const headingId = useId();
  const [copied, setCopied] = useState<boolean | null>(null);
  const name = issued.grant.displayName;

  return (
    <section
      className="mt-6 grid max-w-lg gap-2 rounded-2xl border bg-card px-4 py-3"
      aria-labelledby={headingId}
    >
      <h2 id={headingId} className="font-medium">
        Sign-in code for {name}
      </h2>
      <code className="signin-code" data-testid="sign-in-code">
        {issued.code}
      </code>
      <p>
        Valid until {cutoff} ({timeZone}). Hand it directly to {name}. Bookie won’t show it again.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            navigator.clipboard.writeText(issued.code).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          Copy code
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Done
        </Button>
        <span role="status">
          {copied === true && "Copied."}
          {copied === false && "Couldn’t copy. Select the code instead."}
        </span>
      </div>
    </section>
  );
}
