import { CalendarIcon } from "lucide-react";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { enGB as britishEnglish } from "react-day-picker/locale/en-GB";
import { sv as swedish } from "react-day-picker/locale/sv";
import { intlLocale } from "~/shared/locale";
import { useState } from "react";
import { Button } from "~/shared/ui/button";
import { Calendar } from "~/shared/ui/calendar";
import { Field, FieldDescription, FieldError, FieldLegend, FieldSet } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import { Label } from "~/shared/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "~/shared/ui/popover";

interface EventDateTimeFieldProps {
  id: string;
  label: string;
  /** `YYYY-MM-DDTHH:mm` in the Event zone. Either half may be blank while it is entered. */
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  hint?: React.ReactNode;
  error?: string;
  disabled?: boolean;
  /** Offers a way back to no time, for booking-window bounds with a server default. */
  clearLabel?: string;
  /** Receives the date control, so a form can focus the field when it is invalid. */
  dateRef?: React.Ref<HTMLButtonElement>;
}

function splitWallTime(value: string) {
  const [date = "", time = ""] = value.split("T");
  return { date, time };
}

function joinWallTime(date: string, time: string) {
  return date || time ? `${date}T${time}` : "";
}

/** The calendar works in browser-local dates, which only carry the Event-local day here. */
function toCalendarDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return year && month && day ? new Date(year, month - 1, day) : undefined;
}

function fromCalendarDate(date: Date) {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const calendarLocale = { sv: swedish, en: britishEnglish };
const thisYear = new Date().getFullYear();

/** A wall-clock date and time in the Event zone, entered with a calendar and a time input. */
export function EventDateTimeField({
  id,
  label,
  value,
  onChange,
  onBlur,
  hint,
  error,
  disabled,
  clearLabel,
  dateRef,
}: EventDateTimeFieldProps) {
  const t = useTranslations();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const { date, time } = splitWallTime(value);
  const selected = toCalendarDate(date);
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  const dateText = selected
    ? selected.toLocaleDateString(intlLocale[locale], {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : t("DateTimeField.choose");

  return (
    <FieldSet className="gap-3" data-invalid={Boolean(error)} disabled={disabled}>
      <FieldLegend variant="label">{label}</FieldLegend>
      <div className="flex flex-wrap items-end gap-3">
        <Field className="w-auto">
          <Popover
            open={open}
            onOpenChange={(next) => {
              setOpen(next);
              if (!next) onBlur();
            }}
          >
            <PopoverTrigger
              render={
                <Button
                  ref={dateRef}
                  id={`${id}-date`}
                  variant="outline"
                  className="min-w-44 justify-start font-normal"
                  disabled={disabled}
                  aria-label={t("DateTimeField.date", { label, date: dateText })}
                  aria-invalid={Boolean(error)}
                  aria-describedby={describedBy || undefined}
                />
              }
            >
              <CalendarIcon aria-hidden="true" />
              {dateText}
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                locale={calendarLocale[locale]}
                captionLayout="dropdown"
                selected={selected}
                defaultMonth={selected}
                startMonth={new Date(Math.min(thisYear, selected?.getFullYear() ?? thisYear), 0)}
                endMonth={new Date(thisYear + 5, 11)}
                onSelect={(day) => {
                  if (!day) return;
                  onChange(joinWallTime(fromCalendarDate(day), time));
                  setOpen(false);
                }}
              />
            </PopoverContent>
          </Popover>
        </Field>
        <Field className="w-32">
          <Label htmlFor={`${id}-time`} className="sr-only">
            {t("DateTimeField.time", { label })}
          </Label>
          <Input
            id={`${id}-time`}
            type="time"
            value={time}
            disabled={disabled}
            onChange={(event) => onChange(joinWallTime(date, event.target.value))}
            onBlur={onBlur}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy || undefined}
          />
        </Field>
        {clearLabel && value && !disabled && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange("")}>
            {clearLabel}
          </Button>
        )}
      </div>
      {hint && <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </FieldSet>
  );
}
