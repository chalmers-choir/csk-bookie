import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";
import type {
  DoorStaffGrant,
  IssuedDoorStaffGrant,
  OrganizerEvent,
} from "~/api/generated/types.gen";
import { organizerEventQuery, organizerEventsQuery } from "~/features/events/staff-events";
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
import { Badge } from "~/shared/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/shared/ui/table";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "~/shared/ui/empty";
import { LoadingRows, PageHeader, ScreenMessage, SectionHeading } from "~/shared/page";
import { Ticket, TicketTear } from "~/shared/ticket";
import { easeOut } from "~/shared/motion";
import { buttonVariants } from "~/shared/ui/button";
import {
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
  UserPlusIcon,
  UserXIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  type CodeOutcome,
  doorStaffGrantsQuery,
  type GrantProblem,
  issueCode,
  revokeGrant,
  rotateCode,
  saveAssignments,
} from "./door-staff-grants";

const problemMessages: Record<GrantProblem | "failed", string> = {
  event_access_ended: "Volunteer access for this Event has ended. Its cutoff has passed.",
  event_missing: "This Event no longer exists.",
  grant_inactive: "That grant is no longer active, so its code can’t be rotated.",
  invalid_assignments: "Choose at least one Performance from this Event.",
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
  const organizerEvents = useQuery(organizerEventsQuery);
  const grantsQuery = doorStaffGrantsQuery(eventId);
  const grants = useQuery(grantsQuery);

  // Raw codes live only in this state: shown once after issue or rotation, never cached.
  const [revealed, setRevealed] = useState<IssuedDoorStaffGrant | null>(null);
  const [problem, setProblem] = useState<GrantProblem | "failed" | null>(null);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [assignments, setAssignments] = useState([eventId]);
  const [editing, setEditing] = useState<{ grant: DoorStaffGrant; ids: string[] } | null>(null);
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
    mutationFn: (name: string) => issueCode(eventId, name, assignments),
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

  const editAssignments = useMutation({
    mutationFn: ({ grant, ids }: NonNullable<typeof editing>) => saveAssignments(grant.id, ids),
    onSuccess: (grant) => {
      if (revealed?.grant.id === grant.id) setRevealed({ ...revealed, grant });
      void queryClient.invalidateQueries({ queryKey: grantsQuery.queryKey });
      setEditing(null);
      setProblem(null);
    },
    onError: () => setProblem("failed"),
  });

  if (event.isPending) return <LoadingRows label="Loading Event…" />;
  if (event.isError || event.data === null) {
    return (
      <ScreenMessage
        icon={<TriangleAlertIcon />}
        title="Volunteer access"
        actions={
          <Link className={buttonVariants({ variant: "outline" })} to="/staff" search={{}}>
            Choose an Event
          </Link>
        }
      >
        <p role="alert">
          {event.data === null ? "This Event no longer exists." : "Couldn’t load the Event."}
        </p>
      </ScreenMessage>
    );
  }

  const { timeZone, concertId } = event.data;
  const performances = organizerEvents.data?.filter((show) => show.concertId === concertId) ?? [
    event.data,
  ];
  const cutoff = (grant: DoorStaffGrant) => formatInEventTime(grant.expiresAt, timeZone);

  return (
    <section>
      <PageHeader
        back={{ label: "All Events", to: "/staff", search: {} }}
        title="Volunteer access"
        meta={
          <>
            <h2 className="font-medium text-foreground">{event.data.title}</h2>
          </>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-8">
        <div className="grid gap-4 lg:sticky lg:top-[calc(var(--header-height)+1.5rem)]">
          <form
            className="grid gap-4 rounded-2xl border bg-card p-4"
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
            <p className="text-sm text-muted-foreground">
              One code covers the selected Performances. Access to each ends six hours after its
              start.
            </p>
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
            <AssignmentPicker
              performances={performances}
              ids={assignments}
              onChange={setAssignments}
            />
            <Button type="submit" disabled={issue.isPending || !assignments.length}>
              <UserPlusIcon aria-hidden="true" />
              Issue sign-in code
            </Button>
          </form>

          {problem && (
            <Alert variant="destructive">
              <AlertDescription>{problemMessages[problem]}</AlertDescription>
            </Alert>
          )}

          <AnimatePresence mode="wait">
            {revealed && (
              <RevealedCode
                key={revealed.grant.id}
                issued={revealed}
                cutoff={cutoff(revealed.grant)}
                timeZone={timeZone}
                onDone={() => setRevealed(null)}
              />
            )}
          </AnimatePresence>
        </div>

        <div className="grid gap-3">
          <SectionHeading>Issued access</SectionHeading>
          {grants.isPending && (
            <p role="status" className="text-sm text-muted-foreground">
              Loading volunteer access…
            </p>
          )}
          {grants.isError && (
            <Alert variant="destructive">
              <AlertDescription>
                Couldn’t load volunteer access.{" "}
                <Button variant="link" className="h-auto p-0" onClick={() => void grants.refetch()}>
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {grants.data?.length === 0 && (
            <Empty className="border border-dashed bg-card/60 p-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KeyRoundIcon />
                </EmptyMedia>
                <EmptyDescription>No volunteer codes issued for this Event yet.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
          {grants.data && grants.data.length > 0 && (
            <div className="overflow-hidden rounded-2xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Volunteer</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden sm:table-cell">Cutoff ({timeZone})</TableHead>
                    <TableHead className="pr-4">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {grants.data.map((grant) => (
                    <TableRow key={grant.id}>
                      <TableCell className="pl-4 whitespace-normal">
                        <span className="font-medium">{grant.displayName}</span>
                        {performances
                          .filter((show) => grant.performanceIds.includes(show.id))
                          .map((show) => (
                            <span key={show.id} className="block text-xs text-muted-foreground">
                              {formatInEventTime(show.startsAt, show.timeZone)}
                            </span>
                          ))}
                        <span className="block text-xs text-muted-foreground sm:hidden">
                          Until {cutoff(grant)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            grant.status === "active"
                              ? "default"
                              : grant.status === "revoked"
                                ? "destructive"
                                : "outline"
                          }
                        >
                          {statusLabels[grant.status]}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground tabular sm:table-cell">
                        {cutoff(grant)}
                      </TableCell>
                      <TableCell className="pr-4">
                        {grant.status !== "revoked" && (
                          <div className="flex flex-wrap justify-end gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setProblem(null);
                                setEditing({ grant, ids: grant.performanceIds });
                              }}
                            >
                              Edit Performances
                            </Button>
                            {grant.status === "active" && (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Rotate code for ${grant.displayName}`}
                                onClick={() => setPending({ kind: "rotate", grant })}
                              >
                                <RefreshCwIcon aria-hidden="true" />
                                <span className="hidden md:inline">Rotate code</span>
                              </Button>
                            )}
                            <Button
                              variant="destructive"
                              size="sm"
                              aria-label={`Revoke access for ${grant.displayName}`}
                              onClick={() => setPending({ kind: "revoke", grant })}
                            >
                              <UserXIcon aria-hidden="true" />
                              <span className="hidden md:inline">Revoke</span>
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </div>

      <AlertDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open && !editAssignments.isPending) setEditing(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Edit Performances for {editing?.grant.displayName}</AlertDialogTitle>
            <AlertDialogDescription>
              Changes apply to the existing code and session.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {editing && (
            <AssignmentPicker
              performances={performances}
              ids={editing.ids}
              onChange={(ids) => setEditing({ ...editing, ids })}
            />
          )}
          {editAssignments.isError && <p role="alert">Couldn’t save the assignments. Try again.</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={editAssignments.isPending}>Cancel</AlertDialogCancel>
            <Button
              disabled={!editing?.ids.length || editAssignments.isPending}
              onClick={() => editing && editAssignments.mutate(editing)}
            >
              Save assignments
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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

function AssignmentPicker({
  performances,
  ids,
  onChange,
}: {
  performances: OrganizerEvent[];
  ids: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Performances</legend>
      {performances.map((show) => (
        <label key={show.id} className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={ids.includes(show.id)}
            onChange={({ target }) =>
              onChange(target.checked ? [...ids, show.id] : ids.filter((id) => id !== show.id))
            }
          />
          {formatInEventTime(show.startsAt, show.timeZone)} · {show.venue}
        </label>
      ))}
    </fieldset>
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
  // Tied to the code it describes, so a rotation never shows the old code's copy result.
  const [copyResult, setCopyResult] = useState<{ code: string; ok: boolean } | null>(null);
  const copied = copyResult?.code === issued.code ? copyResult.ok : null;
  const setCopied = (ok: boolean) => setCopyResult({ code: issued.code, ok });
  const name = issued.grant.displayName;

  return (
    <motion.section
      aria-labelledby={headingId}
      initial={{ opacity: 0, y: -12, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.15 } }}
      transition={{ duration: 0.45, ease: easeOut }}
    >
      <Ticket notch="3.25rem">
        <div className="flex h-13 items-center gap-2 bg-brass px-5 text-white">
          <KeyRoundIcon aria-hidden="true" className="size-4" />
          <h2 id={headingId} className="truncate text-sm font-semibold">
            Sign-in code for {name}
          </h2>
        </div>
        <TicketTear className="border-transparent" />
        <div className="grid gap-3 px-5 pt-4 pb-5">
          <code
            className="block text-center font-sans text-xl font-semibold tracking-[0.06em] whitespace-nowrap text-foreground tabular select-all"
            data-testid="sign-in-code"
          >
            {issued.code}
          </code>
          <p className="text-sm text-muted-foreground">
            Valid until {cutoff} ({timeZone}). Hand it directly to {name}. Bookie won’t show it
            again.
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
              {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
              Copy code
            </Button>
            <Button size="sm" variant="ghost" onClick={onDone}>
              Done
            </Button>
            <span role="status" className="text-sm text-muted-foreground">
              {copied === true && "Copied."}
              {copied === false && "Couldn’t copy. Select the code instead."}
            </span>
          </div>
        </div>
      </Ticket>
    </motion.section>
  );
}
