import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { Reveal } from "~/shared/motion";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import { Spinner } from "~/shared/ui/spinner";
import {
  type DraftProblem,
  draftProblemMessages,
  type EventDetailsField,
  type EventDetailsValues,
  eventDetailsFrom,
  eventInput,
  eventPatch,
  lockedEventFields,
  newEventDetails,
  slugFromTitle,
  validateEventDetails,
} from "./event-draft";
import { DirtyReporter, FormPanel, SaveBar, TextField } from "./form-fields";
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

const lockReasons: Partial<Record<EventDetailsField, string>> = {
  slug: "Fixed since the first performance was published, so shared links keep working.",
  currency: "Fixed since the first performance was published.",
};

/**
 * The title, description, link and ticket prices every Performance of the Event shares. With no
 * `event` it creates a new draft Event.
 */
export function EventDetailsForm({
  event,
  onSaved,
  onStale,
  onDirtyChange,
}: {
  event: OrganizerEvent | null;
  onSaved: (event: OrganizerEvent) => void;
  /** Reloads the Event after the server reports it changed meanwhile. */
  onStale?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const id = useId();
  const [initial] = useState(newEventDetails);
  const savedValues = event ? eventDetailsFrom(event) : initial;
  const locked = lockedEventFields(event);
  const inputs = useRef<Partial<Record<EventDetailsField, HTMLElement | null>>>({});
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [fieldProblems, setFieldProblems] = useState<Partial<Record<EventDetailsField, string>>>(
    {},
  );
  const [savedNotice, setSavedNotice] = useState(false);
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
        const problems = validateEventDetails(value, {
          published: event?.hasBeenPublished ?? false,
        });
        for (const field of locked) delete problems[field];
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
      setSavedNotice(false);
      let outcome: EventOutcome;
      try {
        outcome = await save.mutateAsync(value);
      } catch {
        setProblem("failed");
        return;
      }
      if ("event" in outcome) {
        form.reset(eventDetailsFrom(outcome.event));
        setSavedNotice(Boolean(event));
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

  // A reload after publication or another Organizer's save refreshes untouched fields.
  // Fields the reload locked go back to their saved values, so a rejected change can't stick.
  const savedKey = JSON.stringify(savedValues);
  const lockedKey = [...locked].join();
  useEffect(() => {
    const saved = JSON.parse(savedKey) as EventDetailsValues;
    if (!form.state.isDirty) {
      form.reset(saved);
      return;
    }
    for (const field of lockedKey.split(",").filter(Boolean) as EventDetailsField[]) {
      form.setFieldValue(field, saved[field]);
    }
  }, [form, savedKey, lockedKey]);

  function fieldError(name: EventDetailsField, errors: unknown[]) {
    const clientProblem = errors[0] as DraftProblem | undefined;
    return clientProblem ? draftProblemMessages[clientProblem] : fieldProblems[name];
  }

  function touched(name: EventDetailsField) {
    setSavedNotice(false);
    setFieldProblems((current) => (current[name] ? { ...current, [name]: undefined } : current));
  }

  function text(
    name: "title" | "description" | "slug" | "currency",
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
            lockReason={locked.has(name) ? lockReasons[name] : undefined}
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

      <div
        className={
          event ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(19rem,0.85fr)]" : ""
        }
      >
        <div className="grid gap-4">
          <FormPanel
            title="What guests read"
            description="Shown on the Event page in both Swedish and English, exactly as you write it."
          >
            {text("title", "Title", { autoComplete: "off" })}
            {text("description", "Description", { kind: "multiline" })}
            {text("slug", "Link", {
              prefix: "/events/",
              hint: event
                ? "Every performance shares this link. It’s fixed once the first one is published."
                : "Every performance shares this link. You can change it until the first one is published.",
              autoComplete: "off",
            })}
          </FormPanel>

          <FormPanel
            title="Tickets"
            description="Prices apply to every performance. Bookings already made keep the price they were quoted."
          >
            <div className="max-w-40">
              {text("currency", "Currency", { maxLength: 3, autoComplete: "off" })}
            </div>
            <form.Field name="priceClasses">
              {(field) => {
                const classes = field.state.value;
                const error = fieldError("priceClasses", field.state.meta.errors);
                return (
                  <div className="grid gap-3">
                    <div className="grid gap-1">
                      <p className="text-sm font-medium">Price classes</p>
                      <p className="text-sm text-muted-foreground">
                        Leave the door price blank to charge the online price at the door too.
                      </p>
                    </div>
                    <ol className="grid gap-2">
                      {classes.map((priceClass, index) => (
                        <li
                          className="grid items-end gap-3 rounded-xl border bg-background/50 p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
                          key={priceClass.id}
                        >
                          {(
                            [
                              ["name", "Class name"],
                              ["online", `Online price (${form.state.values.currency})`],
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
                        field.pushValue({ id: crypto.randomUUID(), name: "", online: "", door: "" })
                      }
                    >
                      <PlusIcon aria-hidden="true" />
                      Add price class
                    </Button>
                  </div>
                );
              }}
            </form.Field>
            <form.Field name="allowReservations">
              {(field) => (
                <Field orientation="horizontal" className="items-start">
                  <input
                    id={`${id}-reservations`}
                    className="mt-0.5 size-4 accent-primary"
                    type="checkbox"
                    checked={field.state.value}
                    onChange={(change) => {
                      field.handleChange(change.target.checked);
                      touched("allowReservations");
                    }}
                  />
                  <div className="grid gap-1">
                    <FieldLabel htmlFor={`${id}-reservations`}>
                      Let guests pay at the door
                    </FieldLabel>
                    <FieldDescription>
                      Guests can reserve now and pay the door price when they arrive.
                    </FieldDescription>
                  </div>
                </Field>
              )}
            </form.Field>
          </FormPanel>
        </div>
        {event && (
          <form.Subscribe selector={(state) => state.values}>
            {(values) => <GuestPagePreview values={values} />}
          </form.Subscribe>
        )}
      </div>

      <Reveal show={problem !== null}>
        {problem && (
          <Alert variant="destructive">
            <AlertDescription>{problemMessages[problem]}</AlertDescription>
          </Alert>
        )}
      </Reveal>
      <SaveBar saved={savedNotice}>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          )}
          {event ? "Save changes" : "Create Event"}
        </Button>
      </SaveBar>
    </form>
  );
}

/** A live illustration of the shared guest-facing copy and ticket options. */
function GuestPagePreview({ values }: { values: EventDetailsValues }) {
  return (
    <aside
      aria-label="Guest page preview"
      className="overflow-hidden rounded-2xl border bg-card lg:sticky lg:top-6"
    >
      <div className="flex justify-between border-b px-5 py-3 text-xs font-medium text-muted-foreground">
        <span>Guest page preview</span>
        <span>Live preview</span>
      </div>
      <div className="grid min-h-72 content-end gap-4 bg-primary px-6 py-8 text-primary-foreground">
        <p className="text-sm opacity-75">Chalmers Sångkör</p>
        <h2 className="display-title text-4xl leading-tight break-words">
          {values.title || "Your Event title"}
        </h2>
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed opacity-90">
          {values.description || "Your description appears here."}
        </p>
      </div>
      <div className="grid gap-3 p-5">
        <span className="text-sm font-semibold">Tickets</span>
        {values.priceClasses.map((price) => (
          <div key={price.id} className="flex justify-between gap-3 border-b pb-2 text-sm">
            <span className="min-w-0 break-words">{price.name || "New price class"}</span>
            <span className="shrink-0">
              {price.online || "0"} {values.currency}
            </span>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">
          {values.allowReservations ? "Pay online or at the door" : "Pay online"}
        </p>
      </div>
    </aside>
  );
}
