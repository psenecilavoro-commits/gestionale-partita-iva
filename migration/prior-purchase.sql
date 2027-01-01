alter policy invoice_import_insert on public.invoice_imports
with check (
    user_id = (select auth.uid())
    and (economic_year_id is null or exists (
        select 1 from public.fiscal_years f where f.id = economic_year_id and f.user_id = invoice_imports.user_id and f.status = 'open'
    ))
    and exists (
        select 1 from public.fiscal_years f where f.id = document_year_id and f.user_id = invoice_imports.user_id and (
           f.status='open' or (
             f.status='closed' and direction='ricevuta' and f.fiscal_year=extract(year from invoice_date)
             and record_ids->'vat_confirmed'='true'::jsonb
             and exists (select 1 from public.fiscal_years e where e.id=invoice_imports.economic_year_id
               and e.user_id=f.user_id and e.status='open' and e.fiscal_year>f.fiscal_year and e.fiscal_year=extract(year from payment_date))
             and exists (select 1 from public.fiscal_years y join public.purchase_vat_invoices i on i.fiscal_year_id=y.id
               where y.id=invoice_imports.vat_year_id and y.user_id=f.user_id and y.status='open' and y.fiscal_year>f.fiscal_year
               and i.id::text=invoice_imports.record_ids->>'purchase' and i.invoice_date=invoice_imports.invoice_date
               and i.invoice_number=invoice_imports.invoice_number and i.supplier=invoice_imports.subject)
           )
        )
    )
    and (vat_year_id is null or exists (
        select 1 from public.fiscal_years f where f.id = vat_year_id and f.user_id = invoice_imports.user_id and f.status = 'open'
    ))
);
create or replace function public.piva_import_prior_purchase(p jsonb) returns uuid language plpgsql security invoker set search_path='' as $$
declare
 uid uuid:=auth.uid(); imp uuid:=gen_random_uuid(); economic public.fiscal_years%rowtype; document public.fiscal_years%rowtype; vy public.fiscal_years%rowtype;
 cat public.cost_categories%rowtype;
 d date:=(p->>'invoice_date')::date; pay date:=(p->>'payment_date')::date;
 waiting boolean:=coalesce((p->>'pending_receipt')::boolean,false);
 received date; registered date; year_id uuid; rec uuid; purchase uuid; costs jsonb:='[]';
 adjustment numeric:=coalesce((p->>'annual_adjustment')::numeric,0);
 b numeric:=0; v numeric:=0; total numeric:=(p->>'total')::numeric; deductible numeric;
 g jsonb; gb numeric; gv numeric; gr numeric; key text; subject text:=btrim(p->>'subject'); number text:=btrim(p->>'invoice_number');
begin
 if uid is null then raise exception 'Sessione scaduta'; end if;
 if p->>'direction' is distinct from 'ricevuta' or waiting or p->>'purchase_kind' is distinct from 'prior_expense'
    or p->'vat_confirmed' is distinct from 'true'::jsonb then raise exception 'Conferma manualmente la detrazione IVA'; end if;
 if p->>'direction' not in ('emessa','ricevuta') or subject is null or length(subject) not between 1 and 200 or number is null or length(number) not between 1 and 100 or d is null or (waiting and (p->>'direction'<>'emessa' or pay is not null or p->>'economic_year_id' is not null)) or (not waiting and pay is null) or d>current_date or pay>current_date then raise exception 'Dati fattura non validi'; end if;
 if jsonb_typeof(p->'groups') is distinct from 'array' or jsonb_array_length(p->'groups') not between 1 and 30 then raise exception 'Riepilogo IVA mancante'; end if;
 for g in select value from jsonb_array_elements(p->'groups') loop
  gb:=(g->>'base')::numeric; gv:=(g->>'vat')::numeric; gr:=(g->>'rate')::numeric;
  if gb is null or gv is null or gr is null or gb<0 or gv<0 or gb<>round(gb,2) or gv<>round(gv,2) or gr not in (0,4,5,10,22) or coalesce(g->>'payability','I') not in ('','I') then raise exception 'Importi o esigibilita IVA non supportati'; end if;
  if (gr=0 and (coalesce(g->>'nature','')!~'^N[1-7](\.[0-9])?$' or gv<>0)) or (gr>0 and (coalesce(g->>'nature','')<>'' or abs(round(gb*gr/100,2)-gv)>0.01)) then raise exception 'IVA incoerente'; end if;
  b:=b+gb;v:=v+gv;
 end loop;
 if total is null or total<=0 or total<>round(total,2) or total<>b+v or (p->>'base')::numeric is distinct from b or (p->>'vat')::numeric is distinct from v then raise exception 'Totali incoerenti'; end if;
 -- Use the same advisory key as year closure; deterministic ordering prevents deadlocks.
 for year_id in select distinct x from unnest(array[(p->>'economic_year_id')::uuid,nullif(p->>'vat_year_id','')::uuid]) x where x is not null order by x loop
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(year_id::text,91827));
  if not exists(select 1 from public.fiscal_years f where f.id=year_id and f.user_id=uid and f.status='open') then raise exception 'Anno mancante, chiuso o non accessibile'; end if;
 end loop;
 select * into economic from public.fiscal_years where id=(p->>'economic_year_id')::uuid and user_id=uid for share;
 select * into document from public.fiscal_years where id=(p->>'document_year_id')::uuid and user_id=uid for share;
 if document.id is null or document.fiscal_year<>extract(year from d) or (not waiting and (economic.id is null or economic.fiscal_year<>extract(year from pay))) then raise exception 'Anno di destinazione errato'; end if;
 key:=concat(p->>'direction','|',coalesce(nullif(btrim(p->>'tax_id'),''),lower(subject)),'|',lower(number),'|',d::text);
 if exists(select 1 from public.invoice_imports where user_id=uid and document_key=key) then raise exception 'Fattura gia importata'; end if;
  select * into cat from public.cost_categories where id=(p->>'category_id')::uuid and fiscal_year_id=economic.id and user_id=uid;
  if cat.id is null or cat.code in ('pc','telefono_tablet','penale_km') then raise exception 'Categoria non accessibile o richiede modulo completo'; end if;
  if cat.code in ('rate_auto','carburante','autostrada','manutenzione_auto','assicurazione','bollo') and not exists(select 1 from public.vehicles ve where ve.id=(p->>'vehicle_id')::uuid and ve.user_id=uid) then raise exception 'Auto non accessibile'; end if;
  received:=(p->>'received_date')::date;registered:=(p->>'registered_date')::date;deductible:=(p->>'deductible_vat')::numeric;
  select * into vy from public.fiscal_years where id=(p->>'vat_year_id')::uuid and user_id=uid for share;
  if received is null or registered is null or received<d or registered<received or registered>current_date or vy.id is null or vy.fiscal_year<>extract(year from registered) or deductible is null or deductible<0 or deductible>v or deductible<>round(deductible,2) or (vy.fiscal_year=2026 and deductible<>0) then raise exception 'Date o IVA detraibile non valide'; end if;
  if (p->>'vat_category') is distinct from (case when cat.code in ('rate_auto','carburante','autostrada','manutenzione_auto','assicurazione','bollo') then 'auto' else 'altro' end) then raise exception 'Categoria IVA errata'; end if;
  if exists(select 1 from public.purchase_vat_invoices pi where lower(btrim(pi.supplier))=lower(subject) and lower(btrim(pi.invoice_number))=lower(number) and pi.invoice_date=d) then raise exception 'Fattura gia presente nel registro IVA'; end if;
  if document.fiscal_year>=economic.fiscal_year or document.fiscal_year>vy.fiscal_year
     or economic.fiscal_year<2027 or vy.fiscal_year<2026 or adjustment<0 or round(adjustment,2)<>adjustment
     or adjustment+deductible>v or (adjustment>0 and (document.fiscal_year<>2026 or vy.fiscal_year<>2027))
  then raise exception 'Verifica gli esercizi e la rettifica IVA'; end if;
  if exists(select 1 from public.fiscal_years f cross join lateral jsonb_array_elements(f.asset_book->'entries') a
   where f.user_id=uid and not coalesce((a->>'void')::boolean,false) and not coalesce((a->>'planned')::boolean,false)
    and lower(btrim(a->>'supplier'))=lower(subject) and lower(btrim(a->>'invoice_number'))=lower(number)
    and a->>'invoice_date'=d::text) then raise exception 'Fattura già presente in Ammortamenti'; end if;
  for g in select value from jsonb_array_elements(p->'groups') loop
   gb:=(g->>'base')::numeric;gv:=(g->>'vat')::numeric;gr:=(g->>'rate')::numeric;
   if gb+gv>0 then
    insert into public.costs(fiscal_year_id,category_id,vehicle_id,expense_date,payment_date,description,gross_amount,amount_includes_vat,vat_rate,vat_deductible_rate,cost_deductible_rate,deductible_limit,fiscal_competence_year,notes)
    values(economic.id,cat.id,nullif(p->>'vehicle_id','')::uuid,pay,pay,left(subject||' · fattura '||number,200),gb+gv,true,gr/100,case when v=0 then 0 else (deductible+adjustment)/v end,cat.cost_deductible_rate,cat.deductible_limit,economic.fiscal_year,'Importazione '||imp||' · IVA documento '||gv) returning id into rec;
    costs:=costs||jsonb_build_array(rec);
   end if;
  end loop;
   insert into public.purchase_vat_invoices(fiscal_year_id,supplier,invoice_number,invoice_date,operation_date,received_date,registered_date,vat_amount,deductible_vat,category,anticipate,notes)
   values(vy.id,subject,number,d,d,received,registered,v,deductible,p->>'vat_category',false,'Importazione '||imp) returning id into purchase;
 insert into public.invoice_imports(id,user_id,document_key,direction,invoice_number,invoice_date,payment_date,subject,economic_year_id,document_year_id,vat_year_id,total,record_ids)
 values(imp,uid,key,p->>'direction',number,d,pay,subject,economic.id,document.id,nullif(p->>'vat_year_id','')::uuid,total,jsonb_build_object('costs',costs,'purchase',purchase,'vat_confirmed',true,'annual_adjustment',adjustment,'base',b));
 return imp;
end $$;
revoke all on function public.piva_import_prior_purchase(jsonb) from public,anon,authenticated;
grant execute on function public.piva_import_prior_purchase(jsonb) to authenticated;
