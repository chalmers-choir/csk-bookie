import type { useTranslations } from "use-intl";

export { useLocale, useTranslations } from "use-intl";

/** Translates any key of the staff catalogues, for functions outside a component. */
export type Translator = ReturnType<typeof useTranslations<never>>;

/** Words a code the contract leaves open, such as a payment status, or shows it as it is. */
export function translateCode(
  t: Translator,
  namespace: "PaymentStatus" | "HistoryReason",
  code: string,
) {
  const key = `${namespace}.${code}` as Parameters<Translator["has"]>[0];
  return t.has(key) ? t(key) : code.replaceAll("_", " ");
}
