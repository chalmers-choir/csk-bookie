import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useTranslations } from "~/shared/i18n/translations";
import { useMutation } from "@tanstack/react-query";
import { InfoIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { OrganizerPerformance } from "~/api/generated/types.gen";
import { VenuePicker } from "~/features/venues/VenuePicker";
import { Reveal } from "~/shared/motion";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Checkbox } from "~/shared/ui/checkbox";
import { Field, FieldLabel } from "~/shared/ui/field";
import { Spinner } from "~/shared/ui/spinner";
import {
  type DraftProblem,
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

const lockReasons: Partial<Record<PerformanceField, "booked" | "started">> = {
  venue: "booked",
  address: "booked",
  startsAt: "booked",
  capacity: "started",
  bookingOpensAt: "started",
  bookingClosesAt: "started",
};

/**
 * When, where and how many: one Performance's own settings. With no `performance` it adds a
 * new draft Performance to the Event, starting from `defaults`.
 */
export function PerformanceForm({
  eventId,
  freeEntry,
  performance,
  defaults = newPerformance,
  onSaved,
  onCancel,
  onStale,
}: {
  eventId: string;
  /** A Free-entry Performance has no seats or booking window to edit. */
  freeEntry: boolean;
  performance: OrganizerPerformance | null;
  defaults?: PerformanceValues;
  onSaved: (performance: OrganizerPerformance) => void;
  onCancel?: () => void;
  onStale?: () => void;
}) {
  const t = useTranslations();
  const id = useId();
  const savedValues = performance ? performanceValuesFrom(performance) : defaults;
  const locked = lockedPerformanceFields(performance);
  const inputs = useRef<Partial<Record<PerformanceField, HTMLElement | null>>>({});
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [fieldProblems, setFieldProblems] = useState<Partial<Record<PerformanceField, string>>>({});
  const [savedNotice, setSavedNotice] = useState(false);

  const save = useMutation({
    mutationFn: (values: PerformanceValues) => {
      const scheduleValues = { ...values, timeZone: savedValues.timeZone };
      return performance
        ? savePerformance(performance.id, performancePatch(performance, scheduleValues, freeEntry))
        : addPerformance(eventId, performanceInput(scheduleValues, freeEntry));
    },
    retry: false,
  });

  const form = useForm({
    defaultValues: savedValues,
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const problems = validatePerformance(value, {
          reservedTicketCount: performance?.reservedTicketCount ?? 0,
          freeEntry,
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
        setFieldProblems((current) => ({
          ...current,
          [field]: t(`EventProblems.${outcome.problem}`),
        }));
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
    return clientProblem ? t(`DraftProblems.${clientProblem}`) : fieldProblems[name];
  }

  function lockReason(name: PerformanceField) {
    const reason = locked.has(name) && lockReasons[name];
    return reason ? t(`PerformanceForm.locked.${reason}`) : undefined;
  }

  function touched(name: PerformanceField) {
    setSavedNotice(false);
    setFieldProblems((current) => (current[name] ? { ...current, [name]: undefined } : current));
  }

  function text(
    name: "venue" | "address" | "directions" | "capacity",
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
            lockReason={lockReason(name)}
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
    { emptyHint, clearLabel }: { emptyHint?: React.ReactNode; clearLabel?: string } = {},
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
            hint={lockReason(name) ?? (!field.state.value && emptyHint)}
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
      <div className="grid max-w-md gap-4">
        <form.Field name="differentLocation">
          {(field) => (
            <Field orientation="horizontal" data-disabled={locked.has("differentLocation")}>
              <Checkbox
                id={`${id}-different-location`}
                aria-labelledby={`${id}-different-location-label`}
                checked={field.state.value}
                disabled={locked.has("differentLocation")}
                onCheckedChange={(checked) => {
                  field.handleChange(checked);
                  touched("differentLocation");
                }}
              />
              <FieldLabel
                id={`${id}-different-location-label`}
                htmlFor={`${id}-different-location`}
                className="cursor-pointer"
              >
                {t("PerformanceForm.differentLocation")}
              </FieldLabel>
            </Field>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values.differentLocation}>
          {(differentLocation) => (
            <Reveal show={differentLocation}>
              {differentLocation && (
                <div className="grid gap-4">
                  <form.Subscribe
                    selector={({ values }) => [values.venue, values.address] as const}
                  >
                    {([venue, address]) => (
                      <VenuePicker
                        id={`${id}-saved-venue`}
                        venue={venue}
                        address={address}
                        disabled={locked.has("venue")}
                        onPick={(picked) => {
                          form.setFieldValue("venue", picked.name);
                          form.setFieldValue("address", picked.address);
                          form.setFieldValue("directions", picked.directions ?? "");
                        }}
                      />
                    )}
                  </form.Subscribe>
                  {text("venue", t("Location.venue"), { autoComplete: "off" })}
                  {text("address", t("Location.address"), { autoComplete: "off" })}
                  {text("directions", t("Location.directionsOptional"), {
                    kind: "multiline",
                    maxLength: 2000,
                  })}
                </div>
              )}
            </Reveal>
          )}
        </form.Subscribe>
      </div>
      {dateTime("startsAt", t("PerformanceForm.starts"))}
      {!freeEntry && (
        <>
          <div className="max-w-48">
            {text("capacity", t("PerformanceForm.seats"), {
              hint: performance
                ? t("PerformanceForm.reserved", { count: performance.reservedTicketCount })
                : undefined,
              type: "number",
              inputMode: "numeric",
              min: performance?.reservedTicketCount ?? 0,
              step: 1,
            })}
          </div>
          <div className="grid gap-6 border-t pt-5">
            {dateTime("bookingOpensAt", t("PerformanceForm.opens"), {
              emptyHint: (
                <span className="inline-flex items-start gap-1.5">
                  <TriangleAlertIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-brass-foreground"
                  />
                  {t("PerformanceForm.opensHint")}
                </span>
              ),
              clearLabel: t("PerformanceForm.openOnPublish"),
            })}
            {dateTime("bookingClosesAt", t("PerformanceForm.closes"), {
              emptyHint: (
                <span className="inline-flex items-start gap-1.5">
                  <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {t("PerformanceForm.closesHint")}
                </span>
              ),
              clearLabel: t("PerformanceForm.closeAtStart"),
            })}
          </div>
        </>
      )}

      <Reveal show={problem !== null}>
        {problem && (
          <Alert variant="destructive">
            <AlertDescription>{t(`EventProblems.${problem}`)}</AlertDescription>
          </Alert>
        )}
      </Reveal>
      <SaveBar saved={savedNotice} sticky={false}>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          )}
          {performance ? t("PerformanceForm.save") : t("Performances.add")}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={save.isPending}>
            {performance ? t("Common.close") : t("Common.cancel")}
          </Button>
        )}
      </SaveBar>
    </form>
  );
}
