export const STORE_TIME_ZONE = "Asia/Manila";

const storeClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: STORE_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function parseRecordedTimestamp(value: string) {
  // Sale timestamps are stored as UTC values without a timezone suffix.
  const withoutOffset = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value);
  return new Date(withoutOffset ? `${value.replace(" ", "T")}Z` : value);
}

// Represent Manila's clock reading in a Date's UTC fields. Excel dates have no timezone.
export function storeWallTime(value: Date | string) {
  const instant = typeof value === "string" ? parseRecordedTimestamp(value) : value;
  const parts = Object.fromEntries(storeClock.formatToParts(instant).map(({ type, value }) => [type, value]));
  return new Date(`${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
}

export function storeDate(value: Date | string) {
  return storeWallTime(value).toISOString().slice(0, 10);
}

export function shiftCalendarDate(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function storeMidnightUtc(day: string) {
  const midnight = new Date(`${day}T00:00:00Z`);
  const offset = storeWallTime(midnight).getTime() - midnight.getTime();
  return new Date(midnight.getTime() - offset).toISOString();
}

export function storeDateRange(startDate: string, endDate: string) {
  return {
    start: storeMidnightUtc(startDate),
    endExclusive: storeMidnightUtc(shiftCalendarDate(endDate, 1)),
  };
}
