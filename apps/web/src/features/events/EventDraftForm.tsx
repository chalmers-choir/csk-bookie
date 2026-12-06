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
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/shared/ui/input-group";
import { NativeSelect, NativeSelectOption } from "~/shared/ui/native-select";
import { Spinner } from "~/shared/ui/spinner";
import { Reveal } from "~/shared/motion";
import { CheckIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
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
  performanceSource?: OrganizerEvent;
  copyPerformanceSettings?: boolean;
  /** Reloads the saved Event after the server reports it changed meanwhile. */
  onStale?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function EventDraftForm({
  event,
  onSaved,
  onStale,
  onDirtyChange,
  performanceSource,
  copyPerformanceSettings,
}: EventDraftFormProps) {
  const id = useId();
  const [initialDraft] = useState(() =>
    performanceSource
      ? {
          ...draftValuesFrom(performanceSource),
          startsAt: "",
          ...(!copyPerformanceSettings && {
            venue: "",
            capacity: "",
            bookingOpensAt: "",
            bookingClosesAt: "",
          }),
        }
      : {
          ...newEventDraft,
          priceClasses: [{ id: crypto.randomUUID(), name: "Ordinary", online: "0", door: "" }],
        },
  );
  const savedValues = event ? draftValuesFrom(event) : initialDraft;
  const [now] = useState(() => new Date());
  const locked = lockedDraftFields(event, now);
  const inputs = useRef<Partial<Record<EventDraftField, HTMLElement | null>>>({});
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [fieldProblems, setFieldProblems] = useState<Partial<Record<EventDraftField, string>>>({});
  const [savedNotice, setSavedNotice] = useState(false);

  const save = useMutation({
    mutationFn: (values: EventDraftValues) => {
      if (event) return saveEventDraft(event.id, draftPatch(event, values));
      const input = draftInput(values);
      return createEventDraft(
        performanceSource
          ? {
              concertId: performanceSource.concertId,
              venue: input.venue,
              schedule: input.schedule,
              capacity: input.capacity,
            }
          : input,
      );
    },
    retry: false,
  });

  const form = useForm({
    defaultValues: savedValues,
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const problems = validateDraft(value, {
          published: event?.concertHasBeenPublished ?? false,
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
    name: Exclude<
      EventDraftField,
      "startsAt" | "bookingOpensAt" | "bookingClosesAt" | "priceClasses" | "allowReservations"
    >,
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
                <NativeSelect
                  {...shared}
                  className="w-full"
                  ref={(element: HTMLSelectElement | null) => {
                    inputs.current[name] = element;
                  }}
                  onChange={(change) => {
                    field.handleChange(change.target.value);
                    clearFieldProblem(name);
                  }}
                >
                  {timeZones.map((zone) => (
                    <NativeSelectOption key={zone}>{zone}</NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : prefix ? (
                <InputGroup data-disabled={Boolean(lockReason)}>
                  <InputGroupAddon aria-hidden="true" className="pr-0 font-normal">
                    {prefix}
                  </InputGroupAddon>
                  <InputGroupInput
                    {...inputProps}
                    {...shared}
                    className="pl-0.5"
                    ref={(element) => {
                      inputs.current[name] = element;
                    }}
                    onChange={(change) => {
                      field.handleChange(change.target.value);
                      clearFieldProblem(name);
                    }}
                  />
                </InputGroup>
              ) : (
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
      className="grid gap-4"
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

      <FieldGroup className="gap-4">
        {!performanceSource && (
          <FormPanel>
            <FieldSet>
              <FieldLegend>Shared Event copy</FieldLegend>
              <FieldDescription className="-mt-4">
                Guests see this text in both Swedish and English.
              </FieldDescription>
              {renderText("title", "Title")}
              {renderText("description", "Description", { multiline: true })}
            </FieldSet>
          </FormPanel>
        )}

        <FormPanel>
          <FieldSet>
            <FieldLegend>Performance</FieldLegend>
            <div className="grid gap-6 sm:grid-cols-2 sm:gap-4">
              {renderText("venue", "Venue", { autoComplete: "off" })}
              {renderText("timeZone", "Time zone", {
                hint: "Dates and times below are in this zone.",
              })}
            </div>
            <form.Subscribe selector={(state) => state.values.timeZone}>
              {(timeZone) => renderDateTime("startsAt", "Performance start", `In ${timeZone}.`)}
            </form.Subscribe>
          </FieldSet>
        </FormPanel>

        <FormPanel>
          <FieldSet>
            <FieldLegend>Booking</FieldLegend>
            <div className="grid gap-6 sm:grid-cols-[1fr_7rem] sm:gap-4">
              {renderText("capacity", "Capacity", {
                hint: event
                  ? `${event.reservedTicketCount} Tickets reserved so far. Capacity can’t go below that.`
                  : "The number of Tickets guests can book.",
                type: "number",
                inputMode: "numeric",
                min: event?.reservedTicketCount ?? 0,
                step: 1,
              })}
            </div>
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
          </FieldSet>
        </FormPanel>
        {!performanceSource && (
          <FormPanel>
            <FieldSet>
              <FieldLegend>Shared ticket settings</FieldLegend>
              {renderText("currency", "Currency", { maxLength: 3, autoComplete: "off" })}
              <form.Field name="priceClasses">
                {(field) => {
                  const classes = field.state.value;
                  const error = fieldError("priceClasses", field.state.meta.errors);
                  return (
                    <FieldSet>
                      <FieldLegend>Price classes</FieldLegend>
                      <FieldDescription>
                        Leave a door price blank to use the online price. Existing Bookings and Seat
                        holds keep their quoted prices.
                      </FieldDescription>
                      {classes.map((priceClass, index) => (
                        <div className="grid gap-3 rounded-lg border p-3" key={priceClass.id}>
                          <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
                            {(
                              [
                                ["name", "Class name"],
                                ["online", "Online price"],
                                ["door", "Door price"],
                              ] as const
                            ).map(([key, label]) => (
                              <Field key={key}>
                                <FieldLabel htmlFor={`${id}-${priceClass.id}-${key}`}>
                                  {label}
                                </FieldLabel>
                                <Input
                                  id={`${id}-${priceClass.id}-${key}`}
                                  value={priceClass[key]}
                                  ref={
                                    index === 0 && key === "name"
                                      ? (element) => {
                                          inputs.current.priceClasses = element;
                                        }
                                      : undefined
                                  }
                                  maxLength={key === "name" ? 80 : undefined}
                                  inputMode={key === "name" ? undefined : "decimal"}
                                  onChange={(change) => {
                                    field.replaceValue(index, {
                                      ...priceClass,
                                      [key]: change.target.value,
                                    });
                                    clearFieldProblem("priceClasses");
                                  }}
                                />
                              </Field>
                            ))}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={index === 0}
                              onClick={() => field.moveValue(index, index - 1)}
                            >
                              Move up
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={index === classes.length - 1}
                              onClick={() => field.moveValue(index, index + 1)}
                            >
                              Move down
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={classes.length === 1}
                              onClick={() => field.removeValue(index)}
                            >
                              {event?.priceClasses.some(({ id }) => id === priceClass.id)
                                ? "Retire"
                                : "Remove"}
                            </Button>
                          </div>
                        </div>
                      ))}
                      {error && <FieldError>{error}</FieldError>}
                      <Button
                        className="self-start"
                        type="button"
                        variant="outline"
                        onClick={() =>
                          field.pushValue({
                            id: crypto.randomUUID(),
                            name: "",
                            online: "",
                            door: "",
                          })
                        }
                      >
                        Add price class
                      </Button>
                    </FieldSet>
                  );
                }}
              </form.Field>
              <form.Field name="allowReservations">
                {(field) => (
                  <label className="flex items-start gap-2 text-sm font-medium">
                    <input
                      className="mt-0.5 size-4"
                      type="checkbox"
                      checked={field.state.value}
                      onChange={(change) => {
                        field.handleChange(change.target.checked);
                        clearFieldProblem("allowReservations");
                      }}
                    />
                    Allow guests to reserve and pay at the door
                  </label>
                )}
              </form.Field>
            </FieldSet>
          </FormPanel>
        )}

        {!performanceSource && (
          <FormPanel>
            <FieldSet>
              <FieldLegend>Event link</FieldLegend>
              {renderText("slug", "Link name", {
                prefix: "/events/",
                hint: "Fixed at the first publication.",
                autoComplete: "off",
              })}
            </FieldSet>
          </FormPanel>
        )}
      </FieldGroup>

      <Reveal show={problem !== null}>
        {problem && (
          <Alert variant="destructive">
            <AlertDescription>{saveProblemMessages[problem]}</AlertDescription>
          </Alert>
        )}
      </Reveal>
      <p className="sr-only" role="status">
        {save.isPending ? "Saving…" : savedNotice ? "Changes saved." : ""}
      </p>
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t bg-background/85 px-4 py-3 backdrop-blur-md sm:mx-0 sm:rounded-2xl sm:border sm:bg-card/90 sm:shadow-sm">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          )}
          {event ? "Save changes" : "Create draft"}
        </Button>
        <AnimatePresence>
          {savedNotice && (
            <motion.span
              className="flex items-center gap-1.5 text-sm font-medium text-success"
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
            >
              <CheckIcon aria-hidden="true" className="size-4" />
              Changes saved.
            </motion.span>
          )}
        </AnimatePresence>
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

function FormPanel({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border bg-card p-4 sm:p-6">{children}</div>;
}
