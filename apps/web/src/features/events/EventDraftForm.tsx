import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import { Textarea } from "~/shared/ui/textarea";
import {
  type DraftProblem,
  draftInput,
  draftPatch,
  draftProblemMessages,
  draftValuesFrom,
  type EventDraftField,
  type EventDraftValues,
  lockedDraftFields,
  newEventDraft,
  validateDraft,
} from "./event-draft";
import { EventDateTimeField } from "./EventDateTimeField";
import { createEventDraft, type EventChangeOutcome, saveEventDraft } from "./staff-events";

type SaveProblem = Extract<EventChangeOutcome, { problem: string }>["problem"] | "failed";

const saveProblemMessages: Record<SaveProblem, string> = {
  EVENT_SLUG_IN_USE: "Another Event already uses this link.",
  EVENT_COPY_REQUIRED: "A published Event needs a title and description.",
  EVENT_NOT_PUBLISHED: "This Event isn’t published.",
  EVENT_HAS_BOOKINGS: "This Event already has Bookings.",
  EVENT_SLUG_OR_CURRENCY_LOCKED:
    "The link and currency were fixed when the Event was first published. Your other changes weren’t saved.",
  EVENT_PERFORMANCE_LOCKED:
    "This Event has a Booking now, so its date, time, time zone and venue are fixed. Your changes weren’t saved.",
  EVENT_ALREADY_STARTED:
    "The performance has started, so capacity and the booking window can’t change. Your changes weren’t saved.",
  EVENT_CAPACITY_BELOW_RESERVED:
    "Capacity can’t go below the Tickets already reserved. Existing Bookings are unchanged.",
  EVENT_NOT_FOUND: "This Event no longer exists.",
  INVALID_REQUEST:
    "The schedule was rejected. Booking must close no later than the start and open before it closes.",
  failed: "The request failed. Check your connection and try again.",
};

/** Server answers that belong next to one field rather than above the form. */
const fieldForProblem: Partial<Record<SaveProblem, EventDraftField>> = {
  EVENT_SLUG_IN_USE: "slug",
  EVENT_CAPACITY_BELOW_RESERVED: "capacity",
};

/** Answers meaning the saved Event changed under the Organizer, so the page reloads it. */
const staleProblems: SaveProblem[] = [
  "EVENT_SLUG_OR_CURRENCY_LOCKED",
  "EVENT_PERFORMANCE_LOCKED",
  "EVENT_ALREADY_STARTED",
  "EVENT_CAPACITY_BELOW_RESERVED",
];

const lockReasons: Partial<Record<EventDraftField, string>> = {
  slug: "Fixed since the first publication, so the shared link stays the same.",
  currency: "Fixed since the first publication.",
  venue: "Fixed after the first Booking.",
  timeZone: "Fixed after the first Booking.",
  startsAt: "Fixed after the first Booking.",
  capacity: "Fixed once the performance has started.",
  bookingOpensAt: "Fixed once the performance has started.",
  bookingClosesAt: "Fixed once the performance has started.",
};

const timeZones = Intl.supportedValuesOf("timeZone");

interface EventDraftFormProps {
  /** The saved Event, or null to create a new draft. */
  event: OrganizerEvent | null;
  onSaved: (event: OrganizerEvent) => void;
  /** Reloads the saved Event after the server reports it changed meanwhile. */
  onStale?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function EventDraftForm({ event, onSaved, onStale, onDirtyChange }: EventDraftFormProps) {
  const id = useId();
  const savedValues = event ? draftValuesFrom(event) : newEventDraft;
  const [now] = useState(() => new Date());
  const locked = lockedDraftFields(event, now);
  const inputs = useRef<Partial<Record<EventDraftField, HTMLElement | null>>>({});
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [fieldProblems, setFieldProblems] = useState<Partial<Record<EventDraftField, string>>>({});
  const [savedNotice, setSavedNotice] = useState(false);

  const save = useMutation({
    mutationFn: (values: EventDraftValues) =>
      event
        ? saveEventDraft(event.id, draftPatch(event, values))
        : createEventDraft(draftInput(values)),
    retry: false,
  });

  const form = useForm({
    defaultValues: savedValues,
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const problems = validateDraft(value, {
          published: event?.status === "published",
          reservedTicketCount: event?.reservedTicketCount ?? 0,
        });
        for (const field of locked) delete problems[field];
        return Object.keys(problems).length ? { fields: problems } : undefined;
      },
    },
    onSubmitInvalid: ({ formApi }) => {
      const firstInvalid = (Object.keys(savedValues) as EventDraftField[]).find(
        (name) => formApi.getFieldMeta(name)?.errors.length,
      );
      if (firstInvalid) inputs.current[firstInvalid]?.focus();
    },
    onSubmit: async ({ value }) => {
      setProblem(null);
      setSavedNotice(false);
      let outcome: EventChangeOutcome;
      try {
        outcome = await save.mutateAsync(value);
      } catch {
        setProblem("failed");
        return;
      }
      if ("event" in outcome) {
        form.reset(draftValuesFrom(outcome.event));
        setSavedNotice(Boolean(event));
        onSaved(outcome.event);
        return;
      }
      const field = fieldForProblem[outcome.problem];
      if (field) {
        setFieldProblems((current) => ({
          ...current,
          [field]: saveProblemMessages[outcome.problem],
        }));
        inputs.current[field]?.focus();
      } else {
        setProblem(outcome.problem);
      }
      if (staleProblems.includes(outcome.problem)) onStale?.();
    },
  });

  // A reload after publication or another Organizer's save refreshes untouched fields.
  // Fields the reload locked go back to their saved values, so a rejected change can't stick.
  const savedKey = JSON.stringify(savedValues);
  const lockedKey = [...locked].join();
  useEffect(() => {
    const saved = JSON.parse(savedKey) as EventDraftValues;
    if (!form.state.isDirty) {
      form.reset(saved);
      return;
    }
    for (const field of lockedKey.split(",").filter(Boolean) as EventDraftField[]) {
      form.setFieldValue(field, saved[field]);
    }
  }, [form, savedKey, lockedKey]);

  function fieldError(name: EventDraftField, errors: unknown[]) {
    const clientProblem = errors[0] as DraftProblem | undefined;
    return clientProblem ? draftProblemMessages[clientProblem] : fieldProblems[name];
  }

  function clearFieldProblem(name: EventDraftField) {
    setSavedNotice(false);
    setFieldProblems((current) => (current[name] ? { ...current, [name]: undefined } : current));
  }

  function renderText(
    name: Exclude<EventDraftField, "startsAt" | "bookingOpensAt" | "bookingClosesAt">,
    label: string,
    options: {
      hint?: string;
      multiline?: boolean;
      prefix?: string;
    } & React.ComponentProps<"input"> = {},
  ) {
    const { hint, multiline, prefix, ...inputProps } = options;
    return (
      <form.Field name={name}>
        {(field) => {
          const error = fieldError(name, field.state.meta.errors);
          const inputId = `${id}-${name}`;
          const lockReason = locked.has(name) ? lockReasons[name] : undefined;
          const description = lockReason ?? hint;
          const describedBy = [description && `${inputId}-hint`, error && `${inputId}-error`]
            .filter(Boolean)
            .join(" ");
          const shared = {
            id: inputId,
            name,
            value: field.state.value,
            disabled: Boolean(lockReason),
            onBlur: field.handleBlur,
            "aria-invalid": Boolean(error),
            "aria-describedby": describedBy || undefined,
          };
          return (
            <Field data-invalid={Boolean(error)} data-disabled={Boolean(lockReason)}>
              <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
              {multiline ? (
                <Textarea
                  {...shared}
                  ref={(element) => {
                    inputs.current[name] = element;
                  }}
                  rows={5}
                  onChange={(change) => {
                    field.handleChange(change.target.value);
                    clearFieldProblem(name);
                  }}
                />
              ) : name === "timeZone" ? (
                <select
                  {...shared}
                  ref={(element) => {
                    inputs.current[name] = element;
                  }}
                  className="h-9 w-full rounded-4xl border border-input bg-transparent px-3 text-sm disabled:opacity-50 aria-invalid:border-destructive"
                  onChange={(change) => {
                    field.handleChange(change.target.value);
                    clearFieldProblem(name);
                  }}
                >
                  {timeZones.map((zone) => (
                    <option key={zone}>{zone}</option>
                  ))}
                </select>
              ) : (
                <div className="flex items-center gap-2">
                  {prefix && (
                    <span className="text-sm text-muted-foreground" aria-hidden="true">
                      {prefix}
                    </span>
                  )}
                  <Input
                    {...inputProps}
                    {...shared}
                    ref={(element) => {
                      inputs.current[name] = element;
                    }}
                    onChange={(change) => {
                      field.handleChange(change.target.value);
                      clearFieldProblem(name);
                    }}
                  />
                </div>
              )}
              {description && (
                <FieldDescription id={`${inputId}-hint`}>{description}</FieldDescription>
              )}
              {error && <FieldError id={`${inputId}-error`}>{error}</FieldError>}
            </Field>
          );
        }}
      </form.Field>
    );
  }

  function renderDateTime(
    name: "startsAt" | "bookingOpensAt" | "bookingClosesAt",
    label: string,
    hint: string,
    clearLabel?: string,
  ) {
    return (
      <form.Field name={name}>
        {(field) => (
          <EventDateTimeField
            id={`${id}-${name}`}
            label={label}
            value={field.state.value}
            onChange={(value) => {
              field.handleChange(value);
              clearFieldProblem(name);
            }}
            onBlur={field.handleBlur}
            hint={(locked.has(name) && lockReasons[name]) || hint}
            error={fieldError(name, field.state.meta.errors)}
            disabled={locked.has(name)}
            clearLabel={clearLabel}
            dateRef={(element) => {
              inputs.current[name] = element;
            }}
          />
        )}
      </form.Field>
    );
  }

  return (
    <form
      className="event-draft-form"
      noValidate
      aria-busy={save.isPending}
      onSubmit={(submitEvent) => {
        submitEvent.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Subscribe selector={(state) => JSON.stringify(state.values) !== savedKey}>
        {(dirty) => <DirtyReporter dirty={dirty} onDirtyChange={onDirtyChange} />}
      </form.Subscribe>

      <FieldGroup>
        <FieldSet>
          <FieldLegend>Event copy</FieldLegend>
          <FieldDescription>Guests see this text in both Swedish and English.</FieldDescription>
          {renderText("title", "Title")}
          {renderText("description", "Description", { multiline: true })}
        </FieldSet>

        <FieldSet>
          <FieldLegend>Performance</FieldLegend>
          {renderText("venue", "Venue", { autoComplete: "off" })}
          {renderText("timeZone", "Time zone", {
            hint: "Dates and times below are in this zone.",
          })}
          <form.Subscribe selector={(state) => state.values.timeZone}>
            {(timeZone) => renderDateTime("startsAt", "Performance start", `In ${timeZone}.`)}
          </form.Subscribe>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Booking</FieldLegend>
          {renderText("capacity", "Capacity", {
            hint: event
              ? `${event.reservedTicketCount} Tickets reserved so far. Capacity can’t go below that.`
              : "The number of Tickets guests can book.",
            type: "number",
            inputMode: "numeric",
            min: event?.reservedTicketCount ?? 0,
            step: 1,
          })}
          {renderDateTime(
            "bookingOpensAt",
            "Booking opens",
            "Leave empty to open booking on publication.",
            "Open on publication",
          )}
          {renderDateTime(
            "bookingClosesAt",
            "Booking closes",
            "Leave empty to close booking at the performance start.",
            "Close at start",
          )}
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            {renderText("price", "Door price", {
              hint: "Per Ticket, paid at the door. Use 0 for free admission. Existing Bookings keep their price.",
              inputMode: "decimal",
              autoComplete: "off",
            })}
            {renderText("currency", "Currency", { maxLength: 3, autoComplete: "off" })}
          </div>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Link</FieldLegend>
          {renderText("slug", "Link name", {
            prefix: "/events/",
            hint: "Fixed at the first publication.",
            autoComplete: "off",
          })}
        </FieldSet>
      </FieldGroup>

      {problem && (
        <Alert variant="destructive">
          <AlertDescription>{saveProblemMessages[problem]}</AlertDescription>
        </Alert>
      )}
      <p className="sr-only" role="status">
        {save.isPending ? "Saving…" : savedNotice ? "Changes saved." : ""}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {event ? "Save changes" : "Create draft"}
        </Button>
        {savedNotice && <span className="text-sm text-muted-foreground">Changes saved.</span>}
      </div>
    </form>
  );
}

function DirtyReporter({
  dirty,
  onDirtyChange,
}: {
  dirty: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  return null;
}
