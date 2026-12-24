import { Dialog } from "@base-ui/react/dialog";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ChartColumnIcon,
  CopyIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  TicketPercentIcon,
  XIcon,
} from "lucide-react";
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
import { formatInEventTime } from "~/shared/event-time";
import { formatMoney } from "~/shared/guest-locale";
import { LoadingRows } from "~/shared/page";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Checkbox } from "~/shared/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "~/shared/ui/empty";
import { Field, FieldDescription, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";

/** Server answers an Organizer can act on. */
const problems = [
  "DISCOUNT_CODE_IN_USE",
  "DISCOUNT_LIMIT_BELOW_USED",
  "DISCOUNT_PRICE_CLASS_IN_USE",
  "DISCOUNT_NOT_FOUND",
  "INVALID_REQUEST",
] as const;

function discountQuery(eventId: string) {
  return {
    queryKey: [...staffDataKey, "discounts", eventId],
    retry: false,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const result = await listOrganizerDiscounts({ client, path: { eventId }, signal });
      if (!result.data) throw new Error("Could not load discount codes");
      return result.data;
    },
  };
}

function useDiscountChange<T>(
  eventId: string,
  action: (value: T) => Promise<{ data?: unknown; error?: { code: string } }>,
  onSaved: () => void,
) {
  const t = useTranslations();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (value: T) => {
      const result = await action(value);
      if (!result.data)
        throw new Error(
          t(
            `Discounts.problems.${problems.find((code) => code === result.error?.code) ?? "failed"}`,
          ),
        );
      await queryClient.invalidateQueries({ queryKey: discountQuery(eventId).queryKey });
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

/** Codes that unlock a Code-only Price class, shared across every Performance of the Event. */
export function DiscountCodesScreen({ eventId }: { eventId: string }) {
  return <DiscountSettings eventId={eventId} />;
}

function DiscountSettings({ eventId }: { eventId: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const settings = useQuery(discountQuery(eventId));
  const [showClassForm, setShowClassForm] = useState(false);
  const [creatingFor, setCreatingFor] = useState<string>();
  const [editingClass, setEditingClass] = useState<string>();
  if (settings.isPending) return <LoadingRows label={t("Discounts.loading")} />;
  if (!settings.data)
    return (
      <div className="grid justify-items-start gap-2">
        <p role="alert">{t("Discounts.loadFailed")}</p>
        <Button variant="outline" onClick={() => void settings.refetch()}>
          {t("Common.tryAgain")}
        </Button>
      </div>
    );

  const { currency, codes, priceClasses } = settings.data;
  return (
    <div className="grid gap-6">
      <Button
        className="justify-self-end"
        variant="outline"
        onClick={() => setShowClassForm(!showClassForm)}
        aria-expanded={showClassForm}
      >
        {!showClassForm && <PlusIcon aria-hidden="true" />}
        {showClassForm ? t("Common.cancel") : t("Discounts.add")}
      </Button>
      {showClassForm && (
        <PriceClassForm
          eventId={eventId}
          currency={currency}
          onSaved={() => setShowClassForm(false)}
        />
      )}
      {priceClasses.length === 0 && !showClassForm && (
        <Empty className="border border-dashed bg-card/60 p-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TicketPercentIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyDescription>{t("Discounts.none")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {priceClasses.map((priceClass) => {
        const classCodes = codes.filter((code) => code.priceClassId === priceClass.id);
        const editing = editingClass === priceClass.id && classCodes.length === 0;
        const creating = creatingFor === priceClass.id;
        return (
          <section key={priceClass.id} className="grid gap-4 rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-baseline gap-2 text-sm">
                <h2 className="font-semibold [overflow-wrap:anywhere]">{priceClass.name}</h2>
                <p className="shrink-0 text-muted-foreground">
                  {formatMoney(locale, priceClass.priceMinor, currency)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {classCodes.length === 0 && (
                  <Button
                    size={editing ? "sm" : "icon-sm"}
                    variant="ghost"
                    aria-expanded={editing}
                    aria-label={editing ? undefined : t("Discounts.editClass")}
                    title={editing ? undefined : t("Discounts.editClass")}
                    onClick={() => {
                      setEditingClass(editing ? undefined : priceClass.id);
                      setCreatingFor(undefined);
                    }}
                  >
                    {editing ? t("Common.cancel") : <PencilIcon aria-hidden="true" />}
                  </Button>
                )}
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-expanded={creating}
                  aria-label={creating ? t("Discounts.closeForm") : t("Discounts.createCode")}
                  title={creating ? t("Discounts.closeForm") : t("Discounts.createCode")}
                  onClick={() => {
                    setCreatingFor(creating ? undefined : priceClass.id);
                    setEditingClass(undefined);
                  }}
                >
                  {creating ? <XIcon aria-hidden="true" /> : <PlusIcon aria-hidden="true" />}
                </Button>
              </div>
            </div>
            {editing && (
              <PriceClassForm
                eventId={eventId}
                currency={currency}
                priceClass={priceClass}
                onSaved={() => setEditingClass(undefined)}
              />
            )}
            {creating && (
              <CodeForm
                eventId={eventId}
                priceClassId={priceClass.id}
                onSaved={() => setCreatingFor(undefined)}
              />
            )}
            {classCodes.map((code) => (
              <CodeRow key={code.id} eventId={eventId} code={code} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

function PriceClassForm({
  eventId,
  currency,
  priceClass,
  onSaved,
}: {
  eventId: string;
  currency: string;
  priceClass?: DiscountPriceClass;
  onSaved: () => void;
}) {
  const t = useTranslations();
  const id = useId();
  const [validation, setValidation] = useState<string>();
  const save = useDiscountChange(
    eventId,
    (body: { name: string; priceMinor: number }) =>
      priceClass
        ? updateDiscountPriceClass({
            client,
            path: { eventId, priceClassId: priceClass.id },
            body,
          })
        : createDiscountPriceClass({ client, path: { eventId }, body }),
    onSaved,
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name")).trim();
    const priceMinor = parsePrice(String(form.get("price")), currency);
    if (!name || priceMinor === null) {
      setValidation(t("Discounts.priceInvalid"));
      return;
    }
    setValidation(undefined);
    save.mutate({ name, priceMinor });
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-2xl border bg-card p-4 sm:p-6">
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>{t("Discounts.ticketName")}</FieldLabel>
          <Input
            id={`${id}-name`}
            name="name"
            defaultValue={priceClass?.name}
            placeholder={t("Discounts.ticketNameExample")}
            required
            maxLength={80}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-price`}>{t("Discounts.priceIn", { currency })}</FieldLabel>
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
        {priceClass ? t("Discounts.saveClass") : t("Discounts.addClass")}
      </Button>
    </form>
  );
}

function CodeForm({
  eventId,
  priceClassId,
  code,
  onSaved,
}: {
  eventId: string;
  priceClassId: string;
  code?: OrganizerDiscountCode;
  onSaved: () => void;
}) {
  const t = useTranslations();
  const id = useId();
  const [unlimited, setUnlimited] = useState(code?.ticketLimit === null);
  const [validation, setValidation] = useState<string>();
  const save = useDiscountChange(
    eventId,
    ({ code: text, priceClassId, ...settings }: DiscountCodeInput) =>
      code
        ? updateDiscountCode({ client, path: { eventId, codeId: code.id }, body: settings })
        : createDiscountCode({
            client,
            path: { eventId },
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
      setValidation(t("Discounts.codeInvalid"));
      return;
    }
    if (
      ticketLimit !== null &&
      (!Number.isInteger(ticketLimit) || ticketLimit < 1 || ticketLimit > 2_147_483_647)
    ) {
      setValidation(t("Discounts.limitInvalid"));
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
          <FieldLabel htmlFor={`${id}-code`}>{t("Discounts.code")}</FieldLabel>
          <Input
            id={`${id}-code`}
            name="code"
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={64}
          />
          <FieldDescription>{t("Discounts.codeHint")}</FieldDescription>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={`${id}-note`}>{t("Discounts.note")}</FieldLabel>
        <Input id={`${id}-note`} name="note" defaultValue={code?.note ?? ""} maxLength={1000} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={`${id}-limit`}>{t("Discounts.limit")}</FieldLabel>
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
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox
              aria-labelledby={`${id}-unlimited`}
              checked={unlimited}
              onCheckedChange={setUnlimited}
            />
            <span id={`${id}-unlimited`}>{t("Discounts.unlimitedUsage")}</span>
          </label>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-expires`}>{t("Discounts.expiration")}</FieldLabel>
          <Input
            id={`${id}-expires`}
            name="expires"
            type="datetime-local"
            defaultValue={code?.expiresAtLocal ?? ""}
          />
          <FieldDescription>{t("Discounts.optional")}</FieldDescription>
        </Field>
      </div>
      {unlimited && (
        <Alert>
          <AlertDescription>{t("Discounts.unlimitedWarning")}</AlertDescription>
        </Alert>
      )}
      {validation && (
        <p role="alert" className="text-sm text-destructive">
          {validation}
        </p>
      )}
      <FormError error={save.error} />
      <Button type="submit" className="justify-self-start" disabled={save.isPending}>
        {code ? t("Discounts.saveCode") : t("Discounts.createDiscountCode")}
      </Button>
    </form>
  );
}

function CodeRow({ eventId, code }: { eventId: string; code: OrganizerDiscountCode }) {
  const t = useTranslations();
  const [editing, setEditing] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const isDisabled = code.state === "disabled";
  const updateDisabled = useDiscountChange(
    eventId,
    (disabled: boolean) =>
      updateDiscountCode({
        client,
        path: { eventId, codeId: code.id },
        body: { disabled },
      }),
    () => setEditing(false),
  );

  return (
    <article className="grid gap-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-auto items-center gap-1">
          <span
            role="img"
            aria-label={t(`Discounts.state.${code.state}`)}
            title={t(`Discounts.state.${code.state}`)}
            className={`mr-1 size-2 shrink-0 rounded-full ${code.state === "active" ? "bg-success" : "bg-destructive"}`}
          />
          <h3 className="truncate font-mono text-sm font-semibold" title={code.code}>
            {code.code}
          </h3>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            aria-label={t("Discounts.copyNamed", { code: code.code })}
            title={t("Discounts.copy")}
            onClick={() => {
              navigator.clipboard.writeText(code.code).then(
                () => setCopyStatus(t("Discounts.copied")),
                () => setCopyStatus(t("Discounts.copyFailed")),
              );
            }}
          >
            <CopyIcon aria-hidden="true" />
          </Button>
          {code.note && (
            <p
              className="w-0 flex-1 truncate indent-3 text-sm text-muted-foreground"
              title={code.note}
            >
              {code.note}
            </p>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <Button
            variant="outline"
            size={editing ? "sm" : "icon-sm"}
            onClick={() => setEditing(!editing)}
            aria-expanded={editing}
            aria-label={editing ? undefined : t("Common.edit")}
            title={editing ? undefined : t("Common.edit")}
          >
            {editing ? t("Common.cancel") : <PencilIcon aria-hidden="true" />}
          </Button>
          <DiscountCodeStatistics code={code} />
          <Button
            variant={isDisabled ? "ghost" : "destructive"}
            className={isDisabled ? "bg-success/10 text-success hover:bg-success/20" : undefined}
            size="icon-sm"
            disabled={updateDisabled.isPending}
            aria-label={isDisabled ? t("Discounts.enable") : t("Discounts.disable")}
            title={isDisabled ? t("Discounts.enable") : t("Discounts.disable")}
            onClick={() => updateDisabled.mutate(!isDisabled)}
          >
            {isDisabled ? <PlayIcon aria-hidden="true" /> : <PauseIcon aria-hidden="true" />}
          </Button>
        </div>
      </div>
      {copyStatus && (
        <p role="status" className="text-sm text-muted-foreground">
          {copyStatus}
        </p>
      )}
      <FormError error={updateDisabled.error} />
      {editing && (
        <CodeForm
          eventId={eventId}
          priceClassId={code.priceClassId}
          code={code}
          onSaved={() => setEditing(false)}
        />
      )}
    </article>
  );
}

function DiscountCodeStatistics({ code }: { code: OrganizerDiscountCode }) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <Dialog.Root>
      <Dialog.Trigger
        render={<Button variant="outline" size="icon-sm" />}
        aria-label={t("Discounts.statistics")}
        title={t("Discounts.statistics")}
      >
        <ChartColumnIcon aria-hidden="true" />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/30 supports-backdrop-filter:backdrop-blur-sm" />
        <Dialog.Popup className="fixed inset-x-4 top-1/2 z-50 mx-auto grid max-h-[calc(100dvh_-_2rem)] max-w-lg -translate-y-1/2 gap-5 overflow-y-auto rounded-2xl bg-popover p-5 text-popover-foreground shadow-xl outline-none sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold">
                {t("Discounts.statistics")}
              </Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {t.rich("Discounts.statisticsFor", {
                  code: code.code,
                  mono: (chunks) => <span className="font-mono">{chunks}</span>,
                })}
              </Dialog.Description>
            </div>
            <Dialog.Close
              render={<Button variant="ghost" size="icon-sm" />}
              aria-label={t("Discounts.closeStatistics")}
            >
              <XIcon aria-hidden="true" />
            </Dialog.Close>
          </div>
          <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <div>
              <dt className="text-muted-foreground">{t("Discounts.used")}</dt>
              <dd>{code.confirmed}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("Discounts.remaining")}</dt>
              <dd>{code.remaining ?? t("Discounts.unlimited")}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("Discounts.expires")}</dt>
              <dd>
                {code.expiresAtLocal
                  ? t("Discounts.expiresAt", {
                      date: code.expiresAtLocal.slice(0, 10),
                      time: code.expiresAtLocal.slice(11),
                    })
                  : "-"}
              </dd>
            </div>
          </dl>
          <section className="grid gap-2 border-t pt-4 text-sm">
            <h3 className="font-semibold">{t("Discounts.byPerformance")}</h3>
            {code.performances.length === 0 && (
              <p className="text-muted-foreground">{t("Discounts.noPerformances")}</p>
            )}
            <ul className="divide-y">
              {code.performances.map((show) => (
                <li key={show.performanceId} className="py-2">
                  <p>
                    {formatInEventTime(locale, show.startsAt, show.timeZone)} · {show.venue}
                  </p>
                  <p className="text-muted-foreground">
                    {t("Discounts.usedCount", { count: show.confirmed })}
                  </p>
                  {show.bookings.length > 0 && (
                    <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                      {show.bookings.map((booking) => (
                        <li key={booking.id}>
                          <Link
                            to="/staff/performances/$performanceId/bookings/$bookingId"
                            params={{ performanceId: show.performanceId, bookingId: booking.id }}
                            className="underline"
                          >
                            {booking.reference}
                          </Link>{" "}
                          ({t("Discounts.discountedCount", { count: booking.quantity })})
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
