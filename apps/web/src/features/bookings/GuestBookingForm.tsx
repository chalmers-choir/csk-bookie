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
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/shared/ui/input-group";
import { Spinner } from "~/shared/ui/spinner";
import { Reveal } from "~/shared/motion";
import { MinusIcon, PlusIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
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
  mollieTestCheckout?: boolean;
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
  mollieTestCheckout,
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
  const [payOnline, setPayOnline] = useState(false);
  const [notice, setNotice] = useState<FormNotice | null>(null);
  // Held only while the outcome is unknown, so a retry resends the identical request.
  const [uncertainAttempt, setUncertainAttempt] = useState<BookingAttempt | null>(null);
  // While a retry is held, show exactly the quote that will be resent.
  const quote = uncertainAttempt?.body.quote ?? reviewedQuote ?? eventQuote;

  const online = uncertainAttempt?.online ?? (mollieTestCheckout === true && payOnline);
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
        newBookingAttempt(
          slug,
          {
            name: value.name.trim(),
            email: value.email.trim(),
            quantity: parseQuantity(value.quantity) ?? 1,
            quote,
            deliveryLocale: locale,
          },
          online,
        );
      const outcome = await booking.mutateAsync(attempt);

      setUncertainAttempt(outcome.kind === "uncertain" ? attempt : null);
      onRetryPendingChange(outcome.kind === "uncertain");
      switch (outcome.kind) {
        case "checkout":
          window.location.assign(outcome.url);
          return;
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
          const change = (value: string) => {
            field.handleChange(value);
            if (name === "quantity") {
              setNotice((current) => (current?.kind === "insufficient_capacity" ? null : current));
            }
          };
          const control = {
            ...inputProps,
            ref: (element: HTMLInputElement | null) => {
              inputs.current[name] = element;
            },
            id: inputId,
            name,
            value: field.state.value,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => change(event.target.value),
            onBlur: field.handleBlur,
            readOnly: locked,
            "aria-invalid": Boolean(error),
            "aria-describedby": describedBy || undefined,
          };
          const current = parseQuantity(field.state.value);
          const step = (by: number) =>
            change(String(Math.min(10, Math.max(1, (current ?? (by > 0 ? 0 : 2)) + by))));
          return (
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
              {name === "quantity" ? (
                <InputGroup className="w-36">
                  <InputGroupAddon>
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={t.fewerTickets}
                      disabled={locked || (current ?? 1) <= 1}
                      onClick={() => step(-1)}
                    >
                      <MinusIcon aria-hidden="true" />
                    </InputGroupButton>
                  </InputGroupAddon>
                  <InputGroupInput
                    {...control}
                    className="text-center font-medium tabular [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={t.moreTickets}
                      disabled={locked || (current ?? 0) >= 10}
                      onClick={() => step(1)}
                    >
                      <PlusIcon aria-hidden="true" />
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
              ) : (
                <Input {...control} />
              )}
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
      className="grid gap-5"
      noValidate
      aria-busy={booking.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup className="gap-5">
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
        {mollieTestCheckout && quote.unitPriceMinor > 0 && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4"
              checked={online}
              disabled={locked}
              onChange={(event) => setPayOnline(event.target.checked)}
            />
            {t.mollieTestOption}
          </label>
        )}
      </FieldGroup>

      <form.Subscribe selector={(state) => parseQuantity(state.values.quantity)}>
        {(quantity) => (
          <p
            className="min-h-[1.5em] rounded-lg bg-accent/60 px-3 py-2 text-sm font-medium text-accent-foreground tabular empty:hidden"
            role="status"
          >
            <AnimatePresence mode="popLayout" initial={false}>
              {quantity !== null && (
                <motion.span
                  key={`${quantity}-${quote.unitPriceMinor}`}
                  className="block"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                >
                  {quote.unitPriceMinor === 0
                    ? t.freeTotal
                    : (online ? t.onlineTotal : t.dueAtDoor)(
                        formatMoney(locale, quote.unitPriceMinor * quantity, quote.currency),
                        quantity,
                      )}
                </motion.span>
              )}
            </AnimatePresence>
          </p>
        )}
      </form.Subscribe>

      <p className="sr-only" role="status">
        {booking.isPending ? t.submitting : ""}
      </p>

      <Reveal show={notice !== null}>
        {notice && (
          <BookingNotice notice={notice} locale={locale} t={t} onAccept={acceptReviewedPrice} />
        )}
      </Reveal>

      <Button
        ref={submitButton}
        type="submit"
        size="lg"
        className="h-11 w-full text-[0.9375rem]"
        disabled={booking.isPending}
      >
        {booking.isPending && (
          <Spinner role="presentation" aria-hidden="true" aria-label={undefined} />
        )}
        {booking.isPending
          ? t.submitting
          : uncertainAttempt
            ? t.retry
            : online
              ? t.mollieContinue
              : t.submit}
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
