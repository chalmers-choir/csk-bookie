import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useTranslations } from "~/shared/i18n/translations";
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
import { createEvent, type EventOutcome, type EventProblem, saveEvent } from "./staff-events";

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
  const t = useTranslations();
  const id = useId();
  const [initial] = useState(() => newEventDetails(t("EventForm.ordinary")));
  const savedValues = event ? eventDetailsFrom(event, t("EventForm.ordinary")) : initial;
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
        setFieldProblems((current) => ({
          ...current,
          [field]: t(`EventProblems.${outcome.problem}`),
        }));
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
    return clientProblem ? t(`DraftProblems.${clientProblem}`) : fieldProblems[name];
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
          {t("EventForm.info")}
        </h2>
        {text("title", t("EventForm.title"), { autoComplete: "off" })}
        {text("summary", t("EventForm.summary"), {
          kind: "multiline",
          hint: t("EventForm.summaryHint"),
        })}
        {text("body", t("EventForm.body"), {
          kind: "multiline",
          hint: t("EventForm.bodyHint"),
        })}
        {text("paymentNote", t("EventForm.paymentNote"), {
          hint: t("EventForm.paymentNoteHint"),
          autoComplete: "off",
        })}
        {!published &&
          text("slug", t("EventForm.link"), {
            prefix: "/events/",
            hint: t("EventForm.linkHint"),
            autoComplete: "off",
          })}
        <form.Field name="subchoirs">
          {(field) => (
            <fieldset className="grid gap-3">
              <legend className="mb-3 text-sm font-medium">{t("EventForm.subchoirs")}</legend>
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
          {t("EventForm.location")}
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
          {text("venue", t("Location.venue"), {
            autoComplete: "off",
            hint: t("EventForm.venueHint"),
          })}
          {text("address", t("Location.address"), { autoComplete: "off" })}
          {text("directions", t("Location.directionsOptional"), {
            kind: "multiline",
            maxLength: 2000,
            hint: t("Location.directionsHint"),
          })}
        </div>
      </section>

      <section aria-labelledby={`${id}-tickets`} className="grid gap-5 border-t pt-6">
        <h2 id={`${id}-tickets`} className="text-xl font-semibold">
          {t("Common.tickets")}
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
                  {t("EventForm.freeEntry")}
                </FieldLabel>
                <p id={`${id}-free-entry-hint`} className="text-sm text-muted-foreground">
                  {entryLocked ? t("EventForm.freeEntryLocked") : t("EventForm.freeEntryHint")}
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
                        <p className="text-sm font-medium">{t("EventForm.priceClasses")}</p>
                        <ol className="grid gap-4">
                          {classes.map((priceClass, index) => (
                            <li
                              className="grid items-end gap-3 border-t pt-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
                              key={priceClass.id}
                            >
                              {(
                                [
                                  ["name", t("EventForm.className")],
                                  ["online", t("EventForm.onlinePriceIn", { currency })],
                                  ["door", t("EventForm.doorPriceIn", { currency })],
                                ] as const
                              ).map(([key, label]) => (
                                <Field key={key}>
                                  <FieldLabel htmlFor={`${id}-${priceClass.id}-${key}`}>
                                    {label}
                                  </FieldLabel>
                                  <Input
                                    id={`${id}-${priceClass.id}-${key}`}
                                    value={priceClass[key]}
                                    placeholder={
                                      key === "door" ? t("EventForm.sameAsOnline") : undefined
                                    }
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
                                  aria-label={t("EventForm.moveUp", {
                                    name: priceClass.name || t("EventForm.unnamedClass"),
                                  })}
                                  disabled={index === 0}
                                  onClick={() => field.moveValue(index, index - 1)}
                                >
                                  <ArrowUpIcon aria-hidden="true" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={t("EventForm.moveDown", {
                                    name: priceClass.name || t("EventForm.unnamedClass"),
                                  })}
                                  disabled={index === classes.length - 1}
                                  onClick={() => field.moveValue(index, index + 1)}
                                >
                                  <ArrowDownIcon aria-hidden="true" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={t("EventForm.remove", {
                                    name: priceClass.name || t("EventForm.unnamedClass"),
                                  })}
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
                          {t("EventForm.addPriceClass")}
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
                          {t("EventForm.allowOnline")}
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
                        {t("EventForm.allowDoor")}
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
            <AlertDescription>{t(`EventProblems.${problem}`)}</AlertDescription>
          </Alert>
        )}
      </Reveal>
      <SaveBar>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          )}
          {event ? t("EventForm.save") : t("EventForm.create")}
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" disabled={save.isPending} onClick={onCancel}>
            {t("Common.cancel")}
          </Button>
        )}
      </SaveBar>
    </form>
  );
}
