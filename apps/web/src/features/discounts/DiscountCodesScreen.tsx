import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState, type FormEvent } from "react";
import { client } from "~/api/client";
import {
  createDiscountCode,
  createDiscountPriceClass,
  listOrganizerDiscounts,
  updateDiscountCode,
  updateDiscountPriceClass,
} from "~/api/generated/sdk.gen";
import type {
  DiscountCodeInput,
  DiscountPriceClass,
  OrganizerDiscountCode,
} from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";
import { formatPrice, parsePrice } from "~/features/events/event-draft";
import { organizerEventQuery } from "~/features/events/staff-events";
import { formatInEventTime } from "~/shared/event-time";
import { formatMoney } from "~/shared/guest-locale";
import { LoadingRows, PageHeader } from "~/shared/page";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Badge } from "~/shared/ui/badge";
import { Button } from "~/shared/ui/button";
import { Field, FieldDescription, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";

const problems: Record<string, string> = {
  DISCOUNT_CODE_IN_USE: "That code is already used for this Event. Choose a different code.",
  DISCOUNT_LIMIT_BELOW_USED: "The limit must cover tickets already confirmed or held.",
  DISCOUNT_PRICE_CLASS_IN_USE:
    "A code already uses this Price class. Add a new Price class for a different offer.",
  DISCOUNT_NOT_FOUND: "This discount is no longer available. Reload the page and try again.",
  INVALID_REQUEST:
    "Check the fields. For an expiration, choose an unambiguous Stockholm date and time.",
};

function discountQuery(concertId: string) {
  return {
    queryKey: [...staffDataKey, "discounts", concertId],
    retry: false,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const result = await listOrganizerDiscounts({ client, path: { concertId }, signal });
      if (!result.data) throw new Error("Couldn’t load discount codes.");
      return result.data;
    },
  };
}

function useDiscountChange<T>(
  concertId: string,
  action: (value: T) => Promise<{ data?: unknown; error?: { code: string } }>,
  onSaved: () => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (value: T) => {
      const result = await action(value);
      if (!result.data)
        throw new Error(
          problems[result.error?.code ?? ""] ?? "Couldn’t save the change. Try again.",
        );
      await queryClient.invalidateQueries({ queryKey: discountQuery(concertId).queryKey });
    },
    onSuccess: onSaved,
  });
}

function FormError({ error }: { error: Error | null }) {
  return (
    error && (
      <p role="alert" className="text-sm text-destructive">
        {error.message}
      </p>
    )
  );
}

export function DiscountCodesScreen({ eventId }: { eventId: string }) {
  const event = useQuery(organizerEventQuery(eventId));
  if (event.isPending) return <LoadingRows label="Loading Event…" />;
  return (
    <section>
      <PageHeader
        back={{ label: "Back to Event", to: "/staff/events/$eventId", params: { eventId } }}
        title="Discount codes"
        meta={event.data?.title}
      />
      {event.data ? (
        <DiscountSettings concertId={event.data.concertId} />
      ) : (
        <p role="alert">Couldn’t open this Event.</p>
      )}
    </section>
  );
}

function DiscountSettings({ concertId }: { concertId: string }) {
  const settings = useQuery(discountQuery(concertId));
  const [showClassForm, setShowClassForm] = useState(false);
  const [creatingFor, setCreatingFor] = useState<string>();
  const [editingClass, setEditingClass] = useState<string>();
  if (settings.isPending) return <LoadingRows label="Loading discount codes…" />;
  if (!settings.data)
    return (
      <div className="grid justify-items-start gap-2">
        <p role="alert">Couldn’t load discount codes.</p>
        <Button variant="outline" onClick={() => void settings.refetch()}>
          Try again
        </Button>
      </div>
    );

  const { currency, codes, priceClasses } = settings.data;
  return (
    <div className="grid max-w-4xl gap-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">
          Guests use a code to unlock a ticket price. Each code’s limit is shared across all
          Performances.
        </p>
        <Button
          variant="outline"
          onClick={() => setShowClassForm(!showClassForm)}
          aria-expanded={showClassForm}
        >
          {showClassForm ? "Close Price class form" : "Add code-only Price class"}
        </Button>
      </div>
      {showClassForm && (
        <PriceClassForm
          concertId={concertId}
          currency={currency}
          onSaved={() => setShowClassForm(false)}
        />
      )}
      {priceClasses.length === 0 && !showClassForm && (
        <p className="border-t pt-5 text-sm">
          Add a code-only Price class to create your first code.
        </p>
      )}
      {priceClasses.map((priceClass) => {
        const classCodes = codes.filter((code) => code.priceClassId === priceClass.id);
        const editing = editingClass === priceClass.id && classCodes.length === 0;
        return (
          <section key={priceClass.id} className="grid gap-4 rounded-2xl border bg-card p-4 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="display-title text-2xl [overflow-wrap:anywhere]">
                  {priceClass.name}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {formatMoney("en", priceClass.priceMinor, currency)} per ticket
                </p>
              </div>
              {classCodes.length === 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={editing}
                  onClick={() => {
                    setEditingClass(editing ? undefined : priceClass.id);
                    setCreatingFor(undefined);
                  }}
                >
                  {editing ? "Close Price class form" : "Edit Price class"}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                aria-expanded={creatingFor === priceClass.id}
                onClick={() => {
                  setCreatingFor(creatingFor === priceClass.id ? undefined : priceClass.id);
                  setEditingClass(undefined);
                }}
              >
                {creatingFor === priceClass.id ? "Close code form" : "Create code"}
              </Button>
            </div>
            {editing && (
              <PriceClassForm
                concertId={concertId}
                currency={currency}
                priceClass={priceClass}
                onSaved={() => setEditingClass(undefined)}
              />
            )}
            {creatingFor === priceClass.id && (
              <CodeForm
                concertId={concertId}
                priceClassId={priceClass.id}
                onSaved={() => setCreatingFor(undefined)}
              />
            )}
            {classCodes.map((code) => (
              <CodeRow key={code.id} concertId={concertId} code={code} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

function PriceClassForm({
  concertId,
  currency,
  priceClass,
  onSaved,
}: {
  concertId: string;
  currency: string;
  priceClass?: DiscountPriceClass;
  onSaved: () => void;
}) {
  const id = useId();
  const [validation, setValidation] = useState<string>();
  const save = useDiscountChange(
    concertId,
    (body: { name: string; priceMinor: number }) =>
      priceClass
        ? updateDiscountPriceClass({
            client,
            path: { concertId, priceClassId: priceClass.id },
            body,
          })
        : createDiscountPriceClass({ client, path: { concertId }, body }),
    onSaved,
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name")).trim();
    const priceMinor = parsePrice(String(form.get("price")), currency);
    if (!name || priceMinor === null) {
      setValidation("Enter a name and a valid ticket price. Use 0 for a free ticket.");
      return;
    }
    setValidation(undefined);
    save.mutate({ name, priceMinor });
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-2xl border bg-card p-4 sm:p-6">
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>Ticket name</FieldLabel>
          <Input
            id={`${id}-name`}
            name="name"
            defaultValue={priceClass?.name}
            placeholder="Friends"
            required
            maxLength={80}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-price`}>Price in {currency}</FieldLabel>
          <Input
            id={`${id}-price`}
            name="price"
            inputMode="decimal"
            required
            placeholder="0"
            defaultValue={priceClass ? formatPrice(priceClass.priceMinor, currency) : undefined}
          />
        </Field>
      </div>
      {validation && (
        <p role="alert" className="text-sm text-destructive">
          {validation}
        </p>
      )}
      <FormError error={save.error} />
      <Button type="submit" className="justify-self-start" disabled={save.isPending}>
        {priceClass ? "Save Price class" : "Add Price class"}
      </Button>
    </form>
  );
}

function CodeForm({
  concertId,
  priceClassId,
  code,
  onSaved,
}: {
  concertId: string;
  priceClassId: string;
  code?: OrganizerDiscountCode;
  onSaved: () => void;
}) {
  const id = useId();
  const [unlimited, setUnlimited] = useState(code?.ticketLimit === null);
  const [validation, setValidation] = useState<string>();
  const save = useDiscountChange(
    concertId,
    ({ code: text, priceClassId, ...settings }: DiscountCodeInput) =>
      code
        ? updateDiscountCode({ client, path: { concertId, codeId: code.id }, body: settings })
        : createDiscountCode({
            client,
            path: { concertId },
            body: { code: text, priceClassId, ...settings },
          }),
    onSaved,
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const ticketLimit = unlimited ? null : Number(form.get("limit"));
    const text = code?.code ?? String(form.get("code") ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(text)) {
      setValidation("Use letters, numbers, hyphens or underscores for the code.");
      return;
    }
    if (
      ticketLimit !== null &&
      (!Number.isInteger(ticketLimit) || ticketLimit < 1 || ticketLimit > 2_147_483_647)
    ) {
      setValidation("Enter a positive whole-number ticket limit or choose Unlimited usage.");
      return;
    }
    setValidation(undefined);
    save.mutate({
      code: text,
      priceClassId,
      note: String(form.get("note")).trim() || null,
      ticketLimit,
      expiresAtLocal: String(form.get("expires") ?? "") || null,
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-xl border bg-background p-4">
      {!code && (
        <Field>
          <FieldLabel htmlFor={`${id}-code`}>Code</FieldLabel>
          <Input
            id={`${id}-code`}
            name="code"
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={64}
          />
          <FieldDescription>Use letters, numbers, hyphens or underscores.</FieldDescription>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={`${id}-note`}>Private note</FieldLabel>
        <Input id={`${id}-note`} name="note" defaultValue={code?.note ?? ""} maxLength={1000} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={`${id}-limit`}>Ticket limit</FieldLabel>
          <Input
            id={`${id}-limit`}
            name="limit"
            type="number"
            min={1}
            max={2_147_483_647}
            step={1}
            required={!unlimited}
            disabled={unlimited}
            defaultValue={code?.ticketLimit ?? ""}
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={unlimited}
              onChange={(event) => setUnlimited(event.target.checked)}
            />
            Unlimited usage
          </label>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-expires`}>Expiration in Stockholm time</FieldLabel>
          <Input
            id={`${id}-expires`}
            name="expires"
            type="datetime-local"
            defaultValue={code?.expiresAtLocal ?? ""}
          />
          <FieldDescription>Optional</FieldDescription>
        </Field>
      </div>
      {unlimited && (
        <Alert>
          <AlertDescription>
            Anyone with this code can keep using it while seats are available.
          </AlertDescription>
        </Alert>
      )}
      {validation && (
        <p role="alert" className="text-sm text-destructive">
          {validation}
        </p>
      )}
      <FormError error={save.error} />
      <Button type="submit" className="justify-self-start" disabled={save.isPending}>
        {code ? "Save changes" : "Create discount code"}
      </Button>
    </form>
  );
}

function CodeRow({ concertId, code }: { concertId: string; code: OrganizerDiscountCode }) {
  const [editing, setEditing] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const disable = useDiscountChange(
    concertId,
    () =>
      updateDiscountCode({
        client,
        path: { concertId, codeId: code.id },
        body: { disabled: true },
      }),
    () => setEditing(false),
  );

  return (
    <article className="grid gap-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="font-mono text-sm font-semibold [overflow-wrap:anywhere]">{code.code}</h3>
          <Badge variant="outline" className="capitalize">
            {code.state}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              navigator.clipboard.writeText(code.code).then(
                () => setCopyStatus("Code copied."),
                () => setCopyStatus("Couldn’t copy. Select the code text to copy it."),
              );
            }}
          >
            Copy code
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setEditing(!editing)}
            aria-expanded={editing}
          >
            {editing ? "Close edit form" : "Edit code"}
          </Button>
          {code.state !== "disabled" && (
            <Button
              variant="destructive"
              size="sm"
              disabled={disable.isPending}
              onClick={() => disable.mutate()}
            >
              Disable code
            </Button>
          )}
        </div>
      </div>
      {copyStatus && (
        <p role="status" className="text-sm text-muted-foreground">
          {copyStatus}
        </p>
      )}
      {code.note && <p className="text-sm [overflow-wrap:anywhere]">{code.note}</p>}
      <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div>
          <dt className="text-muted-foreground">Confirmed</dt>
          <dd>{code.confirmed}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Held</dt>
          <dd>{code.held}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Quota remaining</dt>
          <dd>{code.remaining ?? "Unlimited"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Expires in Stockholm time</dt>
          <dd>{code.expiresAtLocal?.replace("T", " at ") ?? "No expiration"}</dd>
        </div>
      </dl>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-2">
          Performance usage and Bookings
        </summary>
        <ul className="mt-2 divide-y">
          {code.performances.map((show) => (
            <li key={show.performanceId} className="py-2">
              <p>
                {formatInEventTime(show.startsAt, show.timeZone)} · {show.venue}
              </p>
              <p className="text-muted-foreground">
                {show.confirmed} confirmed · {show.held} held
              </p>
              {show.bookings.length > 0 && (
                <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                  {show.bookings.map((booking) => (
                    <li key={booking.id}>
                      <Link
                        to="/staff/events/$eventId/bookings/$bookingId"
                        params={{ eventId: show.performanceId, bookingId: booking.id }}
                        className="underline"
                      >
                        {booking.reference}
                      </Link>{" "}
                      ({booking.quantity} discounted)
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </details>
      <FormError error={disable.error} />
      {editing && (
        <CodeForm
          concertId={concertId}
          priceClassId={code.priceClassId}
          code={code}
          onSaved={() => setEditing(false)}
        />
      )}
    </article>
  );
}
