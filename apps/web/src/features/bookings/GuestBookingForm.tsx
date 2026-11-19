import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import type { PublicBookingConfirmation } from "~/api/generated/types.gen";
import { formatMoney, type GuestLocale, type GuestMessages } from "~/shared/guest-locale";
import { Alert, AlertDescription, AlertTitle } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import {
  newBookingAttempt,
  sendBookingAttempt,
  type BookingAttempt,
  type BookingOutcome,
  type BookingQuote,
} from "./booking-attempt";

type FieldName = "name" | "email" | "quantity";
type ErrorKey = "nameRequired" | "emailInvalid" | "quantityRange";

/** Outcomes that keep the guest on the form with an explanation. */
type FormNotice =
  | Extract<BookingOutcome, { kind: "uncertain" | "price_changed" | "invalid" }>
  | { kind: "insufficient_capacity"; quantity: number };

interface GuestBookingFormProps {
  slug: string;
  quote: BookingQuote;
  locale: GuestLocale;
  t: GuestMessages;
  onConfirmed: (confirmation: PublicBookingConfirmation) => void;
  onUnavailable: () => void;
  /** Reports whether an uncertain attempt is held, so the form stays mounted until it resolves. */
  onRetryPendingChange: (pending: boolean) => void;
}

function parseQuantity(value: string) {
  const quantity = Number(value);
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= 10 ? quantity : null;
}

const validate: Record<FieldName, (value: string) => ErrorKey | undefined> = {
  name: (value) => (value.trim() ? undefined : "nameRequired"),
  email: (value) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? undefined : "emailInvalid"),
  quantity: (value) => (parseQuantity(value) === null ? "quantityRange" : undefined),
};

export function GuestBookingForm({
  slug,
  quote: eventQuote,
  locale,
  t,
  onConfirmed,
  onUnavailable,
  onRetryPendingChange,
}: GuestBookingFormProps) {
  const id = useId();
  const inputs = useRef<Partial<Record<FieldName, HTMLInputElement | null>>>({});
  const submitButton = useRef<HTMLButtonElement>(null);
  // A quote the guest explicitly accepted after a PRICE_CHANGED reply.
  const [reviewedQuote, setReviewedQuote] = useState<BookingQuote | null>(null);
  const [notice, setNotice] = useState<FormNotice | null>(null);
  // Held only while the outcome is unknown, so a retry resends the identical request.
  const [uncertainAttempt, setUncertainAttempt] = useState<BookingAttempt | null>(null);
  // While a retry is held, show exactly the quote that will be resent.
  const quote = uncertainAttempt?.body.quote ?? reviewedQuote ?? eventQuote;

  const booking = useMutation({ mutationFn: sendBookingAttempt, retry: false });

  const form = useForm({
    defaultValues: { name: "", email: "", quantity: "1" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    onSubmitInvalid: ({ formApi }) => {
      const firstInvalid = (["name", "email", "quantity"] as const).find(
        (name) => formApi.getFieldMeta(name)?.errors.length,
      );
      if (firstInvalid) inputs.current[firstInvalid]?.focus();
    },
    onSubmit: async ({ value }) => {
      const attempt =
        uncertainAttempt ??
        newBookingAttempt(slug, {
          name: value.name.trim(),
          email: value.email.trim(),
          quantity: parseQuantity(value.quantity) ?? 1,
          quote,
          deliveryLocale: locale,
        });
      const outcome = await booking.mutateAsync(attempt);

      setUncertainAttempt(outcome.kind === "uncertain" ? attempt : null);
      onRetryPendingChange(outcome.kind === "uncertain");
      switch (outcome.kind) {
        case "confirmed":
          setNotice(null);
          onConfirmed(outcome.confirmation);
          return;
        case "unavailable":
          setNotice(null);
          onUnavailable();
          return;
        case "insufficient_capacity":
          setNotice({ kind: outcome.kind, quantity: attempt.body.quantity });
          return;
        default:
          setNotice(outcome);
      }
    },
  });

  const locked = uncertainAttempt !== null || booking.isPending;

  function acceptReviewedPrice(next: BookingQuote) {
    setReviewedQuote(next);
    setNotice(null);
    submitButton.current?.focus();
  }

  function renderInput(
    name: FieldName,
    props: { label: string; hint?: string } & React.ComponentProps<"input">,
  ) {
    const { label, hint, ...inputProps } = props;
    return (
      <form.Field name={name} validators={{ onDynamic: ({ value }) => validate[name](value) }}>
        {(field) => {
          const error = field.state.meta.errors[0] as ErrorKey | undefined;
          const inputId = `${id}-${name}`;
          const describedBy = [hint && `${inputId}-hint`, error && `${inputId}-error`]
            .filter(Boolean)
            .join(" ");
          return (
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
              <Input
                {...inputProps}
                ref={(element) => {
                  inputs.current[name] = element;
                }}
                id={inputId}
                name={name}
                value={field.state.value}
                onChange={(event) => {
                  field.handleChange(event.target.value);
                  if (name === "quantity") {
                    setNotice((current) =>
                      current?.kind === "insufficient_capacity" ? null : current,
                    );
                  }
                }}
                onBlur={field.handleBlur}
                readOnly={locked}
                aria-invalid={Boolean(error)}
                aria-describedby={describedBy || undefined}
              />
              {hint && <FieldDescription id={`${inputId}-hint`}>{hint}</FieldDescription>}
              {error && <FieldError id={`${inputId}-error`}>{t[error]}</FieldError>}
            </Field>
          );
        }}
      </form.Field>
    );
  }

  return (
    <form
      className="booking-form"
      noValidate
      aria-busy={booking.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup>
        {renderInput("name", { label: t.name, autoComplete: "name", type: "text" })}
        {renderInput("email", {
          label: t.email,
          hint: t.emailHint,
          autoComplete: "email",
          type: "email",
          inputMode: "email",
        })}
        {renderInput("quantity", {
          label: t.quantity,
          hint: t.quantityHint,
          type: "number",
          inputMode: "numeric",
          min: 1,
          max: 10,
          step: 1,
        })}
      </FieldGroup>

      <form.Subscribe selector={(state) => parseQuantity(state.values.quantity)}>
        {(quantity) => (
          <p className="booking-total" role="status">
            {quantity === null
              ? ""
              : quote.unitPriceMinor === 0
                ? t.freeTotal
                : t.dueAtDoor(
                    formatMoney(locale, quote.unitPriceMinor * quantity, quote.currency),
                    quantity,
                  )}
          </p>
        )}
      </form.Subscribe>

      <p className="sr-only" role="status">
        {booking.isPending ? t.submitting : ""}
      </p>

      {notice && (
        <BookingNotice notice={notice} locale={locale} t={t} onAccept={acceptReviewedPrice} />
      )}

      <Button ref={submitButton} type="submit" size="lg" disabled={booking.isPending}>
        {booking.isPending ? t.submitting : uncertainAttempt ? t.retry : t.submit}
      </Button>
    </form>
  );
}

function BookingNotice({
  notice,
  locale,
  t,
  onAccept,
}: {
  notice: FormNotice;
  locale: GuestLocale;
  t: GuestMessages;
  onAccept: (quote: BookingQuote) => void;
}) {
  switch (notice.kind) {
    case "uncertain":
      return (
        <Alert variant="destructive">
          <AlertTitle>{t.uncertainTitle}</AlertTitle>
          <AlertDescription>{t.uncertainBody}</AlertDescription>
        </Alert>
      );
    case "price_changed":
      return (
        <Alert>
          <AlertDescription>
            {t.priceChanged(
              formatMoney(locale, notice.quote.unitPriceMinor, notice.quote.currency),
              formatMoney(locale, notice.totalDueMinor, notice.quote.currency),
            )}
          </AlertDescription>
          <Button
            className="mt-3 justify-self-start"
            type="button"
            variant="outline"
            onClick={() => onAccept(notice.quote)}
          >
            {t.acceptPrice}
          </Button>
        </Alert>
      );
    case "insufficient_capacity":
      return (
        <Alert>
          <AlertDescription>{t.insufficientCapacity(notice.quantity)}</AlertDescription>
        </Alert>
      );
    case "invalid":
      return (
        <Alert variant="destructive">
          <AlertDescription>{t.invalidRequest}</AlertDescription>
        </Alert>
      );
  }
}
