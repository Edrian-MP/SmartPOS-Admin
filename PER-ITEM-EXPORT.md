# SmartPOS per-item export

Open **Sales History → Export**, turn on **Per item**, and select the items you need. Enter the kilos you actually have on hand for each selected item. The app compares each weight with **Recorded stock now** and shows how much is short or extra. Choose **Excel** or **PDF** to export all selected items in one file.

Excel downloads an `.xlsx` workbook with numeric weights and one row per item when you select multiple items. PDF groups the comparison and restock details by item in an A4 print layout. Choose **Save as PDF** in the browser print dialog.

The report shows the latest restock date, the kilos added, the stock before and after the restock, and the kilos sold since then. **Before restock** and **After restock** show **Not recorded** when the latest restock falls outside the available stock history. Entering a weight only affects the export. Let all registers finish syncing before you run the report.

## Supabase setup

Apply `supabase/per_item_stock_export.sql` to the SmartPOS database before publishing the frontend. It calculates the figures from the same stock baseline, adjustments, and receipt lines as `get_stock`. The report is available to authenticated users and runs with their existing permissions for products, adjustments, and receipt lines. The private stock baseline retains its existing access rules.

Run `npm ci` and `npm run dev -- --host 127.0.0.1` to test locally with your configured Supabase project. Use `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` to point the app at staging. Run `npm run build` for the original GitHub Pages deployment.

To run the disposable database and weight checks, install `@electric-sql/pglite` as a temporary test dependency with `npm install --no-save --package-lock=false @electric-sql/pglite`. Then run `node --experimental-strip-types tests/per-item-stock-export.mjs`.
