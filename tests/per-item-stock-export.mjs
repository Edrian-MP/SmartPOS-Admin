import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  describeDifference,
  parseActualKg,
  sameStockReport,
  stockDifference,
} from "../src/itemStockExport.ts";
import {
  parseRecordedTimestamp,
  shiftCalendarDate,
  storeDate,
  storeDateRange,
  storeWallTime,
} from "../src/storeTime.ts";

const db = new PGlite();
const migration = await readFile(
  new URL("../supabase/per_item_stock_export.sql", import.meta.url),
  "utf8",
);
const readReport = async (id) =>
  (await db.query("select public.get_per_item_stock_export($1) as report", [id])).rows[0].report;

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create table public.products (
      id integer primary key, name text, deleted boolean not null default false
    );
    create table public.stock_baseline (
      product_name text primary key, qty numeric not null, as_of timestamptz not null
    );
    alter table public.stock_baseline enable row level security;
    create table public.inventory_adjustments (
      id bigserial primary key, product_name text not null, quantity numeric not null,
      adjustment_type text not null, timestamp timestamptz not null
    );
    create table public.owner_receipt_lines (sale_time timestamp, product_name text, weight numeric);
    create function public.get_stock(p_name text) returns numeric language sql stable security definer
    set search_path = public as $$
      select b.qty
        + coalesce((select sum(a.quantity) from public.inventory_adjustments a
          where a.product_name = p_name and a.timestamp > b.as_of), 0)
        - coalesce((select sum(s.weight) from public.owner_receipt_lines s
          where s.product_name = p_name and (s.sale_time at time zone 'UTC') > b.as_of), 0)
      from public.stock_baseline b where b.product_name = p_name
    $$;
    grant select on public.products, public.stock_baseline, public.inventory_adjustments,
      public.owner_receipt_lines to authenticated;
    insert into public.products values (1, 'Cabbage', false), (2, 'Onion', false), (3, 'Tomato', false);
    insert into public.stock_baseline values
      ('Cabbage', 100, '2020-01-01T00:00:00Z'), ('Onion', 30, '2020-01-01T00:00:00Z');
    insert into public.inventory_adjustments (product_name, quantity, adjustment_type, timestamp) values
      ('Onion', 20, 'Restock', '2019-12-31T00:00:00Z'),
      ('Cabbage', -2, 'Spoilage', '2020-01-02T00:00:00Z'),
      ('Cabbage', 50, 'Restock', '2020-01-02T00:00:00Z'),
      ('Cabbage', -3, 'Spoilage', '2020-01-02T00:00:00Z');
    insert into public.owner_receipt_lines values
      ('2020-01-01 00:00:00', 'Cabbage', 40),
      ('2020-01-01 12:00:00', 'Cabbage', 73),
      ('2020-01-02 00:00:00', 'Cabbage', 10),
      ('2020-01-03 00:00:00', 'Cabbage', 40);
  `);
  await db.exec(migration);
  await db.exec(migration);

  await db.exec("set role anon");
  await assert.rejects(readReport("1"), /permission denied/);
  await db.exec("set role authenticated");
  await db.exec("set timezone = 'Asia/Manila'");
  const cabbage = await readReport("1");
  assert.equal(cabbage.productName, "Cabbage");
  assert.deepEqual(
    [
      cabbage.beforeRestockKg,
      cabbage.restockKg,
      cabbage.afterRestockKg,
      cabbage.recordedKg,
      cabbage.soldKg,
    ],
    [25, 50, 75, 22, 50],
  );
  assert.equal(new Date(cabbage.restockAt).toISOString(), "2020-01-02T00:00:00.000Z");
  const onion = await readReport("2");
  assert.deepEqual(
    [onion.restockKg, onion.beforeRestockKg, onion.afterRestockKg, onion.recordedKg],
    [20, null, null, 30],
  );
  assert.deepEqual(
    [(await readReport("3")).restockAt, (await readReport("3")).recordedKg],
    [null, null],
  );
  assert.deepEqual((await db.query("select qty from public.stock_baseline")).rows, []);

  assert.equal(parseActualKg("0"), 0);
  assert.equal(parseActualKg("10.1259"), 10.1259);
  for (const invalid of ["", "-1", "1e4", "1.12345", "Infinity"]) {
    assert.equal(parseActualKg(invalid), null, invalid);
  }
  assert.equal(describeDifference(stockDifference(cabbage.recordedKg, 10)), "12 kg short");
  assert.equal(describeDifference(stockDifference(25, 25.0001)), "0.0001 kg extra");
  assert.equal(describeDifference(stockDifference(25, 25)), "Stock matches");
  assert.equal(sameStockReport(cabbage, { ...cabbage, checkedAt: "later" }), true);
  assert.equal(sameStockReport(cabbage, { ...cabbage, recordedKg: 20 }), false);

  // Nov 24 starts while the UTC calendar still says Nov 23.
  assert.equal(storeDate("2026-11-23T15:59:59.999Z"), "2026-11-23");
  assert.equal(storeDate("2026-11-23T16:00:00Z"), "2026-11-24");
  assert.equal(storeDate("2026-11-23T16:15:30+00:00"), "2026-11-24");
  assert.equal(parseRecordedTimestamp("2026-11-23T16:15:30.123456").toISOString(), "2026-11-23T16:15:30.123Z");
  assert.equal(storeWallTime("2026-11-23T16:15:30Z").toISOString(), "2026-11-24T00:15:30.000Z");
  assert.equal(shiftCalendarDate("2027-01-01", -30), "2026-12-02");
  assert.deepEqual(storeDateRange("2026-12-31", "2026-12-31"), {
    start: "2026-12-30T16:00:00.000Z",
    endExclusive: "2026-12-31T16:00:00.000Z",
  });
  const { start, endExclusive } = storeDateRange("2026-11-24", "2026-11-24");
  const edgeTimes = await db.query(`
    with events (event, recorded_at) as (values
      ('1 before', '2026-11-23T15:59:59.999Z'::timestamptz),
      ('2 first', '2026-11-23T16:00:00Z'::timestamptz),
      ('3 last', '2026-11-24T15:59:59.999Z'::timestamptz),
      ('4 after', '2026-11-24T16:00:00Z'::timestamptz)
    )
    select
      array_agg(event order by event) filter (
        where recorded_at at time zone 'UTC' >= $1::timestamp
          and recorded_at at time zone 'UTC' < $2::timestamp
      ) sales,
      array_agg(event order by event) filter (
        where recorded_at >= $3::timestamptz and recorded_at < $4::timestamptz
      ) adjustments
    from events
  `, [start.slice(0, -1), endExclusive.slice(0, -1), start, endExclusive]);
  assert.deepEqual(edgeTimes.rows, [
    { sales: ["2 first", "3 last"], adjustments: ["2 first", "3 last"] },
  ]);
  console.log(
    "Passed migration, historical and baseline limits, role access, weight comparisons, and Manila date boundaries.",
  );
} catch (error) {
  console.error(error.message, error.where ?? "", error.internalQuery ?? "");
  process.exitCode = 1;
} finally {
  await db.close();
}
