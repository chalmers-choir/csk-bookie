import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { VenuePicker } from "~/features/venues/VenuePicker";
import { Reveal } from "~/shared/motion";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Checkbox } from "~/shared/ui/checkbox";
import { Field, FieldError, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import { Spinner } from "~/shared/ui/spinner";
import { subchoirNames, subchoirOrder } from "~/shared/subchoirs";
import {
  type DraftProblem,
  draftProblemMessages,
  type EventDetailsField,
  type EventDetailsValues,
  eventDetailsFrom,
  eventInput,
  eventPatch,
  newEventCurrency,
  newEventDetails,
  slugFromTitle,
  validateEventDetails,
} from "./event-draft";
import { SaveBar, TextField } from "./form-fields";
import {
  createEvent,
  type EventOutcome,
  type EventProblem,
  problemMessages,
  saveEvent,
} from "./staff-events";

type SaveProblem = EventProblem | "failed";

/** Server answers that belong next to one field rather than above the form. */
const fieldForProblem: Partial<Record<SaveProblem, EventDetailsField>> = {
  EVENT_SLUG_IN_USE: "slug",
};

/**
 * The title, summary, body, payment note, Location, link, performing Subchoirs and ticket prices
 * every Performance of the Event shares. With no
 * `event` it creates a new draft Event.
 */
export function EventDetailsForm({
  event,
  onSaved,
  onCancel,
  onStale,
}: {
  event: OrganizerEvent | null;
  onSaved: (event: OrganizerEvent) => void;
  onCancel?: () => void;
  /** Reloads the Event after the server reports it changed meanwhile. */
  onStale?: () => void;
}) {
  const id = useId();
  const [initial] = useState(newEventDetails);
  const savedValues = event ? eventDetailsFrom(event) : initial;
  const published = event?.hasBeenPublished ?? false;
  const currency = event?.currency ?? newEventCurrency;
  // The server refuses to switch free entry once a Performance has Bookings or Seat holds.
  const entryLocked = event?.performances.some(({ hasBookings }) => hasBookings) ?? false;
  const inputs = useRef<Partial<Record<EventDetailsField, HTMLElement | null>>>({});
  const editingExistingEvent = event !== null;
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [fieldProblems, setFieldProblems] = useState<Partial<Record<EventDetailsField, string>>>(
    {},
  );
  // A new Event suggests its link from the title until the Organizer types one.
  const [slugTouched, setSlugTouched] = useState(Boolean(event));

  const save = useMutation({
    mutationFn: (values: EventDetailsValues) =>
      event ? saveEvent(event.id, eventPatch(event, values)) : createEvent(eventInput(values)),
    retry: false,
  });

  const form = useForm({
    defaultValues: savedValues,
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const problems = validateEventDetails(value, { published, currency });
        if (published) delete problems.slug;
        return Object.keys(problems).length ? { fields: problems } : undefined;
      },
    },
    onSubmitInvalid: ({ formApi }) => {
      const firstInvalid = (Object.keys(savedValues) as EventDetailsField[]).find(
        (name) => formApi.getFieldMeta(name)?.errors.length,
      );
      if (firstInvalid) inputs.current[firstInvalid]?.focus();
    },
    onSubmit: async ({ value }) => {
      setProblem(null);
      let outcome: EventOutcome;
      try {
        outcome = await save.mutateAsync(value);
      } catch {
        setProblem("failed");
        return;
      }
      if ("event" in outcome) {
        onSaved(outcome.event);
        return;
      }
      const field = fieldForProblem[outcome.problem];
      if (field) {
        setFieldProblems((current) => ({ ...current, [field]: problemMessages[outcome.problem] }));
        inputs.current[field]?.focus();
      } else {
        setProblem(outcome.problem);
      }
      if (outcome.problem === "EVENT_SLUG_OR_CURRENCY_LOCKED") onStale?.();
    },
  });

  useEffect(() => {
    if (editingExistingEvent) inputs.current.title?.focus();
  }, [editingExistingEvent]);

  // A reload after publication or another Organizer's save refreshes untouched fields.
  // Once published, restore the saved link if another Organizer changed it.
  const savedKey = JSON.stringify(savedValues);
  useEffect(() => {
    const saved = JSON.parse(savedKey) as EventDetailsValues;
    if (!form.state.isDirty) {
      form.reset(saved);
      return;
    }
    if (published) form.setFieldValue("slug", saved.slug);
  }, [form, savedKey, published]);

  function fieldError(name: EventDetailsField, errors: unknown[]) {
    const clientProblem = errors[0] as DraftProblem | undefined;
    return clientProblem ? draftProblemMessages[clientProblem] : fieldProblems[name];
  }

  function touched(name: EventDetailsField) {
    setFieldProblems((current) => (current[name] ? { ...current, [name]: undefined } : current));
  }

  function text(
    name:
      | "title"
      | "summary"
      | "body"
      | "paymentNote"
      | "venue"
      | "address"
      | "directions"
      | "slug",
    label: string,
    options: Partial<React.ComponentProps<typeof TextField>> = {},
  ) {
    return (
      <form.Field name={name}>
        {(field) => (
          <TextField
            {...options}
            id={`${id}-${name}`}
            name={name}
            label={label}
            value={field.state.value}
            onBlur={field.handleBlur}
            onChange={(value) => {
              field.handleChange(value);
              touched(name);
              if (name === "slug") setSlugTouched(true);
              if (name === "title" && !slugTouched) {
                form.setFieldValue("slug", slugFromTitle(value));
              }
            }}
            error={fieldError(name, field.state.meta.errors)}
            fieldRef={(element) => {
              inputs.current[name] = element;
            }}
          />
        )}
      </form.Field>
    );
  }

  return (
    <form
      className="grid max-w-3xl gap-8"
      noValidate
      aria-busy={save.isPending}
      onSubmit={(submitEvent) => {
        submitEvent.preventDefault();
        void form.handleSubmit();
      }}
    >
      <section aria-labelledby={`${id}-copy`} className="grid gap-5">
        <h2 id={`${id}-copy`} className="text-xl font-semibold">
          Concert Info
        </h2>
        {text("title", "Title", { autoComplete: "off" })}
        {text("summary", "Summary", {
          kind: "multiline",
          hint: "One or two sentences for event cards and the top of the guest page.",
        })}
        {text("body", "Body", {
          kind: "multiline",
          hint: "The full presentation. Leave a blank line between paragraphs.",
        })}
        {text("paymentNote", "Payment note", {
          hint: "Optional. For example, how guests can pay at the door.",
          autoComplete: "off",
        })}
        {!published &&
          text("slug", "Link", {
            prefix: "/events/",
            hint: "Every performance shares this link. You can change it until the first one is published.",
            autoComplete: "off",
          })}
        <form.Field name="subchoirs">
          {(field) => (
            <fieldset className="grid gap-3">
              <legend className="mb-3 text-sm font-medium">Performing subchoirs</legend>
              {subchoirOrder.map((code) => (
                <Field key={code} orientation="horizontal">
                  <Checkbox
                    id={`${id}-subchoir-${code}`}
                    aria-labelledby={`${id}-subchoir-${code}-label`}
                    checked={field.state.value.includes(code)}
                    onCheckedChange={(checked) => {
                      field.handleChange(
                        subchoirOrder.filter((choir) =>
                          choir === code ? checked : field.state.value.includes(choir),
                        ),
                      );
                      touched("subchoirs");
                    }}
                  />
                  <FieldLabel
                    id={`${id}-subchoir-${code}-label`}
                    htmlFor={`${id}-subchoir-${code}`}
                    className="cursor-pointer"
                  >
                    {subchoirNames[code]}
                  </FieldLabel>
                </Field>
              ))}
            </fieldset>
          )}
        </form.Field>
      </section>

      <section aria-labelledby={`${id}-location`} className="grid gap-5 border-t pt-6">
        <h2 id={`${id}-location`} className="text-xl font-semibold">
          Location
        </h2>
        <div className="grid max-w-md gap-5">
          <form.Subscribe selector={({ values }) => [values.venue, values.address] as const}>
            {([venue, address]) => (
              <VenuePicker
                id={`${id}-saved-venue`}
                venue={venue}
                address={address}
                onPick={(picked) => {
                  form.setFieldValue("venue", picked.name);
                  form.setFieldValue("address", picked.address);
                  form.setFieldValue("directions", picked.directions ?? "");
                }}
              />
            )}
          </form.Subscribe>
          {text("venue", "Venue", {
            autoComplete: "off",
            hint: "Every performance takes place here unless you give it a different location.",
          })}
          {text("address", "Address", { autoComplete: "off" })}
          {text("directions", "Directions (optional)", {
            kind: "multiline",
            maxLength: 2000,
            hint: "How guests find the way. Shown as you write it, whichever language the guest reads.",
          })}
        </div>
      </section>

      <section aria-labelledby={`${id}-tickets`} className="grid gap-5 border-t pt-6">
        <h2 id={`${id}-tickets`} className="text-xl font-semibold">
          Tickets
        </h2>
        <form.Field name="freeEntry">
          {(field) => (
            <Field orientation="horizontal">
              <Checkbox
                id={`${id}-free-entry`}
                aria-labelledby={`${id}-free-entry-label`}
                aria-describedby={`${id}-free-entry-hint`}
                checked={field.state.value}
                disabled={entryLocked}
                onCheckedChange={(checked) => {
                  field.handleChange(checked);
                  touched("freeEntry");
                }}
              />
              <div className="grid gap-1">
                <FieldLabel
                  id={`${id}-free-entry-label`}
                  htmlFor={`${id}-free-entry`}
                  className="cursor-pointer"
                >
                  Free entry
                </FieldLabel>
                <p id={`${id}-free-entry-hint`} className="text-sm text-muted-foreground">
                  {entryLocked
                    ? "Fixed now that guests have booked."
                    : "Guests come without booking. There are no prices, seats, discount codes or door list."}
                </p>
              </div>
            </Field>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values.freeEntry}>
          {(freeEntry) =>
            !freeEntry && (
              <>
                <form.Field name="priceClasses">
                  {(field) => {
                    const classes = field.state.value;
                    const error = fieldError("priceClasses", field.state.meta.errors);
                    return (
                      <div className="grid gap-3">
                        <p className="text-sm font-medium">Price classes</p>
                        <ol className="grid gap-4">
                          {classes.map((priceClass, index) => (
                            <li
                              className="grid items-end gap-3 border-t pt-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
                              key={priceClass.id}
                            >
                              {(
                                [
                                  ["name", "Class name"],
                                  ["online", `Online price (${currency})`],
                                  ["door", `Door price (${currency})`],
                                ] as const
                              ).map(([key, label]) => (
                                <Field key={key}>
                                  <FieldLabel htmlFor={`${id}-${priceClass.id}-${key}`}>
                                    {label}
                                  </FieldLabel>
                                  <Input
                                    id={`${id}-${priceClass.id}-${key}`}
                                    value={priceClass[key]}
                                    placeholder={key === "door" ? "Same as online" : undefined}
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
                                      touched("priceClasses");
                                    }}
                                  />
                                </Field>
                              ))}
                              <div className="flex gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Move ${priceClass.name || "class"} up`}
                                  disabled={index === 0}
                                  onClick={() => field.moveValue(index, index - 1)}
                                >
                                  <ArrowUpIcon aria-hidden="true" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Move ${priceClass.name || "class"} down`}
                                  disabled={index === classes.length - 1}
                                  onClick={() => field.moveValue(index, index + 1)}
                                >
                                  <ArrowDownIcon aria-hidden="true" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Remove ${priceClass.name || "class"}`}
                                  disabled={classes.length === 1}
                                  onClick={() => field.removeValue(index)}
                                >
                                  <Trash2Icon aria-hidden="true" />
                                </Button>
                              </div>
                            </li>
                          ))}
                        </ol>
                        {error && <FieldError>{error}</FieldError>}
                        <Button
                          className="justify-self-start"
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            field.pushValue({
                              id: crypto.randomUUID(),
                              name: "",
                              online: "",
                              door: "",
                            })
                          }
                        >
                          <PlusIcon aria-hidden="true" />
                          Add price class
                        </Button>
                      </div>
                    );
                  }}
                </form.Field>
                {currency === "SEK" && (
                  <form.Field name="allowOnline">
                    {(field) => (
                      <Field orientation="horizontal">
                        <Checkbox
                          id={`${id}-online`}
                          aria-labelledby={`${id}-online-label`}
                          checked={field.state.value}
                          onCheckedChange={(checked) => {
                            field.handleChange(checked);
                            touched("allowOnline");
                          }}
                        />
                        <FieldLabel
                          id={`${id}-online-label`}
                          htmlFor={`${id}-online`}
                          className="cursor-pointer"
                        >
                          Accept online payments with Mollie (requires live setup)
                        </FieldLabel>
                      </Field>
                    )}
                  </form.Field>
                )}
                <form.Field name="allowReservations">
                  {(field) => (
                    <Field orientation="horizontal">
                      <Checkbox
                        id={`${id}-reservations`}
                        aria-labelledby={`${id}-reservations-label`}
                        checked={field.state.value}
                        onCheckedChange={(checked) => {
                          field.handleChange(checked);
                          touched("allowReservations");
                        }}
                      />
                      <FieldLabel
                        id={`${id}-reservations-label`}
                        htmlFor={`${id}-reservations`}
                        className="cursor-pointer"
                      >
                        Let guests pay at the door
                      </FieldLabel>
                    </Field>
                  )}
                </form.Field>
              </>
            )
          }
        </form.Subscribe>
      </section>

      <Reveal show={problem !== null}>
        {problem && (
          <Alert variant="destructive">
            <AlertDescription>{problemMessages[problem]}</AlertDescription>
          </Alert>
        )}
      </Reveal>
      <SaveBar>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          )}
          {event ? "Save changes" : "Create Event"}
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" disabled={save.isPending} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </SaveBar>
    </form>
  );
}
