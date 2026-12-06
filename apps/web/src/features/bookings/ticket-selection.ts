import type { GetPublicEventResponse, PublicBookingInput } from "~/api/generated/types.gen";

export type TicketCatalog = Pick<
  GetPublicEventResponse,
  "priceClasses" | "currency" | "allowReservations"
>;
export type TicketQuantities = Record<string, string>;

export function ticketSelection(catalog: TicketCatalog, quantities: TicketQuantities) {
  let quantity = 0;
  let validCounts = true;
  let onlineTotal = 0;
  let doorTotal = 0;
  const lines = catalog.priceClasses.flatMap(({ id, name, onlinePriceMinor, doorPriceMinor }) => {
    const count = Number(quantities[id] ?? 0);
    if (!Number.isInteger(count) || count < 0 || count > 10) {
      validCounts = false;
      return [];
    }
    if (count === 0) return [];
    quantity += count;
    const atDoor = doorPriceMinor ?? onlinePriceMinor;
    onlineTotal += onlinePriceMinor * count;
    doorTotal += atDoor * count;
    return [{ classId: id, name, quantity: count, onlinePriceMinor, doorPriceMinor: atDoor }];
  });

  function quote(payment: PublicBookingInput["payment"]): PublicBookingInput["quote"] {
    return {
      currency: catalog.currency,
      lines: lines.map(({ onlinePriceMinor, doorPriceMinor, ...line }) => ({
        ...line,
        unitPriceMinor: payment === "door" ? doorPriceMinor : onlinePriceMinor,
      })),
    };
  }

  return {
    quantity,
    valid: validCounts && quantity >= 1 && quantity <= 10,
    onlineTotal,
    doorTotal,
    quote,
  };
}
