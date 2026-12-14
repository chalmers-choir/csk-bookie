import type { Subchoir } from "~/api/generated/types.gen";

/** Subchoir names in the order the Choir website shows them. */
export const subchoirNames: Record<Subchoir, string> = {
  mk: "Manskören",
  dk: "Damkören",
  kk: "Kammarkören",
};

export const subchoirOrder = Object.keys(subchoirNames) as Subchoir[];

/** `Manskören and Kammarkören`, in the website's order whatever order the codes arrive in. */
export function formatSubchoirs(codes: readonly Subchoir[], locale: string) {
  const names = subchoirOrder.filter((code) => codes.includes(code)).map((c) => subchoirNames[c]);
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
}
