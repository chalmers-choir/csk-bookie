import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import {
  formatEventDateTime,
  formatMoney,
  type GuestLocale,
  type GuestMessages,
} from "~/shared/guest-locale";
import { Ticket, TicketTear } from "~/shared/ticket";
import { Alert, AlertDescription, AlertTitle } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import { Spinner } from "~/shared/ui/spinner";
import { newBookingAttempt, sendBookingAttempt } from "./booking-attempt";
import {
  type CheckoutDraft,
  type CheckoutSession,
  readCheckout,
  saveCheckout,
} from "./checkout-session";

type ContactField = "name" | "email";
type Notice = "unavailable" | "insufficient_capacity" | "invalid";

interface GuestBookingFormProps {
  slug: string;
  draft: CheckoutDraft;
  locale: GuestLocale;
  t: GuestMessages;
  onSave: (session: CheckoutSession | null) => void;
}

const validation = {
  name: (value: string) => (value.trim() ? undefined : ("nameRequired" as const)),
  email: (value: string) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? undefined : ("emailInvalid" as const),
};

export function GuestBookingForm({ slug, draft, locale, t, onSave }: GuestBookingFormProps) {
  const id = useId();
  const inputs = useRef<Partial<Record<ContactField, HTMLInputElement | null>>>({});
  const submitButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [notice, setNotice] = useState<Notice | null>(null);
  const booking = useMutation({ mutationFn: sendBookingAttempt, retry: false });
  const canPayOnline = draft.mollieTestCheckout && draft.quote.unitPriceMinor > 0;
  const online = draft.attempt?.online ?? (canPayOnline && draft.payOnline);
  const locked = Boolean(draft.attempt) || booking.isPending;

  const form = useForm({
    defaultValues: { name: draft.name, email: draft.email },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    onSubmitInvalid: ({ formApi }) => {
      const firstInvalid = (["name", "email"] as const).find(
        (name) => formApi.getFieldMeta(name)?.errors.length,
      );
      if (firstInvalid) inputs.current[firstInvalid]?.focus();
    },
    onSubmit: async ({ value }) => {
      if (draft.priceChange || booking.isPending) return;
      const before = readCheckout(slug);
      if (
        !before ||
        !("draft" in before) ||
        before.draft.paymentId ||
        before.draft.attempt?.key !== draft.attempt?.key
      ) {
        onSave(before);
        return;
      }
      const attempt =
        draft.attempt ??
        newBookingAttempt(
          slug,
          {
            name: value.name.trim(),
            email: value.email.trim(),
            quantity: draft.quantity,
            quote: draft.quote,
            deliveryLocale: locale,
          },
          online,
        );
      // Save before sending so an interrupted page can recover the exact request.
      saveCheckout(slug, { draft: { ...draft, attempt } });
      const outcome = await booking.mutateAsync(attempt);
      const current = readCheckout(slug);
      if (!current || !("draft" in current) || current.draft.attempt?.key !== attempt.key) {
        if (mounted.current) onSave(current);
        return;
      }
      const next = { ...current.draft, attempt: undefined };
      setNotice(null);

      switch (outcome.kind) {
        case "checkout":
          // If the guest left during submission, replaying the attempt can still reopen Mollie.
          if (!mounted.current) return;
          saveCheckout(slug, { draft: { ...next, paymentId: outcome.id } });
          window.location.assign(outcome.url);
          break;
        case "confirmed":
          onSave({ receipt: outcome.confirmation, title: draft.title });
          break;
        case "uncertain":
          onSave({ draft: { ...draft, attempt } });
          break;
        case "price_changed":
          onSave({ draft: { ...next, priceChange: outcome.quote } });
          break;
        default:
          onSave({ draft: next });
          setNotice(outcome.kind);
      }
    },
  });

  function renderContactField(name: ContactField) {
    const inputId = `${id}-${name}`;
    const hint = name === "email" ? t.emailHint : undefined;
    return (
      <form.Field name={name} validators={{ onDynamic: ({ value }) => validation[name](value) }}>
        {(field) => {
          const error = field.state.meta.errors[0];
          return (
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={inputId}>{t[name]}</FieldLabel>
              <Input
                ref={(element) => {
                  inputs.current[name] = element;
                }}
                id={inputId}
                name={name}
                value={field.state.value}
                type={name === "email" ? "email" : "text"}
                autoComplete={name}
                onBlur={field.handleBlur}
                onChange={(event) => {
                  const value = event.target.value;
                  field.handleChange(value);
                  onSave({ draft: { ...draft, [name]: value } });
                }}
                readOnly={locked}
                aria-invalid={Boolean(error)}
                aria-describedby={
                  [hint && `${inputId}-hint`, error && `${inputId}-error`]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
              />
              {hint && <FieldDescription id={`${inputId}-hint`}>{hint}</FieldDescription>}
              {error && <FieldError id={`${inputId}-error`}>{t[error]}</FieldError>}
            </Field>
          );
        }}
      </form.Field>
    );
  }

  const quote = draft.attempt?.body.quote ?? draft.quote;
  const price = formatMoney(locale, quote.unitPriceMinor, quote.currency);
  const total = formatMoney(locale, quote.unitPriceMinor * draft.quantity, quote.currency);
  const newPrice = draft.priceChange;

  return (
    <form
      className="grid items-start gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-14"
      noValidate
      aria-busy={booking.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <section aria-labelledby={`${id}-summary`} className="md:col-start-2 md:row-start-1">
        <Ticket notch="3.75rem">
          <h2 id={`${id}-summary`} className="flex h-15 items-center px-6 font-medium">
            {t.orderSummary}
          </h2>
          <TicketTear />
          <div className="grid gap-4 px-6 pt-5 pb-6">
            <div>
              <h3 className="display-title text-[1.65rem] leading-tight [overflow-wrap:anywhere]">
                {draft.title}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                <time dateTime={draft.startsAt}>
                  {formatEventDateTime(locale, draft.startsAt, draft.timeZone)}
                </time>
                <br />
                {draft.venue}
              </p>
            </div>
            <dl className="grid gap-2 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <dt>{t.quantity}</dt>
                <dd className="font-medium tabular">{draft.quantity}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt>{t.ticketPrice}</dt>
                <dd className="font-medium tabular">{price}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 border-t pt-3 text-base font-semibold">
                <dt>{t.orderTotal}</dt>
                <dd className="tabular">{total}</dd>
              </div>
            </dl>
          </div>
        </Ticket>
      </section>

      <div className="grid gap-6 md:col-start-1 md:row-start-1">
        <section aria-labelledby={`${id}-contact`} className="grid gap-4">
          <h2 id={`${id}-contact`} className="display-title text-[1.65rem]">
            {t.contactDetails}
          </h2>
          <FieldGroup className="gap-4">
            {renderContactField("name")}
            {renderContactField("email")}
          </FieldGroup>
        </section>
        <section aria-labelledby={`${id}-payment`} className="grid gap-3 border-t pt-5">
          <h2 id={`${id}-payment`} className="display-title text-[1.65rem]">
            {t.paymentDetails}
          </h2>
          {canPayOnline && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4"
                checked={online}
                disabled={locked}
                onChange={(event) =>
                  onSave({ draft: { ...draft, payOnline: event.target.checked } })
                }
              />
              {t.mollieTestOption}
            </label>
          )}
          <p className="text-sm text-muted-foreground" role="status">
            {quote.unitPriceMinor === 0
              ? t.freeTotal
              : online
                ? t.onlineTotal(total)
                : t.dueAtDoor(total, draft.quantity)}
          </p>
        </section>

        {draft.attempt && (
          <Alert variant="destructive">
            <AlertTitle>{t.uncertainTitle}</AlertTitle>
            <AlertDescription>{t.uncertainBody}</AlertDescription>
          </Alert>
        )}
        {newPrice && (
          <Alert>
            <AlertDescription>
              {t.priceChanged(
                formatMoney(locale, newPrice.unitPriceMinor, newPrice.currency),
                formatMoney(locale, newPrice.unitPriceMinor * draft.quantity, newPrice.currency),
              )}
            </AlertDescription>
            <Button
              className="mt-3 justify-self-start"
              type="button"
              variant="outline"
              onClick={() => {
                onSave({
                  draft: {
                    ...draft,
                    quote: newPrice,
                    payOnline: newPrice.unitPriceMinor > 0 && draft.payOnline,
                    priceChange: undefined,
                  },
                });
                requestAnimationFrame(() => submitButton.current?.focus());
              }}
            >
              {t.acceptPrice}
            </Button>
          </Alert>
        )}
        {notice === "insufficient_capacity" && (
          <Alert>
            <AlertDescription>{t.insufficientCapacity(draft.quantity)}</AlertDescription>
          </Alert>
        )}
        {notice === "unavailable" && (
          <Alert variant="destructive">
            <AlertDescription>{t.bookingUnavailable}</AlertDescription>
          </Alert>
        )}
        {notice === "invalid" && (
          <Alert variant="destructive">
            <AlertDescription>{t.invalidRequest}</AlertDescription>
          </Alert>
        )}
        <p className="sr-only" role="status">
          {booking.isPending ? t.submitting : ""}
        </p>

        <Button
          ref={submitButton}
          type="submit"
          size="lg"
          disabled={booking.isPending || Boolean(newPrice)}
        >
          {booking.isPending && (
            <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
          )}
          {booking.isPending
            ? t.submitting
            : draft.attempt
              ? t.retry
              : online
                ? t.mollieContinue
                : t.submit}
        </Button>
      </div>
    </form>
  );
}
