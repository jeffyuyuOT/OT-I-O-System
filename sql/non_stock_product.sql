-- ============================================================
-- 非庫存商品(商品編輯的「非庫存商品」勾選,products JSON 裡的 nonStock: true)
-- 系統接單、別處出貨的商品不管理庫存量 → 伺服器端的庫存檢查要跳過它們:
--   confirm_order / verify_order / adjust_order_item_qty
-- 出貨紀錄(transactions)照常寫入,只是不因庫存不足而擋下;product_stock 仍會照扣(可能變負數,畫面不顯示)。
-- 批量商品(有 parentId)跟著主商品的 nonStock 一起算。
-- 在 Supabase SQL Editor 執行(test 與 production 各一次)。可重複執行。
-- ============================================================

create or replace function public.is_nonstock_product(p_product_id text)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_list jsonb;
  v_self jsonb;
  v_parent jsonb;
begin
  select value::jsonb into v_list from public.app_data where key = 'products';
  if v_list is null or jsonb_typeof(v_list) <> 'array' then return false; end if;
  select e.val into v_self from jsonb_array_elements(v_list) as e(val) where e.val->>'id' = p_product_id limit 1;
  if v_self is null then return false; end if;
  if coalesce((v_self->>'nonStock')::boolean, false) then return true; end if;
  if coalesce(v_self->>'parentId', '') <> '' then
    select e.val into v_parent from jsonb_array_elements(v_list) as e(val) where e.val->>'id' = v_self->>'parentId' limit 1;
    return coalesce((v_parent->>'nonStock')::boolean, false);
  end if;
  return false;
exception when others then
  return false;
end;
$$;

-- ---- verify_order:非庫存商品不檢查庫存(照扣、沒有 product_stock 那一列就建立) ----
create or replace function public.verify_order(p_order_id text, p_items jsonb, p_order_payload jsonb, p_date date, p_party_name text, p_note text)
returns void
language plpgsql
security definer
as $function$
declare
  v_item jsonb;
  v_product_id text;
  v_tx_id text;
  v_qty numeric;
  v_available numeric;
  v_failures jsonb := '[]'::jsonb;
begin
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'no_items_to_verify';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_product_id := v_item->>'productId';
    v_qty := (v_item->>'qty')::numeric;

    select stock into v_available from product_stock where product_id = v_product_id for update;
    if v_available is null then
      v_available := 0;
    end if;

    if v_available < v_qty and not public.is_nonstock_product(v_product_id) then
      v_failures := v_failures || jsonb_build_object(
        'productId', v_product_id,
        'requested', v_qty,
        'available', v_available
      );
    end if;
  end loop;

  if jsonb_array_length(v_failures) > 0 then
    raise exception 'insufficient_stock:%', v_failures::text;
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_product_id := v_item->>'productId';
    v_tx_id := v_item->>'txId';
    v_qty := (v_item->>'qty')::numeric;

    if public.is_nonstock_product(v_product_id) then
      insert into product_stock (product_id, stock, updated_at) values (v_product_id, -v_qty, now())
      on conflict (product_id) do update set stock = product_stock.stock - v_qty, updated_at = now();
    else
      update product_stock set stock = stock - v_qty where product_id = v_product_id;
    end if;

    insert into transactions (id, product_id, type, qty, date, party, note, system, order_id)
    values (v_tx_id, v_product_id, 'out', v_qty, p_date, p_party_name, p_note, true, p_order_id);
  end loop;

  update orders set payload = p_order_payload, updated_at = now() where id = p_order_id;

  if not found then
    raise exception 'order_not_found:%', p_order_id;
  end if;
end;
$function$;

-- ---- adjust_order_item_qty:非庫存商品加量時不檢查庫存 ----
create or replace function public.adjust_order_item_qty(p_order_id text, p_product_id text, p_new_qty numeric, p_tx_id text, p_date date, p_note text)
returns table(new_stock numeric, new_payload jsonb)
language plpgsql
security definer
as $function$
declare
  v_payload jsonb;
  v_party_name text;
  v_items jsonb;
  v_idx int;
  v_old_qty numeric;
  v_qty_delta numeric;
  v_stock_delta numeric;
  v_available numeric;
  v_new_stock numeric;
  v_tx_type text;
  i int;
  elem jsonb;
begin
  select payload into v_payload from public.orders where id = p_order_id for update;
  if v_payload is null then
    raise exception 'order_not_found';
  end if;

  v_items := v_payload->'items';
  v_party_name := v_payload->>'partyName';

  v_idx := null;
  for i in 0 .. jsonb_array_length(v_items) - 1 loop
    elem := v_items->i;
    if (elem->>'productId') = p_product_id and coalesce((elem->>'deleted')::boolean, false) = false then
      v_idx := i;
      v_old_qty := (elem->>'qty')::numeric;
      exit;
    end if;
  end loop;

  if v_idx is null then
    raise exception 'item_not_found';
  end if;

  v_qty_delta := p_new_qty - v_old_qty;
  if v_qty_delta = 0 then
    select stock into v_new_stock from public.product_stock where product_id = p_product_id;
    return query select v_new_stock, v_payload;
    return;
  end if;

  v_stock_delta := -v_qty_delta;

  if v_stock_delta < 0 and not public.is_nonstock_product(p_product_id) then
    update public.product_stock
      set stock = stock + v_stock_delta, updated_at = now()
      where product_id = p_product_id and stock >= -v_stock_delta
      returning stock into v_new_stock;
    if not found then
      select stock into v_available from public.product_stock where product_id = p_product_id;
      raise exception 'insufficient_stock:%', jsonb_build_array(
        jsonb_build_object('productId', p_product_id, 'requested', -v_stock_delta, 'available', coalesce(v_available, 0))
      )::text;
    end if;
  else
    insert into public.product_stock (product_id, stock, updated_at)
    values (p_product_id, v_stock_delta, now())
    on conflict (product_id) do update
      set stock = public.product_stock.stock + excluded.stock, updated_at = now()
    returning stock into v_new_stock;
  end if;

  v_tx_type := case when v_qty_delta > 0 then 'out' else 'restock' end;

  insert into public.transactions (id, product_id, type, qty, date, party, note, system, order_id)
  values (p_tx_id, p_product_id, v_tx_type, abs(v_qty_delta), p_date, v_party_name, coalesce(p_note, ''), true, p_order_id);

  v_items := jsonb_set(v_items, array[v_idx::text, 'qty'], to_jsonb(p_new_qty));
  v_payload := jsonb_set(v_payload, '{items}', v_items);

  update public.orders set payload = v_payload, updated_at = now() where id = p_order_id;

  return query select v_new_stock, v_payload;
end;
$function$;

-- ---- confirm_order:非庫存商品下單時不檢查庫存 ----
create or replace function public.confirm_order(p_order_id text, p_party_id text, p_items jsonb, p_order_payload jsonb, p_date date, p_party_name text, p_note text)
returns table(order_no text)
language plpgsql
security definer
as $function$
declare
  item jsonb;
  v_product_id text;
  v_qty numeric;
  v_available numeric;
  v_failures jsonb := '[]'::jsonb;
  v_order_no text;
begin
  for item in select * from jsonb_array_elements(p_items)
  loop
    v_product_id := item->>'productId';
    v_qty := (item->>'qty')::numeric;

    if public.is_nonstock_product(v_product_id) then
      insert into public.product_stock (product_id, stock, updated_at) values (v_product_id, -v_qty, now())
      on conflict (product_id) do update set stock = public.product_stock.stock - v_qty, updated_at = now();
    else
      update public.product_stock
        set stock = stock - v_qty, updated_at = now()
        where product_id = v_product_id and stock >= v_qty
        returning stock into v_available;

      if not found then
        select stock into v_available from public.product_stock where product_id = v_product_id;
        v_failures := v_failures || jsonb_build_object(
          'productId', v_product_id,
          'requested', v_qty,
          'available', coalesce(v_available, 0)
        );
      end if;
    end if;
  end loop;

  if jsonb_array_length(v_failures) > 0 then
    raise exception 'insufficient_stock:%', v_failures::text;
  end if;

  v_order_no := '#' || lpad(nextval('public.order_no_seq')::text, 6, '0');

  insert into public.transactions (id, product_id, type, qty, date, party, note, system, order_id)
  select
    elem->>'txId',
    elem->>'productId',
    'out',
    (elem->>'qty')::numeric,
    p_date,
    p_party_name,
    v_order_no || case when p_note is not null and p_note <> '' then '、' || p_note else '' end,
    true,
    p_order_id
  from jsonb_array_elements(p_items) as elem;

  insert into public.orders (id, party_id, payload, updated_at)
  values (p_order_id, p_party_id, jsonb_set(p_order_payload, '{orderNo}', to_jsonb(v_order_no)), now());

  return query select v_order_no;
end;
$function$;
