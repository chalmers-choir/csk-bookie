import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { client } from "~/api/client";
import { lookUpDiscount } from "~/api/generated/sdk.gen";
import type { GuestMessages } from "~/shared/guest-locale";
import { Button } from "~/shared/ui/button";
import { FieldError, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import type { AppliedDiscount } from "./ticket-selection";

export function DiscountCodeField({
  performanceId,
  discount,
  t,
  onChange,
}: {
  performanceId: string;
  discount: AppliedDiscount | undefined;
  t: GuestMessages;
  onChange: (discount: AppliedDiscount | undefined) => void;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const apply = useMutation({
    mutationFn: (code: string) =>
      lookUpDiscount({ client, path: { performanceId }, body: { code } }),
  });
  if (discount) {
    return (
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b pb-3">
        <p role="status" className="text-sm font-medium">
          {t.discountApplied(discount.code)}
        </p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            onChange(undefined);
            setValue("");
          }}
        >
          {t.removeDiscount}
        </Button>
      </div>
    );
  }
  return (
    <details className="border-b pb-3">
      <summary className="w-fit cursor-pointer rounded-sm text-sm font-medium focus-visible:outline-2">
        {t.haveDiscountCode}
      </summary>
      <form
        className="mt-3 grid gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          if (apply.isPending) return;
          const code = value.trim();
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(code)) {
            setError(t.discountInvalid);
            return;
          }
          setError(undefined);
          try {
            const result = await apply.mutateAsync(code);
            if (result.data) onChange({ ...result.data, code: code.toUpperCase() });
            else
              setError(
                (result.response?.status ?? 500) >= 500 ? t.discountTryAgain : t.discountInvalid,
              );
          } catch {
            setError(t.discountTryAgain);
          }
        }}
      >
        <FieldLabel htmlFor={id}>{t.discountCode}</FieldLabel>
        <div className="flex flex-wrap gap-2">
          <Input
            id={id}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="min-w-32 flex-1"
            maxLength={64}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            readOnly={apply.isPending}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${id}-error` : undefined}
          />
          <Button type="submit" variant="outline" disabled={apply.isPending || !value.trim()}>
            {apply.isPending ? t.applyingDiscount : t.applyDiscount}
          </Button>
        </div>
        {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
      </form>
    </details>
  );
}
