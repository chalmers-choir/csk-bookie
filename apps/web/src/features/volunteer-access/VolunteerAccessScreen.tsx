import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { useId, useRef, useState } from "react";
import type {
  DoorStaffGrant,
  IssuedDoorStaffGrant,
  OrganizerPerformance,
} from "~/api/generated/types.gen";
import { formatShowDate } from "~/features/events/admin-ui";
import { useOrganizerEvent } from "~/features/events/EventLayout";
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
import { Checkbox } from "~/shared/ui/checkbox";
import { Field, FieldError, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import { Badge } from "~/shared/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/shared/ui/table";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "~/shared/ui/empty";
import { Ticket, TicketTear } from "~/shared/ticket";
import { easeOut } from "~/shared/motion";
import {
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  RefreshCwIcon,
  PlusIcon,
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

type PendingChange = { kind: "rotate" | "revoke"; grant: DoorStaffGrant };

export function VolunteerAccessScreen({ eventId }: { eventId: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const id = useId();
  const queryClient = useQueryClient();
  const event = useOrganizerEvent(eventId);
  const grantsQuery = doorStaffGrantsQuery(eventId);
  const grants = useQuery(grantsQuery);

  // Raw codes live only in this state: shown once after issue or rotation, never cached.
  const [revealed, setRevealed] = useState<IssuedDoorStaffGrant | null>(null);
  const [problem, setProblem] = useState<GrantProblem | "failed" | null>(null);
  const [pending, setPending] = useState<PendingChange | null>(null);
  // Until the Organizer picks, a new code covers every performance that hasn't started.
  const [picked, setPicked] = useState<string[] | null>(null);
  const performances = event.data?.performances ?? [];
  const assignments = picked ?? performances.filter((show) => !show.started).map((show) => show.id);
  const setAssignments = setPicked;
  const [editing, setEditing] = useState<{ grant: DoorStaffGrant; ids: string[] } | null>(null);
  const [adding, setAdding] = useState(false);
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
      if ("issued" in outcome) {
        setDisplayName("");
        setPicked(null);
        setAdding(false);
      }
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

  if (!event.data) return null;
  const timeZone = performances[0]?.timeZone ?? "Europe/Stockholm";
  const cutoff = (grant: DoorStaffGrant) => formatInEventTime(locale, grant.expiresAt, timeZone);

  return (
    <section className="grid gap-6">
      <Button className="justify-self-end" variant="outline" onClick={() => setAdding(true)}>
        <PlusIcon aria-hidden="true" /> {t("Volunteers.add")}
      </Button>
      <AlertDialog
        open={adding}
        onOpenChange={(open) => {
          if (!issue.isPending) {
            setAdding(open);
            if (open) setProblem(null);
          }
        }}
      >
        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Volunteers.add")}</AlertDialogTitle>
          </AlertDialogHeader>
          <form
            className="grid gap-4"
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
              <FieldLabel htmlFor={`${id}-name`}>{t("Volunteers.name")}</FieldLabel>
              <Input
                ref={nameInput}
                id={`${id}-name`}
                value={displayName}
                onChange={(changeEvent) => setDisplayName(changeEvent.target.value)}
                maxLength={80}
                autoComplete="off"
                aria-invalid={nameError}
                aria-describedby={nameError ? `${id}-name-error` : undefined}
              />
              {nameError && (
                <FieldError id={`${id}-name-error`}>{t("Volunteers.nameRequired")}</FieldError>
              )}
            </Field>
            <AssignmentPicker
              performances={performances}
              ids={assignments}
              onChange={setAssignments}
            />
            <Button type="submit" disabled={issue.isPending || !assignments.length}>
              <PlusIcon aria-hidden="true" />
              {t("Volunteers.createCode")}
            </Button>
            {problem && (
              <Alert variant="destructive">
                <AlertDescription>{t(`Volunteers.problems.${problem}`)}</AlertDescription>
              </Alert>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => setAdding(false)}
              disabled={issue.isPending}
            >
              {t("Common.cancel")}
            </Button>
          </form>
        </AlertDialogContent>
      </AlertDialog>

      {problem && !adding && (
        <Alert variant="destructive">
          <AlertDescription>{t(`Volunteers.problems.${problem}`)}</AlertDescription>
        </Alert>
      )}

      <AnimatePresence mode="wait">
        {revealed && (
          <RevealedCode
            key={revealed.grant.id}
            issued={revealed}
            cutoff={formatInEventTime(locale, revealed.grant.expiresAt, timeZone, {
              showTimeZone: false,
            })}
            onDone={() => setRevealed(null)}
          />
        )}
      </AnimatePresence>
      <div className="grid gap-3">
        {grants.isPending && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("Volunteers.loading")}
          </p>
        )}
        {grants.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              {t("Volunteers.loadFailed")}{" "}
              <Button variant="link" className="h-auto p-0" onClick={() => void grants.refetch()}>
                {t("Common.tryAgain")}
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
              <EmptyDescription>{t("Volunteers.none")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {grants.data && grants.data.length > 0 && (
          <div className="overflow-hidden rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">{t("Volunteers.volunteer")}</TableHead>
                  <TableHead>{t("Volunteers.statusTitle")}</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">{t("Volunteers.actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {grants.data.map((grant) => (
                  <TableRow key={grant.id}>
                    <TableCell className="pl-4 font-medium whitespace-normal">
                      {grant.displayName}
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
                        {t(`Volunteers.status.${grant.status}`)}
                      </Badge>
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
                            {t("Common.performances")}
                          </Button>
                          {grant.status === "active" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={t("Volunteers.replaceCodeFor", {
                                name: grant.displayName,
                              })}
                              onClick={() => setPending({ kind: "rotate", grant })}
                            >
                              <RefreshCwIcon aria-hidden="true" />
                              <span className="hidden md:inline">{t("Volunteers.newCode")}</span>
                            </Button>
                          )}
                          <Button
                            variant="destructive"
                            size="sm"
                            aria-label={t("Volunteers.removeAccessFor", {
                              name: grant.displayName,
                            })}
                            onClick={() => setPending({ kind: "revoke", grant })}
                          >
                            <UserXIcon aria-hidden="true" />
                            <span className="hidden md:inline">{t("Volunteers.remove")}</span>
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
      <AlertDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open && !editAssignments.isPending) setEditing(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Volunteers.performancesFor", { name: editing?.grant.displayName ?? "" })}
            </AlertDialogTitle>
          </AlertDialogHeader>
          {editing && (
            <AssignmentPicker
              performances={performances}
              ids={editing.ids}
              onChange={(ids) => setEditing({ ...editing, ids })}
            />
          )}
          {editAssignments.isError && <p role="alert">{t("Volunteers.saveFailed")}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={editAssignments.isPending}>
              {t("Common.cancel")}
            </AlertDialogCancel>
            <Button
              disabled={!editing?.ids.length || editAssignments.isPending}
              onClick={() => editing && editAssignments.mutate(editing)}
            >
              {t("Volunteers.savePerformances")}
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
            <AlertDialogCancel disabled={change.isPending}>{t("Common.cancel")}</AlertDialogCancel>
            <Button
              variant={pending?.kind === "revoke" ? "destructive" : "default"}
              disabled={change.isPending}
              onClick={() => pending && change.mutate(pending)}
            >
              {pending?.kind === "revoke"
                ? t("Volunteers.removeAccess")
                : t("Volunteers.replaceCode")}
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
  performances: OrganizerPerformance[];
  ids: string[];
  onChange: (ids: string[]) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const id = useId();
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">{t("Common.performances")}</legend>
      {performances.map((show) => (
        <label key={show.id} className="flex cursor-pointer items-start gap-2 text-sm">
          <Checkbox
            className="mt-0.5"
            aria-labelledby={`${id}-${show.id}`}
            checked={ids.includes(show.id)}
            onCheckedChange={(checked) =>
              onChange(checked ? [...ids, show.id] : ids.filter((id) => id !== show.id))
            }
          />
          <span id={`${id}-${show.id}`}>
            {formatShowDate(locale, show.startsAt, show.timeZone)}
            <span className="block text-xs text-muted-foreground">
              {show.venue}
              {show.status === "draft" && `, ${t("Volunteers.draft")}`}
              {show.started && `, ${t("Volunteers.started")}`}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function ChangeConfirmation({ change, cutoff }: { change: PendingChange; cutoff: string }) {
  const t = useTranslations();
  const name = change.grant.displayName;
  return change.kind === "rotate" ? (
    <AlertDialogHeader>
      <AlertDialogTitle>{t("Volunteers.confirmRotate", { name })}</AlertDialogTitle>
      <AlertDialogDescription>
        {t("Volunteers.confirmRotateBody", { cutoff })}
      </AlertDialogDescription>
    </AlertDialogHeader>
  ) : (
    <AlertDialogHeader>
      <AlertDialogTitle>{t("Volunteers.confirmRevoke", { name })}</AlertDialogTitle>
      <AlertDialogDescription>{t("Volunteers.confirmRevokeBody")}</AlertDialogDescription>
    </AlertDialogHeader>
  );
}

function RevealedCode({
  issued,
  cutoff,
  onDone,
}: {
  issued: IssuedDoorStaffGrant;
  cutoff: string;
  onDone: () => void;
}) {
  const t = useTranslations();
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
            {t("Volunteers.codeFor", { name })}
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
          <p className="text-sm text-muted-foreground">{t("Volunteers.codeOnce", { cutoff })}</p>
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
              {t("Volunteers.copy")}
            </Button>
            <Button size="sm" variant="ghost" onClick={onDone}>
              {t("Volunteers.done")}
            </Button>
            <span role="status" className="text-sm text-muted-foreground">
              {copied === true && t("Volunteers.copied")}
              {copied === false && t("Volunteers.copyFailed")}
            </span>
          </div>
        </div>
      </Ticket>
    </motion.section>
  );
}
