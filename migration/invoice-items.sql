create or replace function public.piva_import_items(p jsonb) returns uuid language plpgsql security invoker set search_path='' as $$
declare
 uid uuid:=auth.uid(); imp uuid:=gen_random_uuid(); economic public.fiscal_years%rowtype; document public.fiscal_years%rowtype; vy public.fiscal_years%rowtype;
 cat public.cost_categories%rowtype;
 d date:=(p->>'invoice_date')::date; pay date:=(p->>'payment_date')::date;
 waiting boolean:=coalesce((p->>'pending_receipt')::boolean,false);
 received date; registered date; year_id uuid; rec uuid; purchase uuid; asset_year public.fiscal_years%rowtype;
 asset_date date:=(p->>'asset_purchase_date')::date; service date:=nullif(p->>'service','')::date;
 costs jsonb:='[]'; entries jsonb:='[]'; ids jsonb:='[]'; book jsonb; x jsonb; a jsonb;
 gross numeric; tax numeric; credit numeric; pct numeric; coef numeric; immediate boolean;
 asset_vat numeric:=0; auto_vat numeric:=0; credit_sum numeric:=0; unit_id uuid; seq int; vehicle uuid;
 b numeric:=0; v numeric:=0; total numeric:=(p->>'total')::numeric; deductible numeric;
 g jsonb; gb numeric; gv numeric; gr numeric; key text; subject text:=btrim(p->>'subject'); number text:=btrim(p->>'invoice_number');
begin
 if uid is null then raise exception 'Sessione scaduta'; end if;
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
 for year_id in select distinct fyid from unnest(array[(p->>'economic_year_id')::uuid,(p->>'document_year_id')::uuid,nullif(p->>'vat_year_id','')::uuid,nullif(p->>'asset_year_id','')::uuid]) fyid where fyid is not null order by fyid loop
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(year_id::text,91827));
  if not exists(select 1 from public.fiscal_years f where f.id=year_id and f.user_id=uid and f.status='open') then raise exception 'Anno mancante, chiuso o non accessibile'; end if;
 end loop;
 select * into economic from public.fiscal_years where id=(p->>'economic_year_id')::uuid and user_id=uid for share;
 select * into document from public.fiscal_years where id=(p->>'document_year_id')::uuid and user_id=uid for share;
 if document.id is null or document.fiscal_year<>extract(year from d) or (not waiting and (economic.id is null or economic.fiscal_year<>extract(year from pay))) then raise exception 'Anno di destinazione errato'; end if;
 key:=concat(p->>'direction','|',coalesce(nullif(btrim(p->>'tax_id'),''),lower(subject)),'|',lower(number),'|',d::text);
 if exists(select 1 from public.invoice_imports where user_id=uid and document_key=key) then raise exception 'Fattura gia importata'; end if;
  received:=(p->>'received_date')::date;registered:=(p->>'registered_date')::date;deductible:=(p->>'deductible_vat')::numeric;
  select * into vy from public.fiscal_years where id=(p->>'vat_year_id')::uuid and user_id=uid for share;
  if received is null or registered is null or received<d or registered<received or registered>current_date or vy.id is null or vy.fiscal_year<>extract(year from registered) or deductible is null or deductible<0 or deductible>v or deductible<>round(deductible,2) or (vy.fiscal_year=2026 and deductible<>0) then raise exception 'Date o IVA detraibile non valide'; end if;
  if exists(select 1 from public.purchase_vat_invoices pi where lower(btrim(pi.supplier))=lower(subject) and lower(btrim(pi.invoice_number))=lower(number) and pi.invoice_date=d) then raise exception 'Fattura gia presente nel registro IVA'; end if;
 if p->>'direction' is distinct from 'ricevuta' or waiting or p->'confirmed' is distinct from 'true'::jsonb
    or p->>'purchase_kind' is distinct from 'batch' or jsonb_typeof(p->'items') is distinct from 'array'
    or jsonb_array_length(p->'items') not between 1 and 500 then raise exception 'Conferma i beni prima di importarli'; end if;
 select * into asset_year from public.fiscal_years where id=(p->>'asset_year_id')::uuid and user_id=uid for update;
 if asset_year.id is null or asset_year.asset_revision is distinct from (p->>'asset_revision')::int
    or least(asset_year.fiscal_year,document.fiscal_year,economic.fiscal_year,vy.fiscal_year)<2027
    or asset_date is null or asset_date>current_date or asset_year.fiscal_year<>extract(year from asset_date)
    or service<asset_date or service>current_date or extract(year from service)<>asset_year.fiscal_year
 then raise exception 'Aggiorna il registro e verifica le date'; end if;
 book:=asset_year.asset_book;
 if exists(select 1 from public.fiscal_years f cross join lateral jsonb_array_elements(f.asset_book->'entries') e
   where f.user_id=uid and not coalesce((e->>'void')::boolean,false) and not coalesce((e->>'planned')::boolean,false)
    and lower(btrim(e->>'supplier'))=lower(subject) and lower(btrim(e->>'invoice_number'))=lower(number)
    and e->>'invoice_date'=d::text) then raise exception 'Fattura già presente in Ammortamenti'; end if;
 if exists(
   with totals as (select (j->>'rate')::numeric r, coalesce(j->>'nature','') n,sum((j->>'base')::numeric) net,sum((j->>'vat')::numeric) iva
                   from jsonb_array_elements(p->'groups') j group by 1,2),
        parts as (select (j->>'vatRate')::numeric r,coalesce(j->>'nature','') n,sum((j->>'gross')::numeric-(j->>'vat')::numeric) net,sum((j->>'vat')::numeric) iva
                  from jsonb_array_elements(p->'items') j group by 1,2)
   select 1 from totals full join parts using(r,n) where coalesce(totals.net,0)<>coalesce(parts.net,0) or coalesce(totals.iva,0)<>coalesce(parts.iva,0)
 ) then raise exception 'Righe diverse dai totali IVA'; end if;
 select coalesce(max(substring(e->>'code' from 10)::int),0) into seq from jsonb_array_elements(book->'entries') e
 where e->>'code' ~ ('^CES-'||asset_year.fiscal_year||'-[0-9]{1,7}$');
 for x in select value from jsonb_array_elements(p->'items') loop
  gross:=(x->>'gross')::numeric; tax:=(x->>'vat')::numeric; credit:=(x->>'credit')::numeric;
  pct:=(x->>'share')::numeric; coef:=(x->>'rate')::numeric; immediate:=(x->>'immediate')::boolean;
  if gross is null or tax is null or credit is null or gross<=tax or credit<0 or tax<credit
     or gross<>round(gross,2) or tax<>round(tax,2) or credit<>round(credit,2)
     or length(btrim(coalesce(x->>'description',''))) not between 1 and 200
     or coalesce((x->>'vatRate')::numeric,-1) not in (0,4,5,10,22)
     or abs(round((gross-tax)*(x->>'vatRate')::numeric/100,2)-tax)>0.03
  then raise exception 'Importi delle singole voci non validi'; end if;
  credit_sum:=credit_sum+credit;
  if x->>'category'='Spesa ordinaria' then
   select * into cat from public.cost_categories where id=(x->>'expenseId')::uuid and user_id=uid and fiscal_year_id=economic.id and active;
   if cat.id is null or cat.code in ('pc','telefono_tablet','penale_km') then raise exception 'Categoria di spesa non valida'; end if;
   vehicle:=(x->>'vehicle')::uuid;
   if cat.code in ('rate_auto','carburante','autostrada','manutenzione_auto','assicurazione','bollo') then auto_vat:=auto_vat+credit; end if;
   if cat.code in ('rate_auto','carburante','autostrada','manutenzione_auto','assicurazione','bollo') and not exists(select 1 from public.vehicles ve where ve.id=vehicle and ve.user_id=uid) then raise exception 'Auto non accessibile'; end if;
   insert into public.costs(fiscal_year_id,category_id,vehicle_id,expense_date,payment_date,description,gross_amount,amount_includes_vat,vat_rate,vat_deductible_rate,cost_deductible_rate,deductible_limit,fiscal_competence_year,notes)
    values(economic.id,cat.id,vehicle,pay,pay,x->>'description',gross,true,(x->>'vatRate')::numeric/100,case when tax=0 then 0 else credit/tax end,cat.cost_deductible_rate,cat.deductible_limit,economic.fiscal_year,'Importazione '||imp||' · IVA documento '||tax) returning id into rec;
   costs:=costs||jsonb_build_array(rec);
  else
   if x->>'category' is null or x->>'category' not in ('PC','Monitor e periferiche','Telefono','Tablet','Mobili da ufficio','Autovettura','Attrezzatura','Immateriale','Altro')
      or pct is null or pct not between 0 and 100 or (x->>'category' in ('Telefono','Autovettura') and pct>80)
      or immediate is null or (immediate and (gross-credit>516.46 or x->>'category'='Immateriale'))
      or (not immediate and (coef is null or coef<=0 or coef>100)) then raise exception 'Verifica il trattamento del bene'; end if;
   asset_vat:=asset_vat+credit;
   if x->>'category'='Autovettura' then auto_vat:=auto_vat+credit; end if;
   seq:=seq+1; unit_id:=gen_random_uuid();
   a:=jsonb_build_object('id',unit_id,'code','CES-'||asset_year.fiscal_year||'-'||lpad(seq::text,greatest(3,length(seq::text)),'0'),
     'description',x->>'description','category',x->>'category','purchase',asset_date,'service',service,'paid',pay,
     'supplier',subject,'taxId',p->>'tax_id','invoice_number',number,'invoice_date',d,'received',received,'registered',registered,
     'group',imp,'imported',true,'verified',true,'review',false,'line',x->'line','unit',x->'unit',
     'gross',gross,'vat',tax,'credit',credit,'vatShare',x->'vatShare','vatRate',x->'vatRate','share',pct,'rate',coef,
     'immediate',immediate,'plate',x->>'plate','cap',case when x->>'category'='Autovettura' then 25822.84 end);
   entries:=entries||jsonb_build_array(a);ids:=ids||jsonb_build_array(unit_id);
  end if;
 end loop;
 if credit_sum<>deductible or jsonb_array_length(entries)=0 then raise exception 'Verifica IVA detraibile e beni'; end if;
 book:=book||jsonb_build_object('entries',coalesce(book->'entries','[]')||entries,
    'history',coalesce(book->'history','[]')||jsonb_build_array(jsonb_build_object('time',now(),'action','Importazione fattura '||number||' · '||jsonb_array_length(entries)||' beni','group',imp)));
 update public.fiscal_years set asset_book=book where id=asset_year.id and user_id=uid and status='open' and asset_revision=asset_year.asset_revision;
 if not found then raise exception 'Registro cambiato durante il salvataggio'; end if;
   insert into public.purchase_vat_invoices(fiscal_year_id,supplier,invoice_number,invoice_date,operation_date,received_date,registered_date,vat_amount,deductible_vat,category,anticipate,notes)
   values(vy.id,subject,number,d,d,received,registered,v,deductible,p->>'vat_category',false,'Importazione '||imp) returning id into purchase;
 insert into public.invoice_imports(id,user_id,document_key,direction,invoice_number,invoice_date,payment_date,subject,economic_year_id,document_year_id,vat_year_id,total,record_ids)
 values(imp,uid,key,p->>'direction',number,d,pay,subject,economic.id,document.id,nullif(p->>'vat_year_id','')::uuid,total,jsonb_build_object('costs',costs,'assets',ids,'asset_vat',asset_vat,'auto_vat',auto_vat,'purchase',purchase,'base',b));
 return imp;
end $$;
revoke all on function public.piva_import_items(jsonb) from public,anon,authenticated;
grant execute on function public.piva_import_items(jsonb) to authenticated;
