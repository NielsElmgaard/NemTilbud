const DANISH_TIME_ZONE = "Europe/Copenhagen";

export function formatDanishPrice(price: number): string {
  const isWhole = Math.abs(price - Math.round(price)) < 0.0001;
  const formatted = price.toLocaleString("da-DK", {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${formatted} kr.`;
}

export function formatValidityWindow(validFrom: string, validTo: string): string {
  const fromDate = new Date(validFrom);
  const toDate = new Date(validTo);
  const fmt = new Intl.DateTimeFormat("da-DK", {
    day: "numeric",
    month: "short",
    timeZone: DANISH_TIME_ZONE,
  });
  return `${fmt.format(fromDate)} – ${fmt.format(toDate)}`;
}

export function formatSyncTimestamp(iso: string | null): string {
  if (!iso) {
    return "Aldrig opdateret";
  }
  const date = new Date(iso);
  const fmt = new Intl.DateTimeFormat("da-DK", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: DANISH_TIME_ZONE,
  });
  return fmt.format(date);
}
