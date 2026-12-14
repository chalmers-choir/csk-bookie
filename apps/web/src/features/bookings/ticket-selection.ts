import type {
  GetPublicEventResponse,
  PublicBookingInput,
  PublicDiscount,
} from "~/api/generated/types.gen";

export type TicketCatalog = Pick<GetPublicEventResponse, "priceClasses" | "allowReservations"> & {
  currency: string;
};
export type AppliedDiscount = PublicDiscount & { code: string };
export type TicketQuantities = Record<string, string>;

export function ticketSelection(
  catalog: TicketCatalog,
  quantities: TicketQuantities,
  discount?: AppliedDiscount,
) {
  let quantity = 0;
  let validCounts = true;
  let onlineTotal = 0;
  let doorTotal = 0;
  const priceClasses = discount
    ? [...catalog.priceClasses, discount.priceClass]
    : catalog.priceClasses;
  const discountedQuantity = discount ? Number(quantities[discount.priceClass.id] ?? 0) : 0;
  const discountExceeded = discount?.remaining != null && discountedQuantity > discount.remaining;
  const lines = priceClasses.flatMap(({ id, name, onlinePriceMinor, doorPriceMinor }) => {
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
    priceClasses,
    discountExceeded,
    discountCode: discountedQuantity > 0 ? discount?.code : undefined,
    valid: !discountExceeded && validCounts && quantity >= 1 && quantity <= 10,
    onlineTotal,
    doorTotal,
    quote,
  };
}
