import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { MinusIcon, PlusIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import type {
  GetPublicEventResponse,
  PublicBookingConfirmation,
  PublicBookingInput,
} from "~/api/generated/types.gen";
import { formatMoney, type GuestLocale, type GuestMessages } from "~/shared/guest-locale";
import { Alert, AlertDescription, AlertTitle } from "~/shared/ui/alert";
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/shared/ui/input-group";
import { Spinner } from "~/shared/ui/spinner";
import {
  newBookingAttempt,
  sendBookingAttempt,
  type BookingAttempt,
  type BookingOutcome,
} from "./booking-attempt";

type Catalog = Pick<GetPublicEventResponse, "priceClasses" | "currency" | "allowReservations">;
type FieldName = "name" | "email";
type Notice =
  | Exclude<BookingOutcome["kind"], "checkout" | "confirmed" | "unavailable">
  | "quantity";

interface GuestBookingFormProps {
  event: GetPublicEventResponse;
  locale: GuestLocale;
  t: GuestMessages;
  onConfirmed: (confirmation: PublicBookingConfirmation) => void;
  onUnavailable: () => void;
  onRetryPendingChange: (pending: boolean) => void;
}

const validate = {
  name: (value: string) => (value.trim() ? undefined : "nameRequired"),
  email: (value: string) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? undefined : "emailInvalid",
} as const;

export function GuestBookingForm({
  event,
  locale,
  t,
  onConfirmed,
  onUnavailable,
  onRetryPendingChange,
}: GuestBookingFormProps) {
  const id = useId();
  const inputs = useRef<Partial<Record<FieldName, HTMLInputElement | null>>>({});
  const [catalog, setCatalog] = useState<Catalog>(event);
  const [quantities, setQuantities] = useState<Record<string, string>>(() => {
    const [first, ...others] = event.priceClasses;
    return first && others.length === 0 ? { [first.id]: "1" } : {};
  });
  const [paymentChoice, setPaymentChoice] = useState<PublicBookingInput["payment"]>();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [uncertainAttempt, setUncertainAttempt] = useState<BookingAttempt | null>(null);
  const booking = useMutation({ mutationFn: sendBookingAttempt, retry: false });
  const locked = uncertainAttempt !== null || booking.isPending;

  const counts = catalog.priceClasses.map(({ id }) => Number(quantities[id] ?? 0));
  const quantity = counts.reduce((sum, count) => sum + count, 0);
  const validCounts = counts.every((count) => Number.isInteger(count) && count >= 0 && count <= 10);
  const validSelection = validCounts && quantity >= 1 && quantity <= 10;
  const onlineTotal = catalog.priceClasses.reduce(
    (sum, priceClass, index) => sum + priceClass.onlinePriceMinor * counts[index]!,
    0,
  );
  const doorTotal = catalog.priceClasses.reduce(
    (sum, priceClass, index) =>
      sum + (priceClass.doorPriceMinor ?? priceClass.onlinePriceMinor) * counts[index]!,
    0,
  );
  const canPayOnline = onlineTotal === 0 || Boolean(event.mollieTestCheckout);
  const payment =
    paymentChoice === "door" && catalog.allowReservations && doorTotal > 0
      ? "door"
      : canPayOnline || !catalog.allowReservations
        ? "online"
        : "door";
  const online = payment === "online" && canPayOnline && onlineTotal > 0;
  const noPaymentOption = validSelection && payment === "online" && !canPayOnline;
  const savings = doorTotal - onlineTotal;
  const money = (amount: number) => formatMoney(locale, amount, catalog.currency);

  function changeQuantity(classId: string, value: string) {
    setQuantities((current) => ({ ...current, [classId]: value }));
    if (notice === "quantity" || notice === "insufficient_capacity") setNotice(null);
  }

  const form = useForm({
    defaultValues: { name: "", email: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    onSubmitInvalid: ({ formApi }) => {
      const first = (["name", "email"] as const).find(
        (field) => formApi.getFieldMeta(field)?.errors.length,
      );
      if (first) inputs.current[first]?.focus();
    },
    onSubmit: async ({ value }) => {
      if (!uncertainAttempt && !validSelection) {
        setNotice("quantity");
        return;
      }
      if (!uncertainAttempt && (notice === "price_changed" || noPaymentOption)) return;

      const attempt =
        uncertainAttempt ??
        newBookingAttempt(
          event.slug,
          {
            name: value.name.trim(),
            email: value.email.trim(),
            deliveryLocale: locale,
            payment,
            quote: {
              currency: catalog.currency,
              lines: catalog.priceClasses.flatMap(
                ({ id, name, onlinePriceMinor, doorPriceMinor }, index) =>
                  counts[index]! > 0
                    ? [
                        {
                          classId: id,
                          name,
                          quantity: counts[index]!,
                          unitPriceMinor:
                            payment === "door"
                              ? (doorPriceMinor ?? onlinePriceMinor)
                              : onlinePriceMinor,
                        },
                      ]
                    : [],
              ),
            },
          },
          online,
        );
      let outcome: BookingOutcome;
      try {
        outcome = await booking.mutateAsync(attempt);
      } catch {
        outcome = { kind: "uncertain" };
      }

      setUncertainAttempt(outcome.kind === "uncertain" ? attempt : null);
      onRetryPendingChange(outcome.kind === "uncertain");
      switch (outcome.kind) {
        case "checkout":
          window.location.assign(outcome.url);
          return;
        case "confirmed":
          onConfirmed(outcome.confirmation);
          return;
        case "unavailable":
          setNotice(null);
          onUnavailable();
          return;
        case "price_changed":
          setCatalog(outcome.catalog);
          setQuantities((current) =>
            Object.fromEntries(
              outcome.catalog.priceClasses.map(({ id }) => [id, current[id] ?? "0"]),
            ),
          );
          break;
        case "payment_unavailable":
          onUnavailable();
          break;
      }
      setNotice(outcome.kind);
    },
  });

  function contactInput(name: FieldName, label: string, hint?: string) {
    const inputId = `${id}-${name}`;
    return (
      <form.Field name={name} validators={{ onDynamic: ({ value }) => validate[name](value) }}>
        {(field) => {
          const error = field.state.meta.errors[0];
          const describedBy = [hint && `${inputId}-hint`, error && `${inputId}-error`]
            .filter(Boolean)
            .join(" ");
          return (
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
              <Input
                ref={(element) => {
                  inputs.current[name] = element;
                }}
                id={inputId}
                name={name}
                type={name === "email" ? "email" : "text"}
                autoComplete={name}
                value={field.state.value}
                onChange={(change) => field.handleChange(change.target.value)}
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

  const total = payment === "door" ? doorTotal : onlineTotal;
  return (
    <form
      className="grid gap-5"
      noValidate
      aria-busy={booking.isPending}
      onSubmit={(submit) => {
        submit.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldSet className="gap-3">
        <FieldLegend>{t.quantity}</FieldLegend>
        <FieldDescription>{t.quantityHint}</FieldDescription>
        {catalog.priceClasses.map((priceClass, index) => {
          const { id: classId, name, onlinePriceMinor, doorPriceMinor } = priceClass;
          const count = counts[index]!;
          const label = `${id}-${classId}`;
          return (
            <Field key={classId} className="rounded-lg border p-3">
              <FieldLabel htmlFor={label}>{name}</FieldLabel>
              <FieldDescription>
                {t.onlinePrice} {money(onlinePriceMinor)}
                {doorPriceMinor !== null && (
                  <>
                    {" · "}
                    {t.doorPrice} {money(doorPriceMinor)}
                    {event.mollieTestCheckout || onlinePriceMinor === 0 ? (
                      <span className="block text-foreground">
                        {t.savePerTicket(money(doorPriceMinor - onlinePriceMinor))}
                      </span>
                    ) : null}
                  </>
                )}
              </FieldDescription>
              <InputGroup className="w-32">
                <InputGroupAddon>
                  <InputGroupButton
                    size="icon-xs"
                    aria-label={`${t.fewerTickets} · ${name}`}
                    disabled={locked || count <= 0}
                    onClick={() => changeQuantity(classId, String(Math.max(0, count - 1)))}
                  >
                    <MinusIcon aria-hidden="true" />
                  </InputGroupButton>
                </InputGroupAddon>
                <InputGroupInput
                  id={label}
                  type="number"
                  min={0}
                  max={10}
                  step={1}
                  inputMode="numeric"
                  value={quantities[classId] ?? "0"}
                  readOnly={locked}
                  onChange={(change) => changeQuantity(classId, change.target.value)}
                  className="text-center font-medium tabular [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label={`${t.moreTickets} · ${name}`}
                    disabled={locked || quantity >= 10}
                    onClick={() => changeQuantity(classId, String(Math.min(10, count + 1)))}
                  >
                    <PlusIcon aria-hidden="true" />
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </Field>
          );
        })}
      </FieldSet>
      <FieldGroup className="gap-4">
        {contactInput("name", t.name)}
        {contactInput("email", t.email, t.emailHint)}
      </FieldGroup>

      {validSelection && catalog.allowReservations && canPayOnline && doorTotal > 0 && (
        <fieldset disabled={locked} className="grid gap-2 text-sm" aria-label={t.paymentMethod}>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`${id}-payment`}
              checked={payment === "online"}
              onChange={() => setPaymentChoice("online")}
            />
            {onlineTotal === 0 ? t.freeTotal : t.mollieTestOption}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`${id}-payment`}
              checked={payment === "door"}
              onChange={() => setPaymentChoice("door")}
            />
            {t.reserveAtDoor}
          </label>
        </fieldset>
      )}

      {validSelection && (
        <div
          className="rounded-lg bg-accent/60 px-3 py-2 text-sm font-medium text-accent-foreground"
          role="status"
        >
          {noPaymentOption
            ? t.paidUnavailable
            : total === 0
              ? t.freeTotal
              : payment === "online"
                ? t.onlineTotal(money(total))
                : t.dueAtDoor(money(total), quantity)}
          {canPayOnline && savings > 0 && <p>{t.saveOnSelection(money(savings))}</p>}
        </div>
      )}

      {notice && (
        <Alert variant={notice === "uncertain" || notice === "invalid" ? "destructive" : "default"}>
          {notice === "uncertain" && <AlertTitle>{t.uncertainTitle}</AlertTitle>}
          <AlertDescription>
            {notice === "uncertain" && t.uncertainBody}
            {notice === "quantity" && t.quantityRange}
            {notice === "insufficient_capacity" && t.insufficientCapacity(quantity)}
            {notice === "invalid" && t.invalidRequest}
            {notice === "payment_unavailable" && t.paidUnavailable}
            {notice === "price_changed" && t.reviewSelection}
          </AlertDescription>
          {notice === "price_changed" && (
            <Button
              className="mt-2 justify-self-start"
              type="button"
              variant="outline"
              onClick={() => setNotice(null)}
            >
              {t.acceptPrice}
            </Button>
          )}
        </Alert>
      )}

      <Button
        type="submit"
        size="lg"
        className="h-11 w-full"
        disabled={
          booking.isPending ||
          (!uncertainAttempt && (noPaymentOption || notice === "price_changed"))
        }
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
              : payment === "door"
                ? t.reserveAtDoor
                : t.submit}
      </Button>
    </form>
  );
}
