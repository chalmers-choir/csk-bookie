import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { Venue } from "~/api/generated/types.gen";
import { Field, FieldDescription, FieldLabel } from "~/shared/ui/field";
import { NativeSelect, NativeSelectOption } from "~/shared/ui/native-select";
import { venuesQuery } from "./venues";

/**
 * Fills a Location from a saved Venue. The values are copied, so they can be adjusted for one
 * Event, and later changes to the Venue don't reach it.
 */
export function VenuePicker({
  id,
  venue,
  address,
  disabled = false,
  onPick,
}: {
  id: string;
  /** The Location as entered now, to show which saved Venue it matches. */
  venue: string;
  address: string;
  disabled?: boolean;
  onPick: (venue: Venue) => void;
}) {
  const venues = useQuery(venuesQuery);
  const saved = venues.data ?? [];
  const current = saved.find((option) => option.name === venue && option.address === address);
  return (
    <Field data-disabled={disabled}>
      <FieldLabel htmlFor={id}>Saved venue</FieldLabel>
      <NativeSelect
        id={id}
        className="w-full"
        value={current?.id ?? ""}
        disabled={disabled || saved.length === 0}
        aria-describedby={`${id}-hint`}
        onChange={(change) => {
          const picked = saved.find((option) => option.id === change.target.value);
          if (picked) onPick(picked);
        }}
      >
        <NativeSelectOption value="">
          {venues.isSuccess && saved.length === 0 ? "No saved venues" : "Choose a venue"}
        </NativeSelectOption>
        {saved.map((option) => (
          <NativeSelectOption key={option.id} value={option.id}>
            {option.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <FieldDescription id={`${id}-hint`}>
        {venues.isError ? "Couldn’t load the saved venues. " : "Fills in the fields below. "}
        <Link to="/staff/venues" target="_blank">
          Manage venues
        </Link>
      </FieldDescription>
    </Field>
  );
}
