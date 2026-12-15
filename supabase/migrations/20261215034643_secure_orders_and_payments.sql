-- Privileged mutations are performed by the application's service-role client only.
-- Run after 001_schema.sql; this migration preserves existing orders and files.

alter table public.orders add column if not exists access_token_hash text;
alter table public.orders add column if not exists access_attempts integer not null default 0;
alter table public.orders add column if not exists access_locked_until timestamptz;
alter table public.orders add column if not exists razorpay_order_id text;
alter table public.orders add column if not exists payment_id text;
alter table public.orders add column if not exists payment_method text;
alter table public.orders add column if not exists otp_attempts integer not null default 0;
alter table public.orders add column if not exists otp_locked_until timestamptz;
alter table public.orders add column if not exists otp_verified_at timestamptz;
alter table public.print_hubs add column if not exists latitude double precision;
alter table public.print_hubs add column if not exists longitude double precision;

create unique index if not exists orders_provider_order_idx on public.orders(razorpay_order_id) where razorpay_order_id is not null;
create unique index if not exists orders_payment_id_idx on public.orders(payment_id) where payment_id is not null;
create index if not exists orders_phone_idx on public.orders(customer_phone,created_at desc);
create index if not exists items_pending_purge_idx on public.order_items(order_id) where is_file_purged = false;

create table if not exists public.payment_events (
  event_id text primary key,
  order_id uuid not null references public.orders(id),
  payment_id text not null,
  processed_at timestamptz not null default now()
);
create index if not exists payment_events_order_idx on public.payment_events(order_id);
create table if not exists public.request_limits (
  key text not null,
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 1,
  primary key(key,bucket)
);
create index if not exists request_limits_expiry_idx on public.request_limits(window_start);
alter table public.payment_events enable row level security;
alter table public.request_limits enable row level security;

-- The UI authenticates operators at the application API. A Supabase account
-- must not implicitly grant staff privileges or access to customer documents.
drop policy if exists "orders staff read" on public.orders;
drop policy if exists "orders staff update" on public.orders;
drop policy if exists "items staff read" on public.order_items;
drop policy if exists "items staff update" on public.order_items;
drop policy if exists "rates staff update" on public.rate_settings;
drop policy if exists "hubs staff update" on public.print_hubs;
drop policy if exists "docs staff read" on storage.objects;
drop policy if exists "docs staff write" on storage.objects;
drop policy if exists "docs staff delete" on storage.objects;
drop policy if exists "hubs public read" on public.print_hubs;
create policy "hubs public read" on public.print_hubs for select to anon,authenticated using(is_active = true);
revoke all on public.orders,public.order_items,public.payment_events,public.request_limits from anon,authenticated;
revoke insert,update,delete,truncate,references,trigger on public.print_hubs,public.rate_settings from anon,authenticated;
grant select,insert,update,delete on public.orders,public.order_items,public.payment_events,public.request_limits,public.print_hubs,public.rate_settings to service_role;
grant select on public.print_hubs,public.rate_settings to anon,authenticated;

-- Prevent legacy pg_cron jobs from deleting Storage metadata directly. The
-- protected /api/cron/purge endpoint uses Storage.remove(), which also removes bytes.
create or replace function public.purge_expired_order_files() returns integer
language sql security invoker set search_path = '' as $$ select 0; $$;
revoke all on function public.purge_expired_order_files() from public,anon,authenticated;
do $$
declare job record;
begin
  if to_regclass('cron.job') is not null then
    for job in execute 'select jobid from cron.job where jobname = ''velox-purge-15m''' loop
      execute 'select cron.unschedule($1)' using job.jobid;
    end loop;
  end if;
end $$;

-- Only validated PDF/PNG/JPEG uploads are accepted by the application.
update storage.buckets set public = false,
  allowed_mime_types = array['application/pdf','image/png','image/jpeg']
where id = 'print-documents';

create or replace function public.velox_create_order(p_order jsonb,p_items jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare new_id uuid := (p_order->>'id')::uuid; item jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Upload between one and twenty documents';
  end if;
  if (p_order->>'access_token_hash') is null or (p_order->>'access_token_hash') !~ '^[a-fA-F0-9]{64}$' then
    raise exception 'A secure order access token is required';
  end if;
  perform id from public.print_hubs where id = (p_order->>'hub_id')::uuid and is_active and store_status <> 'closed' for share;
  if not found then raise exception 'Select an available print hub'; end if;
  if (p_order->>'total_amount')::numeric not between 0 and 9999999 then raise exception 'Invalid order total'; end if;
  insert into public.orders(id,order_number,pickup_pin,access_token_hash,customer_name,customer_phone,hub_id,fulfillment_type,delivery_address,total_amount)
  values(new_id,p_order->>'order_number',p_order->>'pickup_pin',p_order->>'access_token_hash',p_order->>'customer_name',p_order->>'customer_phone',
    (p_order->>'hub_id')::uuid,p_order->>'fulfillment_type',p_order->>'delivery_address',(p_order->>'total_amount')::numeric);
  for item in select value from jsonb_array_elements(p_items) loop
    if nullif(item->>'file_storage_path','') is null then raise exception 'A document upload is missing'; end if;
    if (item->>'detected_pages')::integer not between 1 and 2000 or (item->>'billable_pages')::integer not between 1 and (item->>'detected_pages')::integer then
      raise exception 'Invalid document page count';
    end if;
    if (item->>'copies')::integer not between 1 and 100 then raise exception 'Invalid copy count'; end if;
    insert into public.order_items(id,order_id,file_name,file_storage_path,detected_pages,page_range,billable_pages,color_mode,sides,paper_type,orientation,binding,copies,item_total)
    values((item->>'id')::uuid,new_id,item->>'file_name',item->>'file_storage_path',(item->>'detected_pages')::integer,item->>'page_range',
      (item->>'billable_pages')::integer,item->>'color_mode',item->>'sides',item->>'paper_type',item->>'orientation',item->>'binding',
      (item->>'copies')::integer,(item->>'item_total')::numeric);
  end loop;
  return new_id;
end $$;

create or replace function public.velox_attach_payment_order(p_id uuid,p_provider_order_id text)
returns void language plpgsql security invoker set search_path = '' as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_id for update;
  if not found then raise exception 'Order not found'; end if;
  if o.razorpay_order_id is null and o.payment_status <> 'paid' then
    update public.orders set razorpay_order_id = p_provider_order_id where id = p_id;
  end if;
end $$;

create or replace function public.velox_confirm_payment(p_id uuid,p_provider_order_id text,p_payment_id text,p_method text,p_event_id text default null)
returns void language plpgsql security invoker set search_path = '' as $$
declare o public.orders; event public.payment_events;
begin
  if p_method not in ('razorpay','manual') or nullif(p_payment_id,'') is null then raise exception 'Invalid payment confirmation'; end if;
  select * into o from public.orders where id = p_id for update;
  if not found then raise exception 'Order not found'; end if;
  if p_method = 'razorpay' and (p_provider_order_id is null or o.razorpay_order_id is distinct from p_provider_order_id) then
    raise exception 'Payment belongs to a different order';
  end if;
  if o.payment_status = 'paid' and (o.payment_id is distinct from p_payment_id or o.payment_method is distinct from p_method) then
    raise exception 'This order already has a different confirmed payment';
  end if;
  if p_event_id is not null then
    insert into public.payment_events(event_id,order_id,payment_id) values(p_event_id,p_id,p_payment_id) on conflict(event_id) do nothing;
    select * into event from public.payment_events where event_id = p_event_id;
    if event.order_id <> p_id or event.payment_id <> p_payment_id then raise exception 'Payment event was already used'; end if;
  end if;
  if o.payment_status <> 'paid' then
    update public.orders set payment_status = 'paid',payment_ref = p_payment_id,payment_id = p_payment_id,payment_method = p_method where id = p_id;
  end if;
end $$;

create or replace function public.velox_set_order_status(p_id uuid,p_status text)
returns void language plpgsql security invoker set search_path = '' as $$
declare o public.orders; next_status text;
begin
  select * into o from public.orders where id = p_id for update;
  if not found then raise exception 'Order not found'; end if;
  if o.order_status = p_status then return; end if;
  next_status := case o.order_status when 'queued' then 'printing' when 'printing' then 'ready' when 'ready' then 'collected' else null end;
  if next_status is null or next_status <> p_status then raise exception 'Orders must progress from queued to printing to ready to collected'; end if;
  if o.payment_status <> 'paid' then raise exception 'Payment must be confirmed first'; end if;
  if p_status = 'collected' and o.otp_verified_at is null then raise exception 'Verify the customer handover code first'; end if;
  update public.orders set order_status = p_status where id = p_id;
end $$;

create or replace function public.velox_verify_handover(p_id uuid,p_code text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare o public.orders; failures integer; attempts_left integer;
begin
  select * into o from public.orders where id = p_id for update;
  if not found then return jsonb_build_object('ok',false,'reason','wrong_code','attemptsLeft',0,'message','Order not found.'); end if;
  if o.order_status = 'collected' then return jsonb_build_object('ok',false,'reason','already_collected','attemptsLeft',0,'message','This order was already collected.'); end if;
  if o.otp_locked_until > now() then return jsonb_build_object('ok',false,'reason','locked','attemptsLeft',0,'message','Too many wrong codes. Please wait for the 15-minute lockout to expire.'); end if;
  if o.otp_locked_until is not null then o.otp_attempts := 0; end if;
  if o.payment_status <> 'paid' then return jsonb_build_object('ok',false,'reason','unpaid','attemptsLeft',3-o.otp_attempts,'message','Payment must be confirmed before handover.'); end if;
  if o.order_status <> 'ready' then return jsonb_build_object('ok',false,'reason','not_ready','attemptsLeft',3-o.otp_attempts,'message','Mark the order Ready before handover.'); end if;
  if p_code !~ '^[0-9]{4}$' or p_code is distinct from trim(o.pickup_pin) then
    failures := o.otp_attempts + 1;
    attempts_left := greatest(0,3-failures);
    update public.orders set otp_attempts = failures,otp_locked_until = case when failures >= 3 then now()+interval '15 minutes' else null end where id = p_id;
    return jsonb_build_object('ok',false,'reason','wrong_code','attemptsLeft',attempts_left,'message',
      case when attempts_left = 0 then 'Code does not match. Locked for 15 minutes.' else 'Code does not match this order.' end);
  end if;
  update public.orders set otp_attempts = 0,otp_locked_until = null,otp_verified_at = now(),order_status = 'collected' where id = p_id;
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.velox_recover_order_access(p_number text,p_phone text,p_pin text,p_hash text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare o public.orders; failures integer;
begin
  if p_hash is null or p_hash !~ '^[a-fA-F0-9]{64}$' then raise exception 'Invalid access token'; end if;
  select * into o from public.orders where order_number = p_number for update;
  if not found then return null; end if;
  if o.access_locked_until > now() then return null; end if;
  if o.access_locked_until is not null then o.access_attempts := 0; end if;
  if p_phone is distinct from right(regexp_replace(o.customer_phone,'[^0-9]','','g'),10) or p_pin is distinct from trim(o.pickup_pin) then
    failures := o.access_attempts + 1;
    update public.orders set access_attempts = failures,access_locked_until = case when failures >= 5 then now()+interval '15 minutes' else null end where id = o.id;
    return null;
  end if;
  update public.orders set access_token_hash = p_hash,access_attempts = 0,access_locked_until = null where id = o.id;
  return o.id;
end $$;

create or replace function public.velox_consume_rate_limit(p_key text,p_bucket text,p_limit integer,p_window_ms integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r public.request_limits; request_time timestamptz := clock_timestamp(); window_interval interval;
begin
  if p_limit < 1 or p_window_ms < 1000 or p_window_ms > 86400000 then raise exception 'Invalid rate limit'; end if;
  window_interval := p_window_ms * interval '1 millisecond';
  delete from public.request_limits where window_start < request_time - interval '2 days';
  insert into public.request_limits(key,bucket,window_start,hits) values(p_key,p_bucket,request_time,1)
    on conflict(key,bucket) do update set
      window_start = case when request_limits.window_start + window_interval <= request_time then request_time else request_limits.window_start end,
      hits = case when request_limits.window_start + window_interval <= request_time then 1 else request_limits.hits + 1 end
    returning * into r;
  return jsonb_build_object('allowed',r.hits <= p_limit,'retryAfter',
    case when r.hits <= p_limit then 0 else greatest(1,ceil(extract(epoch from (r.window_start + window_interval - request_time)))::integer) end);
end $$;

create or replace function public.velox_schema_version() returns integer
language sql stable security invoker set search_path = '' as $$ select 2; $$;

-- PostgreSQL grants new functions to PUBLIC by default. None of these RPCs is a customer API.
revoke all on function public.velox_create_order(jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.velox_attach_payment_order(uuid,text) from public,anon,authenticated;
revoke all on function public.velox_confirm_payment(uuid,text,text,text,text) from public,anon,authenticated;
revoke all on function public.velox_set_order_status(uuid,text) from public,anon,authenticated;
revoke all on function public.velox_verify_handover(uuid,text) from public,anon,authenticated;
revoke all on function public.velox_recover_order_access(text,text,text,text) from public,anon,authenticated;
revoke all on function public.velox_consume_rate_limit(text,text,integer,integer) from public,anon,authenticated;
revoke all on function public.velox_schema_version() from public,anon,authenticated;
grant execute on function public.velox_create_order(jsonb,jsonb),public.velox_attach_payment_order(uuid,text),
  public.velox_confirm_payment(uuid,text,text,text,text),public.velox_set_order_status(uuid,text),
  public.velox_verify_handover(uuid,text),public.velox_recover_order_access(text,text,text,text),
  public.velox_consume_rate_limit(text,text,integer,integer),public.velox_schema_version() to service_role;
