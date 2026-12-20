-- Product reviews collected from in-app prompt (real user feedback; no mock data)
create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  rating integer not null check (rating >= 1 and rating <= 5),
  message text,
  page text,
  source text not null default 'in_app_prompt',
  display_name text,
  program text,
  is_approved boolean not null default true,
  is_featured boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.product_reviews add column if not exists display_name text;
alter table public.product_reviews add column if not exists program text;
alter table public.product_reviews add column if not exists is_approved boolean not null default true;
alter table public.product_reviews add column if not exists is_featured boolean not null default false;

alter table public.product_reviews enable row level security;

drop policy if exists "Users can insert own product reviews" on public.product_reviews;
create policy "Users can insert own product reviews"
  on public.product_reviews
  for insert
  to authenticated
  with check (user_id = auth.uid() or user_id is null);

drop policy if exists "Users can view own product reviews" on public.product_reviews;
create policy "Users can view own product reviews"
  on public.product_reviews
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Public can view approved product reviews" on public.product_reviews;
create policy "Public can view approved product reviews"
  on public.product_reviews
  for select
  to anon, authenticated
  using (is_approved = true and coalesce(length(trim(message)), 0) > 0);

drop policy if exists "Admins can view all product reviews" on public.product_reviews;
create policy "Admins can view all product reviews"
  on public.product_reviews
  for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );

drop policy if exists "Admins can manage product reviews" on public.product_reviews;
create policy "Admins can manage product reviews"
  on public.product_reviews
  for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );
