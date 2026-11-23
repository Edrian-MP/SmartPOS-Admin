-- Read-only report over the existing SmartPOS stock ledger.
begin;

create schema if not exists smartpos_stock_export;
revoke all on schema smartpos_stock_export from public, anon, authenticated;
grant usage on schema smartpos_stock_export to authenticated;

-- Keep stock_baseline private. The report only needs to know whether its
-- selected restock is covered by the same baseline that get_stock uses.
create or replace function smartpos_stock_export.restock_is_after_baseline(p_restock_id bigint)
returns boolean language sql stable security definer
set search_path = pg_catalog as $$
  select exists (
    select 1 from public.inventory_adjustments a
    join public.stock_baseline b on b.product_name = a.product_name
    join public.products p on p.name = a.product_name and p.deleted is false
    where a.id = p_restock_id
      and lower(btrim(a.adjustment_type)) = 'restock'
      and a.quantity > 0
      and a."timestamp" > b.as_of
  );
$$;

create or replace function public.get_per_item_stock_export(p_product_id text)
returns jsonb language plpgsql stable security invoker
set search_path = pg_catalog as $$
declare
  item_name text;
  restock record;
  recorded numeric;
  before_restock numeric;
  adjustments_from_restock numeric;
  sales_from_restock numeric;
  sold numeric;
  checked_at timestamptz := statement_timestamp();
begin
  select p.name into item_name from public.products p
    where p.id::text = p_product_id and p.deleted is false;
  if item_name is null then
    raise exception 'Choose an active item.';
  end if;
  if (select count(*) from public.products p where p.deleted is false and p.name = item_name) <> 1 then
    raise exception 'This item shares its name with another product. Check the product names first.';
  end if;

  select public.get_stock(p_name => item_name) into recorded;
  if recorded::text in ('NaN', 'Infinity', '-Infinity') then recorded := null; end if;

  -- The existing stock ledger uses exact product names and UTC receipt times.
  select a.id, a.quantity, a."timestamp" as occurred_at
  into restock
  from public.inventory_adjustments a
  where a.product_name = item_name
    and lower(btrim(a.adjustment_type)) = 'restock'
    and a.quantity > 0
    and a.quantity::text not in ('NaN', 'Infinity', '-Infinity')
    and isfinite(a."timestamp")
    and a."timestamp" <= checked_at
  order by a."timestamp" desc, a.id desc
  limit 1;

  if restock.id is not null then
    select coalesce(sum(s.weight), 0),
      coalesce(sum(s.weight) filter (where s.sale_time <= checked_at at time zone 'UTC'), 0)
    into sales_from_restock, sold
    from public.owner_receipt_lines s
    where s.product_name = item_name and s.sale_time >= restock.occurred_at at time zone 'UTC';

    if recorded is not null and smartpos_stock_export.restock_is_after_baseline(restock.id) then
      -- Reverse the same signed movements get_stock counted from this restock
      -- onward. For adjustments at the same instant, use the ledger's IDs.
      select sum(a.quantity) into adjustments_from_restock
      from public.inventory_adjustments a
      where a.product_name = item_name and (a."timestamp", a.id) >= (restock.occurred_at, restock.id);

      before_restock := recorded - adjustments_from_restock + sales_from_restock;
    end if;

    if sold::text in ('NaN', 'Infinity', '-Infinity') then sold := null; end if;
  end if;

  return jsonb_build_object(
    'productName', item_name, 'checkedAt', checked_at,
    'restockId', restock.id::text,
    'restockAt', restock.occurred_at, 'restockKg', restock.quantity,
    'beforeRestockKg', before_restock, 'afterRestockKg', before_restock + restock.quantity,
    'recordedKg', recorded, 'soldKg', sold
  );
end;
$$;

revoke execute on function smartpos_stock_export.restock_is_after_baseline(bigint) from public, anon, authenticated;
grant execute on function smartpos_stock_export.restock_is_after_baseline(bigint) to authenticated;
revoke execute on function public.get_per_item_stock_export(text) from public, anon, authenticated;
grant execute on function public.get_per_item_stock_export(text) to authenticated;

notify pgrst, 'reload schema';
commit;
