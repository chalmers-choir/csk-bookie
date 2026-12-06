export const ordinaryClassId = "11111111-1111-4111-8111-111111111111";

export function ordinaryPrice(onlinePriceMinor = 12500) {
  return { id: ordinaryClassId, name: "Ordinary", onlinePriceMinor, doorPriceMinor: null };
}

export function ordinaryLine(quantity = 1, unitPriceMinor = 12500) {
  return { classId: ordinaryClassId, name: "Ordinary", quantity, unitPriceMinor };
}

export function ordinaryQuote(quantity = 1, unitPriceMinor = 12500, currency = "SEK") {
  return { lines: [ordinaryLine(quantity, unitPriceMinor)], currency };
}
