/**
 * Number formatting for amounts shown in Konto.
 *
 * Every monetary amount the UI renders is capped at two fraction digits:
 * 1.234,5678 € must read 1.234,57 €, whatever locale or fraction options the
 * caller uses. Percentages and crypto quantities are not monetary amounts and
 * keep their own precision.
 */
export const MAX_AMOUNT_FRACTION_DIGITS = 2;

/**
 * Format a number with at most two fraction digits. Additional Intl options
 * are honoured, but `maximumFractionDigits` can never exceed two.
 */
export function formatAmount(
  value: number,
  options: Intl.NumberFormatOptions = {},
  locale = 'de-DE',
): string {
  const maximumFractionDigits = Math.min(
    options.maximumFractionDigits ?? MAX_AMOUNT_FRACTION_DIGITS,
    MAX_AMOUNT_FRACTION_DIGITS,
  );
  const minimumFractionDigits = options.minimumFractionDigits == null
    ? undefined
    : Math.min(options.minimumFractionDigits, maximumFractionDigits);

  return new Intl.NumberFormat(locale, {
    ...options,
    ...(minimumFractionDigits == null ? {} : { minimumFractionDigits }),
    maximumFractionDigits,
  }).format(value);
}

/** Format a monetary amount in `currency` with at most two fraction digits. */
export function formatCurrencyAmount(
  value: number,
  currency: string,
  options: Intl.NumberFormatOptions = {},
  locale = 'de-DE',
): string {
  return formatAmount(value, { style: 'currency', currency, ...options }, locale);
}

/**
 * Format a native quantity (crypto units, shares) without losing decimals.
 * Crypto holdings can be tiny — 0.004 ETH must not read "0".
 */
export function formatQuantity(value: number, locale = 'de-DE'): string {
  return new Intl.NumberFormat(locale, { maximumSignificantDigits: 8 }).format(value);
}
