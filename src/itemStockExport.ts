export type ItemStockExport = {
  productName: string;
  checkedAt: string;
  restockId: string | null;
  restockAt: string | null;
  restockKg: number | null;
  beforeRestockKg: number | null;
  afterRestockKg: number | null;
  recordedKg: number | null;
  soldKg: number | null;
};

const weight = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 4 });

export function kg(value: number | null) {
  return value === null ? "Not recorded" : `${weight.format(value)} kg`;
}

export function parseActualKg(input: string) {
  if (!/^(?:\d+(?:\.\d{0,4})?|\.\d{1,4})$/.test(input.trim())) return null;
  const amount = Number(input);
  return amount <= 999_999_999.9999 ? amount : null;
}

export function stockDifference(recorded: number, actual: number) {
  return (Math.round(recorded * 10_000) - Math.round(actual * 10_000)) / 10_000;
}

export function describeDifference(diff: number) {
  if (diff > 0) return `${kg(diff)} short`;
  if (diff < 0) return `${kg(-diff)} extra`;
  return "Stock matches";
}

export function sameStockReport(previous: ItemStockExport, latest: ItemStockExport) {
  return (
    previous.productName === latest.productName &&
    previous.restockId === latest.restockId &&
    previous.restockAt === latest.restockAt &&
    previous.restockKg === latest.restockKg &&
    previous.beforeRestockKg === latest.beforeRestockKg &&
    previous.afterRestockKg === latest.afterRestockKg &&
    previous.recordedKg === latest.recordedKg &&
    previous.soldKg === latest.soldKg
  );
}
