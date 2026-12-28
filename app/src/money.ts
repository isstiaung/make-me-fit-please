/** An amount in the person's own currency, such as "₹1,500" or "$20". */
export function money(amount: number, currency = "USD"): string {
  try {
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${amount.toLocaleString()} ${currency}`;
  }
}

/** A first guess at the currency from the phone's time zone; it is changed in Settings, About you. */
export function currencyFor(zone: string): string {
  if (zone === "Asia/Kolkata" || zone === "Asia/Calcutta") return "INR";
  if (zone === "Europe/London") return "GBP";
  if (/^Europe\/(Berlin|Paris|Madrid|Rome|Amsterdam|Brussels|Vienna|Dublin|Lisbon|Helsinki|Athens)$/.test(zone)) return "EUR";
  if (zone.startsWith("Australia/")) return "AUD";
  if (/^America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax)$/.test(zone)) return "CAD";
  if (zone === "Asia/Singapore") return "SGD";
  if (zone === "Asia/Tokyo") return "JPY";
  return "USD";
}
