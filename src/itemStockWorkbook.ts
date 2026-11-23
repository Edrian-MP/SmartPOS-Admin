import writeExcelFile, {
  type CellObject,
  type Row,
  type SheetData,
} from "write-excel-file/universal";
import { type ItemStockReport, reportColors } from "./itemStockReport";

const { navy, muted, line, blueTint, paperTint, white } = reportColors;
const bottomRule = { bottomBorderColor: line, bottomBorderStyle: "thin" } as const;

function merged(value: string | Date, columnSpan: number, style: CellObject): Row {
  return [
    { value, columnSpan, alignVertical: "center", indent: 1, ...style },
    ...Array<null>(columnSpan - 1).fill(null),
  ];
}

function numberPattern(value: number) {
  const decimals = (Math.abs(value).toFixed(4).split(".")[1] ?? "").replace(/0+$/, "");
  return decimals ? `#,##0.${"0".repeat(decimals.length)}` : "#,##0";
}

function weightCell(value: number | null, style: CellObject): CellObject {
  return {
    value: value ?? "Not recorded",
    format: value === null ? undefined : `${numberPattern(value)} "kg"`,
    alignVertical: "center",
    ...style,
  };
}

function localExcelDate(value: string) {
  const time = new Date(value);
  // Excel dates have no timezone. Preserve the time shown in the dashboard and PDF.
  return new Date(
    Date.UTC(
      time.getFullYear(),
      time.getMonth(),
      time.getDate(),
      time.getHours(),
      time.getMinutes(),
      time.getSeconds(),
    ),
  );
}

const excelDateFormat = "mmm d, yyyy h:mm:ss AM/PM";

function differenceFormat(value: number) {
  const pattern = numberPattern(value);
  return `${pattern} "kg short";${pattern} "kg extra";"Stock matches"`;
}

function singleItemWorkbook(report: ItemStockReport) {
  const { snapshot, colors, recorded, actual, difference, restockWeights } = report;
  const totals = [
    { label: "Recorded stock", value: recorded, fill: blueTint, ink: navy },
    { label: "Actual stock on hand", value: actual, fill: blueTint, ink: navy },
    { label: "Difference", value: difference, fill: colors.fill, ink: colors.ink },
  ];
  const amountCells = totals.map(({ value, fill, ink }) =>
    weightCell(value, {
      backgroundColor: fill,
      textColor: ink,
      fontSize: 15,
      fontWeight: "bold",
      align: "center",
      height: 34,
      ...bottomRule,
    }),
  );
  amountCells[2].format = differenceFormat(difference);

  const rows: SheetData = [
    merged("SmartPOS", 3, {
      height: 22,
      backgroundColor: navy,
      textColor: "#b8d7ec",
      fontWeight: "bold",
    }),
    merged("Per-item Stock Report", 3, {
      height: 35,
      backgroundColor: navy,
      textColor: white,
      fontSize: 19,
      fontWeight: "bold",
    }),
    [{ height: 8 }],
    merged(snapshot.productName, 3, {
      height: Math.min(400, Math.max(29, 22 * Math.ceil(snapshot.productName.length / 55))),
      fontSize: 17,
      fontWeight: "bold",
      wrap: true,
      textColor: navy,
    }),
    [
      {
        value: "Stock on record as of",
        height: 21,
        textColor: muted,
        indent: 1,
        alignVertical: "center",
      },
      ...merged(localExcelDate(snapshot.checkedAt), 2, {
        format: excelDateFormat,
        textColor: muted,
      }),
    ],
    [{ height: 10 }],
    totals.map(({ label, fill, ink }) => ({
      value: label,
      height: 22,
      align: "center",
      alignVertical: "center",
      backgroundColor: fill,
      textColor: ink,
      fontWeight: "bold",
    })),
    amountCells,
    [{ height: 14 }],
    merged("Last restock", 3, {
      height: 24,
      backgroundColor: blueTint,
      textColor: navy,
      fontWeight: "bold",
      fontSize: 12,
      ...bottomRule,
    }),
    [
      ...merged("Restock date", 2, { height: 23, textColor: muted, ...bottomRule }),
      {
        value: snapshot.restockAt ? localExcelDate(snapshot.restockAt) : "Not recorded",
        format: snapshot.restockAt ? excelDateFormat : undefined,
        align: "right",
        alignVertical: "center",
        indent: 1,
        textColor: muted,
        ...bottomRule,
      },
    ],
    ...restockWeights.map(({ label, weight }, index) => {
      const backgroundColor = index % 2 === 0 ? paperTint : white;
      return [
        ...merged(label, 2, { height: 22, backgroundColor, textColor: navy, ...bottomRule }),
        weightCell(weight, {
          backgroundColor,
          align: "right",
          indent: 1,
          textColor: navy,
          ...bottomRule,
        }),
      ];
    }),
  ];

  return writeExcelFile(
    rows,
    {
      sheet: "Stock report",
      showGridLines: false,
      columns: [{ width: 27 }, { width: 27 }, { width: 31 }],
    },
    { fontFamily: "Calibri", fontSize: 11 },
  ).toBlob();
}

export function itemStockWorkbook(reports: ItemStockReport[]) {
  if (reports.length === 1) return singleItemWorkbook(reports[0]);

  const headings = [
    "Item",
    "Recorded stock",
    "Actual on hand",
    "Difference",
    "Last restock",
    "Before restock",
    "Stock added",
    "After restock",
    "Sold since restock",
    "Stock on record as of",
  ];
  const rows: SheetData = [
    merged("SmartPOS", headings.length, {
      height: 22,
      backgroundColor: navy,
      textColor: "#b8d7ec",
      fontWeight: "bold",
    }),
    merged("Per-item Stock Report", headings.length, {
      height: 33,
      backgroundColor: navy,
      textColor: white,
      fontSize: 18,
      fontWeight: "bold",
    }),
    [{ height: 9 }],
    headings.map((value) => ({
      value,
      height: 25,
      align: "center",
      alignVertical: "center",
      backgroundColor: blueTint,
      textColor: navy,
      fontWeight: "bold",
      ...bottomRule,
    })),
    ...reports.map(({ snapshot, recorded, actual, difference, colors, restockWeights }, index) => {
      const backgroundColor = index % 2 === 0 ? white : paperTint;
      const textStyle = {
        backgroundColor,
        textColor: navy,
        alignVertical: "center",
        indent: 1,
        ...bottomRule,
      } as const;
      const numberStyle = { ...textStyle, align: "right" } as const;
      const dateCell = (date: string | null): CellObject => ({
        ...numberStyle,
        value: date ? localExcelDate(date) : "Not recorded",
        format: date ? excelDateFormat : undefined,
      });
      return [
        {
          ...textStyle,
          value: snapshot.productName,
          fontWeight: "bold",
          wrap: true,
          height: Math.min(400, Math.max(26, 17 * Math.ceil(snapshot.productName.length / 24))),
        },
        weightCell(recorded, numberStyle),
        weightCell(actual, numberStyle),
        weightCell(difference, {
          ...numberStyle,
          backgroundColor: colors.fill,
          textColor: colors.ink,
          fontWeight: "bold",
          format: differenceFormat(difference),
        }),
        dateCell(snapshot.restockAt),
        ...restockWeights.map(({ weight }) => weightCell(weight, numberStyle)),
        dateCell(snapshot.checkedAt),
      ] as Row;
    }),
  ];

  return writeExcelFile(
    rows,
    {
      sheet: "Stock report",
      showGridLines: false,
      stickyRowsCount: 4,
      stickyColumnsCount: 1,
      columns: [26, 15, 16, 20, 26, 16, 13, 16, 18, 26].map((width) => ({ width })),
    },
    { fontFamily: "Calibri", fontSize: 11 },
  ).toBlob();
}
