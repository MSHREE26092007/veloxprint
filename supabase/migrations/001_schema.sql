-- VeloxPrint â€” Supabase schema (Postgres + RLS + private storage + realtime)
-- Run in Supabase SQL Editor or `supabase db push`.
-- Mirrors src/types/print.ts exactly. The app auto-switches to Supabase as
-- soon as NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY are set.

create extension if not exists pgcrypto;

-- â”€â”€ print_hubs â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
create table if not exists public.print_hubs (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  address       text not null default '',
  is_active     boolean not null default true,
  store_status  text not null default 'open' check (store_status in ('open','busy','closed')),
  avg_wait_mins int not null default 10,
  latitude      double precision,
  longitude     double precision,
  created_at    timestamptz not null default now()
);

-- â”€â”€ orders â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
create table if not exists public.orders (
  id                uuid primary key default gen_random_uuid(),
  order_number      text not null unique,              -- VLX-48291, generated server-side
  pickup_pin        char(4) not null,                  -- 4-digit handover PIN
  customer_name     text not null,
  customer_phone    text not null,
  hub_id            uuid references public.print_hubs(id) on delete set null,
  fulfillment_type  text not null default 'pickup' check (fulfillment_type in ('pickup','delivery')),
  delivery_address  text,
  total_amount      numeric(10,2) not null default 0,  -- server-recomputed, never trusted from client
  payment_status    text not null default 'pending' check (payment_status in ('pending','paid')),
  payment_ref       text,
  order_status      text not null default 'queued' check (order_status in ('queued','printing','ready','collected')),
  otp_attempts      int not null default 0,              -- failed handover-code tries
  otp_locked_until  timestamptz,                        -- lockout after 3 wrong tries (15 min)
  otp_verified_at   timestamptz,                        -- set when the customer's code verified
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- â”€â”€ order_items â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
create table if not exists public.order_items (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references public.orders(id) on delete cascade,
  file_name         text not null,
  file_storage_path text,                                -- path in `print-documents` (null once purged)
  detected_pages    int not null default 1,
  page_range        text not null default 'all',
  billable_pages    int not null default 1,
  color_mode        text not null default 'bw' check (color_mode in ('bw','color')),
  sides             text not null default 'single' check (sides in ('single','double')),
  paper_type        text not null default 'A4-75' check (paper_type in ('A4-75','A4-100','A3','glossy')),
  orientation       text not null default 'auto' check (orientation in ('portrait','landscape','auto')),
  binding           text not null default 'loose' check (binding in ('loose','staple','spiral','soft','lamination')),
  copies            int not null default 1 check (copies between 1 and 100),
  item_total        numeric(10,2) not null default 0,
  is_file_purged    boolean not null default false,
  created_at        timestamptz not null default now()
);

create index if not exists orders_status_idx on public.orders (order_status, created_at desc);
create index if not exists orders_number_idx on public.orders (order_number);
create index if not exists order_items_order_idx on public.order_items (order_id);

-- updated_at trigger
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
drop trigger if exists orders_touch on public.orders;
create trigger orders_touch before update on public.orders
  for each row execute function public.touch_updated_at();

-- â”€â”€ rate_settings (single row, editable in /admin/queue) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
create table if not exists public.rate_settings (
  id            int primary key default 1 check (id = 1),
  bw_single     numeric(10,2) not null default 2.00,
  bw_double     numeric(10,2) not null default 1.50,
  color_single  numeric(10,2) not null default 10.00,
  color_double  numeric(10,2) not null default 8.00,
  a3_multiplier numeric(6,2)  not null default 2,
  glossy_per_page numeric(10,2) not null default 25.00,
  binding_spiral numeric(10,2) not null default 30,
  binding_soft   numeric(10,2) not null default 50,
  lamination_per_sheet numeric(10,2) not null default 20,
  delivery_fee  numeric(10,2) not null default 25,
  gst_percent   numeric(5,2)  not null default 0,
  updated_at    timestamptz not null default now()
);
insert into public.rate_settings (id) values (1) on conflict (id) do nothing;

-- â”€â”€ seed hubs â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
insert into public.print_hubs (name, address, avg_wait_mins, store_status) values
  ('Campus Gate Hub', 'Main Campus Gate, College Road', 10, 'open'),
  ('Central Library Kiosk', 'Central Library, Ground Floor', 15, 'open'),
  ('Market Square Express', 'Shop 12, Market Square', 8, 'busy')
on conflict do nothing;

-- â”€â”€ Storage: private bucket â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('print-documents', 'print-documents', false, 52428800,
  array['application/pdf','image/png','image/jpeg',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = 52428800;

-- â”€â”€ Row Level Security â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
alter table public.print_hubs    enable row level security;
alter table public.orders        enable row level security;
alter table public.order_items   enable row level security;
alter table public.rate_settings enable row level security;

-- Public catalogue reads
create policy "hubs public read"  on public.print_hubs    for select using (true);
create policy "rates public read" on public.rate_settings for select using (true);

-- Orders/items: created by the server (service role bypasses RLS).
-- Customers read only their own order by order number via the app's API.
-- Authenticated staff (operator dashboard) may read/update everything.
create policy "orders staff read"   on public.orders for select to authenticated using (true);
create policy "orders staff update" on public.orders for update to authenticated using (true) with check (true);
create policy "items staff read"    on public.order_items for select to authenticated using (true);
create policy "items staff update"  on public.order_items for update to authenticated using (true) with check (true);

create policy "rates staff update" on public.rate_settings for update to authenticated using (true) with check (true);
create policy "hubs staff update"  on public.print_hubs    for update to authenticated using (true) with check (true);

-- Storage: service role writes/deletes; no anon access (uploads go through API).
create policy "docs staff read" on storage.objects for select to authenticated
  using (bucket_id = 'print-documents');
create policy "docs staff write" on storage.objects for insert to authenticated
  with check (bucket_id = 'print-documents');
create policy "docs staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'print-documents');

-- â”€â”€ Realtime â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
alter publication supabase_realtime add table public.orders;
alter publication supabase_realtime add table public.order_items;
alter publication supabase_realtime add table public.print_hubs;

-- â”€â”€ Auto-purge 15 min after collection â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
-- Deletes Storage objects, nulls paths and flags is_file_purged. Called by
-- pg_cron every 5 min and lazily by /api/orders reads.
create or replace function public.purge_expired_order_files()
returns int language plpgsql security definer as $$
declare n int := 0; r record;
begin
  for r in
    select oi.id, oi.file_storage_path
    from public.order_items oi
    join public.orders o on o.id = oi.order_id
    where o.order_status = 'collected'
      and oi.is_file_purged = false
      and o.updated_at < now() - interval '15 minutes'
  loop
    if r.file_storage_path is not null then
      delete from storage.objects
      where bucket_id = 'print-documents' and name = r.file_storage_path;
    end if;
    update public.order_items
      set is_file_purged = true, file_storage_path = null
      where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Enable pg_cron in the Supabase dashboard (Database â†’ Extensions), then:
-- select cron.schedule('velox-purge-15m', '*/5 * * * *',
--   $$ select public.purge_expired_order_files(); $$);
