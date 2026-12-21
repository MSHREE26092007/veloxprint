-- Only the operator-authorized test route calls this service-role function.
-- Customer checkout retains its original availability check.
CREATE OR REPLACE FUNCTION public.velox_create_test_order(p_order jsonb, p_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $function$
declare
  new_id uuid := (p_order->>'id')::uuid;
  item jsonb := p_items->0;
  item_id uuid := (item->>'id')::uuid;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) <> 1 then
    raise exception 'Upload one test PDF';
  end if;
  if new_id is null or item_id is null
    or coalesce(p_order->>'access_token_hash','') !~ '^[a-f0-9]{64}$'
    or coalesce(p_order->>'order_number','') !~ '^VP-TEST-[0-9]{8}$'
    or coalesce(p_order->>'pickup_pin','') !~ '^[0-9]{4}$'
    or p_order->>'fulfillment_type' is distinct from 'pickup' then
    raise exception 'Invalid test checkout';
  end if;
  if (item->>'order_id')::uuid is distinct from new_id
    or not starts_with(coalesce(item->>'file_storage_path',''), new_id::text || '/' || item_id::text || '-')
    or coalesce(item->>'file_name','') !~* '[.]pdf$'
    or coalesce((item->>'detected_pages')::integer,0) not between 1 and 2000
    or coalesce((item->>'billable_pages')::integer,0) not between 1 and (item->>'detected_pages')::integer
    or coalesce((item->>'copies')::integer,0) not between 1 and 100 then
    raise exception 'Invalid test PDF';
  end if;

  perform id from public.print_hubs where id = (p_order->>'hub_id')::uuid
    and is_active is false and store_status = 'closed'
    and trim(name) not in ('Campus Gate Hub','Central Library Kiosk','Market Square Express') for share;
  if not found then raise exception 'Private tests require a hidden, closed shop'; end if;

  -- A zero-value bill satisfies the paid-queue guard without any provider transaction.
  insert into public.orders(id,order_number,pickup_pin,access_token_hash,customer_name,customer_phone,hub_id,
    fulfillment_type,total_amount,payment_status,payment_ref,order_status)
  values(new_id,p_order->>'order_number',p_order->>'pickup_pin',p_order->>'access_token_hash',
    'ADMIN TEST - DO NOT PRINT','N/A',(p_order->>'hub_id')::uuid,'pickup',0,'paid',
    'TEST ONLY - zero value, no payment taken','queued');
  insert into public.order_items(id,order_id,file_name,file_storage_path,detected_pages,page_range,billable_pages,
    color_mode,sides,paper_type,orientation,binding,copies,item_total)
  values(item_id,new_id,item->>'file_name',item->>'file_storage_path',(item->>'detected_pages')::integer,
    item->>'page_range',(item->>'billable_pages')::integer,item->>'color_mode',item->>'sides',item->>'paper_type',
    item->>'orientation',item->>'binding',(item->>'copies')::integer,0);
  return new_id;
end $function$;
REVOKE ALL ON FUNCTION public.velox_create_test_order(jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.velox_create_test_order(jsonb,jsonb) TO service_role;
