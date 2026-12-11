import { useEffect } from "react";
import { CheckIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Field, FieldDescription, FieldError, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/shared/ui/input-group";
import { NativeSelect, NativeSelectOption } from "~/shared/ui/native-select";
import { Textarea } from "~/shared/ui/textarea";
import { cn } from "~/shared/utils";

const timeZones = Intl.supportedValuesOf("timeZone");

type TextFieldProps = {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  error?: string;
  hint?: string;
  /** Why the field can't change right now. Shown instead of the hint. */
  lockReason?: string;
  kind?: "text" | "multiline" | "timeZone";
  prefix?: string;
  fieldRef?: (element: HTMLElement | null) => void;
} & Omit<React.ComponentProps<"input">, "id" | "name" | "value" | "onChange" | "onBlur" | "prefix">;

/** A labelled text input with its hint, lock reason and error wired for assistive technology. */
export function TextField({
  id,
  name,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  lockReason,
  kind = "text",
  prefix,
  fieldRef,
  ...inputProps
}: TextFieldProps) {
  const description = lockReason ?? hint;
  const describedBy = [description && `${id}-hint`, error && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  const shared = {
    id,
    name,
    value,
    disabled: Boolean(lockReason),
    onBlur,
    "aria-invalid": Boolean(error),
    "aria-describedby": describedBy || undefined,
  };
  return (
    <Field data-invalid={Boolean(error)} data-disabled={Boolean(lockReason)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {kind === "multiline" ? (
        <Textarea
          {...shared}
          ref={fieldRef}
          rows={5}
          onChange={(change) => onChange(change.target.value)}
        />
      ) : kind === "timeZone" ? (
        <NativeSelect
          {...shared}
          className="w-full"
          ref={fieldRef}
          onChange={(change) => onChange(change.target.value)}
        >
          {timeZones.map((zone) => (
            <NativeSelectOption key={zone}>{zone}</NativeSelectOption>
          ))}
        </NativeSelect>
      ) : prefix ? (
        <InputGroup data-disabled={Boolean(lockReason)}>
          <InputGroupAddon aria-hidden="true" className="pr-0 font-normal">
            {prefix}
          </InputGroupAddon>
          <InputGroupInput
            {...inputProps}
            {...shared}
            className="pl-0.5"
            ref={fieldRef}
            onChange={(change) => onChange(change.target.value)}
          />
        </InputGroup>
      ) : (
        <Input
          {...inputProps}
          {...shared}
          ref={fieldRef}
          onChange={(change) => onChange(change.target.value)}
        />
      )}
      {description && <FieldDescription id={`${id}-hint`}>{description}</FieldDescription>}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}

/** One titled part of a long form. */
export function FormPanel({
  title,
  description,
  children,
  className,
}: {
  title?: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <fieldset className={cn("grid gap-5 rounded-2xl border bg-card p-4 sm:p-6", className)}>
      {title && (
        <>
          <legend className="sr-only">{title}</legend>
          <div className="mb-2 grid gap-2">
            <span className="text-xl font-semibold leading-snug">{title}</span>
            {description && (
              <span className="text-sm font-normal text-muted-foreground">{description}</span>
            )}
          </div>
        </>
      )}
      {children}
    </fieldset>
  );
}

/** The save bar at the foot of a form, with the confirmation that follows a save. */
export function SaveBar({
  children,
  saved,
  savedLabel = "Changes saved.",
  sticky = true,
}: {
  children: React.ReactNode;
  saved: boolean;
  savedLabel?: string;
  sticky?: boolean;
}) {
  return (
    <div
      className={cn(
        "z-10 flex flex-wrap items-center gap-3",
        sticky &&
          "sticky bottom-0 -mx-4 border-t bg-background/85 px-4 py-3 backdrop-blur-md sm:mx-0 sm:rounded-2xl sm:border sm:bg-card/90 sm:shadow-sm",
      )}
    >
      {children}
      <AnimatePresence>
        {saved && (
          <motion.span
            role="status"
            className="flex items-center gap-1.5 text-sm font-medium text-success"
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
          >
            <CheckIcon aria-hidden="true" className="size-4" />
            {savedLabel}
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Tells the parent whether the form differs from what was last saved. */
export function DirtyReporter({
  dirty,
  onDirtyChange,
}: {
  dirty: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  return null;
}
