import { describeDifference, type ItemStockExport, kg, stockDifference } from "./itemStockExport";
import { STORE_TIME_ZONE } from "./storeTime";

export const reportColors = {
  navy: "#25384a",
  muted: "#546579",
  line: "#dce4eb",
  blueTint: "#eef5fa",
  paperTint: "#f7f9fc",
  white: "#ffffff",
};

const resultColors = {
  shortage: { ink: "#9f3532", fill: "#fdf0ee" },
  excess: { ink: "#805410", fill: "#fff5e3" },
  matched: { ink: "#216646", fill: "#edf7f0" },
};

const dateTime = new Intl.DateTimeFormat("en-PH", {
  timeZone: STORE_TIME_ZONE,
  dateStyle: "medium",
  timeStyle: "medium",
});

export function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function createItemStockReport(snapshot: ItemStockExport, actual: number) {
  if (snapshot.recordedKg === null) throw new Error("Recorded stock is unavailable.");
  const difference = stockDifference(snapshot.recordedKg, actual);
  const tone = difference > 0 ? "shortage" : difference < 0 ? "excess" : "matched";
  return {
    snapshot,
    actual,
    recorded: snapshot.recordedKg,
    difference,
    result: describeDifference(difference),
    colors: resultColors[tone],
    restockWeights: [
      { label: "Stock before restock", weight: snapshot.beforeRestockKg },
      { label: "Stock added", weight: snapshot.restockKg },
      { label: "Stock after restock", weight: snapshot.afterRestockKg },
      { label: "Sold since restock", weight: snapshot.soldKg },
    ],
  };
}

export type ItemStockReport = ReturnType<typeof createItemStockReport>;

const printStyles = `
  @page { size: A4 portrait; margin: 16mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 38px 16px;
    background: ${reportColors.paperTint};
    color: ${reportColors.navy};
    font-family: "Segoe UI", Arial, sans-serif;
  }
  .report {
    max-width: 680px;
    margin: 0 auto;
    background: white;
    border: 1px solid ${reportColors.line};
    border-radius: 12px;
    overflow: hidden;
    box-shadow: 0 8px 28px #25384a10;
  }
  header { padding: 24px 26px; background: ${reportColors.navy}; color: white; }
  .brand { margin-bottom: 5px; font-size: 13px; font-weight: 700; color: #b8d7ec; }
  h1 { margin: 0; font-size: 27px; line-height: 1.2; }
  .body { padding: 23px 26px 26px; }
  .report-item + .report-item {
    margin-top: 22px;
    padding-top: 18px;
    border-top: 2px solid ${reportColors.line};
  }
  .meta { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: end; gap: 10px 16px; }
  .meta h2 { font-size: 23px; margin: 0; overflow-wrap: anywhere; min-width: 0; }
  .timestamp { margin: 0; color: ${reportColors.muted}; font-size: 12px; line-height: 1.5; }
  .timestamp time { display: block; font-weight: 600; color: ${reportColors.navy}; }
  .totals {
    margin: 16px 0 23px;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 9px;
  }
  .totals div { background: ${reportColors.blueTint}; padding: 11px; border: 1px solid ${reportColors.line}; border-radius: 7px; }
  .totals .outcome { background: var(--result-fill); color: var(--result-ink); }
  .totals dt { font-size: 12px; font-weight: 600; line-height: 1.4; }
  .totals dd { margin: 4px 0 0; font-size: 19px; font-weight: 750; overflow-wrap: anywhere; }
  .restock-heading {
    display: flex;
    flex-wrap: wrap;
    gap: 3px 12px;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 8px;
  }
  .restock-heading h2 { margin: 0; font-size: 16px; }
  .restock-heading p { margin: 0; font-size: 12px; color: ${reportColors.muted}; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border-bottom: 1px solid ${reportColors.line}; padding: 9px 10px; }
  th { text-align: left; font-weight: 600; }
  td { text-align: right; }
  tr:nth-child(odd) { background: ${reportColors.paperTint}; }
  .totals dd, td { font-variant-numeric: tabular-nums; }
  .report-item, .totals, tr { break-inside: avoid; }
  @media screen and (max-width: 460px) {
    body { padding: 14px 10px; }
    header, .body { padding: 16px; }
    .totals { gap: 5px; }
    .totals div { padding: 7px; }
    .totals dd { font-size: 16px; }
  }
  @media print {
    body { padding: 0; background: white; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .report { border-radius: 0; border: 0; max-width: none; box-shadow: none; overflow: visible; }
    header, .body { padding: 18px; }
  }
`;

function renderStockItem(report: ItemStockReport, index: number) {
  const { snapshot, colors, actual, recorded, result, restockWeights } = report;
  const details = restockWeights
    .map(
      ({ label, weight }) =>
        `<tr><th scope="row">${label}</th><td>${escapeHtml(kg(weight))}</td></tr>`,
    )
    .join("");
  const restockDate = snapshot.restockAt
    ? dateTime.format(new Date(snapshot.restockAt))
    : "Not recorded";

  const restockLabel = `restock-heading-${index}`;
  return `<section class="report-item" style="--result-fill:${colors.fill};--result-ink:${colors.ink}">
        <div class="meta"><h2>${escapeHtml(snapshot.productName)}</h2>
          <p class="timestamp">Stock on record as of
            <time datetime="${escapeHtml(snapshot.checkedAt)}">${escapeHtml(dateTime.format(new Date(snapshot.checkedAt)))}</time>
          </p>
        </div>
        <dl class="totals">
          <div><dt>Recorded stock</dt><dd>${escapeHtml(kg(recorded))}</dd></div>
          <div><dt>Actual stock on hand</dt><dd>${escapeHtml(kg(actual))}</dd></div>
          <div class="outcome"><dt>Difference</dt><dd>${escapeHtml(result)}</dd></div>
        </dl>
        <section aria-labelledby="${restockLabel}">
          <div class="restock-heading"><h2 id="${restockLabel}">Last restock</h2><p>${escapeHtml(restockDate)}</p></div>
          <table aria-labelledby="${restockLabel}"><tbody>${details}</tbody></table>
        </section>
      </section>`;
}

export function itemStockPdfMarkup(reports: ItemStockReport[]) {
  const title = `SmartPOS Stock Report - ${reports.length === 1 ? reports[0].snapshot.productName : `${reports.length} items`}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title><style>${printStyles}</style></head><body>
    <main class="report">
      <header><div class="brand">SmartPOS</div><h1>Per-item Stock Report</h1></header>
      <div class="body">${reports.map(renderStockItem).join("")}</div>
    </main></body></html>`;
}
