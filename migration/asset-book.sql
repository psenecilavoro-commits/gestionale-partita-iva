-- Apply after the existing fiscal year schema. Ownership remains enforced by RLS.
alter table public.fiscal_years
  add column if not exists asset_book jsonb not null default '{}'::jsonb,
  add column if not exists asset_revision integer not null default 0;

create or replace function public.guard_asset_book() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op='UPDATE' then
    new.asset_revision := old.asset_revision;
    if new.asset_book is not distinct from old.asset_book then return new; end if;
    if old.status <> 'open' or exists (
      select 1 from public.fiscal_years f where f.user_id=old.user_id
      and f.fiscal_year>old.fiscal_year and f.status='closed'
    ) then raise exception 'Registro bloccato da un esercizio chiuso'; end if;
    new.asset_revision := old.asset_revision + 1;
  else
    new.asset_revision := 0;
  end if;
  if jsonb_typeof(new.asset_book)<>'object' or
     jsonb_typeof(coalesce(new.asset_book->'entries','[]'))<>'array' or
     jsonb_typeof(coalesce(new.asset_book->'moves','[]'))<>'array' or
     jsonb_typeof(coalesce(new.asset_book->'snapshot','[]'))<>'array' or
     jsonb_typeof(coalesce(new.asset_book->'history','[]'))<>'array'
    then raise exception 'Formato registro cespiti non valido'; end if;
  if exists (select 1 from jsonb_array_elements(new.asset_book->'entries') a
    group by a->>'id' having count(*)>1 or a->>'id' is null)
    then raise exception 'Identificativo cespite non valido'; end if;
  return new;
end $$;
drop trigger if exists fiscal_year_asset_guard on public.fiscal_years;
create trigger fiscal_year_asset_guard before insert or update on public.fiscal_years
  for each row execute function public.guard_asset_book();
