import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import type { OrganizerPerformance } from "~/api/generated/types.gen";
import { Reveal } from "~/shared/motion";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Spinner } from "~/shared/ui/spinner";
import {
  type DraftProblem,
  draftProblemMessages,
  lockedPerformanceFields,
  newPerformance,
  type PerformanceField,
  type PerformanceValues,
  performanceInput,
  performancePatch,
  performanceValuesFrom,
  validatePerformance,
} from "./event-draft";
import { EventDateTimeField } from "./EventDateTimeField";
import { SaveBar, TextField } from "./form-fields";
import {
  addPerformance,
  type PerformanceOutcome,
  type PerformanceProblem,
  problemMessages,
  savePerformance,
} from "./staff-events";

type SaveProblem = PerformanceProblem | "failed";

const fieldForProblem: Partial<Record<SaveProblem, PerformanceField>> = {
  PERFORMANCE_CAPACITY_BELOW_RESERVED: "capacity",
};

/** Answers meaning the Performance changed under the Organizer, so the page reloads it. */
const staleProblems: SaveProblem[] = [
  "PERFORMANCE_LOCKED",
  "PERFORMANCE_ALREADY_STARTED",
  "PERFORMANCE_CAPACITY_BELOW_RESERVED",
];

const lockReasons: Partial<Record<PerformanceField, string>> = {
  venue: "Fixed after the first booking.",
  timeZone: "Fixed after the first booking.",
  startsAt: "Fixed after the first booking.",
  capacity: "Fixed once the performance has started.",
  bookingOpensAt: "Fixed once the performance has started.",
  bookingClosesAt: "Fixed once the performance has started.",
};

/**
 * When, where and how many: one Performance's own settings. With no `performance` it adds a
 * new draft Performance to the Event, starting from `defaults`.
 */
export function PerformanceForm({
  eventId,
  performance,
  defaults = newPerformance,
  onSaved,
  onCancel,
  onStale,
}: {
  eventId: string;
  performance: OrganizerPerformance | null;
  defaults?: PerformanceValues;
  onSaved: (performance: OrganizerPerformance) => void;
  onCancel?: () => void;
  onStale?: () => void;
}) {
  const id = useId();
  const savedValues = performance ? performanceValuesFrom(performance) : defaults;
  const locked = lockedPerformanceFields(performance);
  const inputs = useRef<Partial<Record<PerformanceField, HTMLElement | null>>>({});
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [fieldProblems, setFieldProblems] = useState<Partial<Record<PerformanceField, string>>>({});
  const [savedNotice, setSavedNotice] = useState(false);

  const save = useMutation({
    mutationFn: (values: PerformanceValues) =>
      performance
        ? savePerformance(performance.id, performancePatch(performance, values))
        : addPerformance(eventId, performanceInput(values)),
    retry: false,
  });

  const form = useForm({
    defaultValues: savedValues,
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const problems = validatePerformance(value, {
          reservedTicketCount: performance?.reservedTicketCount ?? 0,
        });
        for (const field of locked) delete problems[field];
        return Object.keys(problems).length ? { fields: problems } : undefined;
      },
    },
    onSubmitInvalid: ({ formApi }) => {
      const firstInvalid = (Object.keys(savedValues) as PerformanceField[]).find(
        (name) => formApi.getFieldMeta(name)?.errors.length,
      );
      if (firstInvalid) inputs.current[firstInvalid]?.focus();
    },
    onSubmit: async ({ value }) => {
      setProblem(null);
      setSavedNotice(false);
      let outcome: PerformanceOutcome;
      try {
        outcome = await save.mutateAsync(value);
      } catch {
        setProblem("failed");
        return;
      }
      if ("performance" in outcome) {
        form.reset(performanceValuesFrom(outcome.performance));
        setSavedNotice(Boolean(performance));
        onSaved(outcome.performance);
        return;
      }
      const field = fieldForProblem[outcome.problem];
      if (field) {
        setFieldProblems((current) => ({ ...current, [field]: problemMessages[outcome.problem] }));
        inputs.current[field]?.focus();
      } else {
        setProblem(outcome.problem);
      }
      if (staleProblems.includes(outcome.problem)) onStale?.();
    },
  });

  const savedKey = JSON.stringify(savedValues);
  const lockedKey = [...locked].join();
  useEffect(() => {
    const saved = JSON.parse(savedKey) as PerformanceValues;
    if (!form.state.isDirty) {
      form.reset(saved);
      return;
    }
    for (const field of lockedKey.split(",").filter(Boolean) as PerformanceField[]) {
      form.setFieldValue(field, saved[field]);
    }
  }, [form, savedKey, lockedKey]);

  function fieldError(name: PerformanceField, errors: unknown[]) {
    const clientProblem = errors[0] as DraftProblem | undefined;
    return clientProblem ? draftProblemMessages[clientProblem] : fieldProblems[name];
  }

  function touched(name: PerformanceField) {
    setSavedNotice(false);
    setFieldProblems((current) => (current[name] ? { ...current, [name]: undefined } : current));
  }

  function text(
    name: "venue" | "timeZone" | "capacity",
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

  function dateTime(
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
              touched(name);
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
      className="grid gap-6"
      noValidate
      aria-busy={save.isPending}
      onSubmit={(submitEvent) => {
        submitEvent.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="grid gap-6 sm:grid-cols-2 sm:gap-4">
        {text("venue", "Venue", { autoComplete: "off" })}
        {text("timeZone", "Time zone", { kind: "timeZone" })}
      </div>
      <form.Subscribe selector={(state) => state.values.timeZone}>
        {(timeZone) => dateTime("startsAt", "Starts", `Local time in ${timeZone}.`)}
      </form.Subscribe>
      <div className="max-w-48">
        {text("capacity", "Places", {
          hint: performance
            ? `${performance.reservedTicketCount} reserved so far.`
            : "How many tickets guests can book.",
          type: "number",
          inputMode: "numeric",
          min: performance?.reservedTicketCount ?? 0,
          step: 1,
        })}
      </div>
      <div className="grid gap-6 border-t pt-5">
        <div className="grid gap-1">
          <p className="text-sm font-medium">Booking window</p>
          <p className="text-sm text-muted-foreground">
            Optional. Left empty, tickets sell from publication until the performance starts.
          </p>
        </div>
        {dateTime(
          "bookingOpensAt",
          "Booking opens",
          "Empty means guests can book as soon as you publish.",
          "Open on publish",
        )}
        {dateTime(
          "bookingClosesAt",
          "Booking closes",
          "Empty means booking closes when the performance starts.",
          "Close at start",
        )}
      </div>

      <Reveal show={problem !== null}>
        {problem && (
          <Alert variant="destructive">
            <AlertDescription>{problemMessages[problem]}</AlertDescription>
          </Alert>
        )}
      </Reveal>
      <SaveBar saved={savedNotice} sticky={false}>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          )}
          {performance ? "Save performance" : "Add performance"}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={save.isPending}>
            {performance ? "Close" : "Cancel"}
          </Button>
        )}
      </SaveBar>
    </form>
  );
}
