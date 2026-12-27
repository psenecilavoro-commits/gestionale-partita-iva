"""Annual asset register. Monetary amounts stay Decimal until the presentation boundary."""
from decimal import Decimal as D, ROUND_HALF_UP
from collections import defaultdict

ZERO = D(0)
LIMIT = D("516.46")
EXITS = ("Vendita", "Smaltimento", "Uso personale", "Furto o perdita")
STATES = dict(zip(EXITS, ("Venduto", "Dismesso", "Estromesso", "Perso")))


def dec(v):
    return D(str(v or 0))


def money(v):
    return dec(v).quantize(D(".01"), rounding=ROUND_HALF_UP)


def yr(v):
    return int(str(v or "0000")[:4])


def identity(r):
    return tuple(str(r.get(k) or "").strip().casefold() for k in ("supplier", "invoice_number", "invoice_date"))


def legacy(tables):
    imports = {(i.get("record_ids") or {}).get("asset"): i for i in tables.get("invoice_imports", [])}
    purchases = {r["id"]: r for r in tables.get("purchase_vat_invoices", [])}
    for r in tables.get("depreciable_assets", []):
        imp = imports.get(r["id"], {})
        vat = purchases.get((imp.get("record_ids") or {}).get("purchase"), {})
        yield dict(id=r["id"], code="CES-%s-%s" % (r["first_fiscal_year"], r["id"][:8].upper()),
                   description=r["description"], purchase=r["purchase_date"], service="" if imp else r["purchase_date"],
                   paid=imp.get("payment_date") or "", supplier=imp.get("subject", ""),
                   invoice_number=imp.get("invoice_number", ""), invoice_date=imp.get("invoice_date", ""),
                   registered=vat.get("registered_date", ""), received=vat.get("received_date",""),
                   gross=r["gross_amount"], vat=vat.get("vat_amount", r["deductible_vat"]),
                   credit=r["deductible_vat"], rate=dec(r["depreciation_rate"])*100, share=100,
                   category="Da classificare", planned=r.get("is_planned", False), imported=bool(imp),
                   review=True, immediate=dec(r["gross_amount"])-dec(r["deductible_vat"])<=LIMIT,
                   previous=int(r["first_fiscal_year"])<=2026, notes=r.get("notes"))


def plan(a, moves, year, frozen):
    start = yr(a["purchase"])
    original = money(dec(a["gross"])-dec(a.get("credit"))+dec(a.get("extras")))
    cost = tax = original
    share = dec(a.get("share", 100))/100
    cap = dec(a.get("cap"))
    if a.get("category") == "Autovettura":
        cap = min(cap or D("25822.84"), D("25822.84"))
        share = min(share, D(".80"))
    if a.get("category") == "Telefono":
        share = min(share, D(".80"))
    rate = dec(a.get("rate"))/100
    service = yr(a.get("service"))
    immediate = a.get("immediate") and original <= LIMIT and a.get("category") != "Immateriale"
    previous = start <= 2026 or a.get("previous")
    first = yr(a.get("paid") or a["purchase"]) if immediate else service
    fund = used = deducted = ZERO
    rows = []
    for y in range(start, max(year, start, first)+102):
        if (a["id"], y) in frozen:
            if any(m["kind"]=="Entrata in funzione" for m in moves.get(y,[])):
                first = service = y
            row = frozen[a["id"], y]
            cost,tax,fund,used,deducted = [dec(row[k]) for k in ("cost","tax","fund","used","deducted")]
            rows.append(row)
            if row.get("exit"): break
            continue
        opening, old_tax, old_used, old_ded = fund,tax,used,deducted
        change = fiscal_change = bonus = adjustment = proceeds = sale_vat = ZERO
        end = None
        override = None
        for m in moves.get(y, []):
            value = dec(m.get("amount"))
            kind = m["kind"]
            if kind in EXITS:
                end = m
            elif kind in ("Incremento","Rivalutazione","Svalutazione"):
                sign = -1 if kind=="Svalutazione" else 1
                change += sign*value
                fiscal_change += sign*dec(m.get("recognized"))
            elif kind == "Quota ridotta":
                override = value
            elif kind == "Agevolazione":
                bonus += value
            elif kind == "Rettifica IVA":
                adjustment += value
            elif kind == "Entrata in funzione":
                service = first = y
        cost += change
        tax += fiscal_change
        if cost < fund or tax < used:
            raise ValueError("Svalutazione superiore al residuo di "+a["description"])
        base = min(tax,cap) if cap else tax
        factor = ZERO
        if first and y>=first and not previous and not (a.get("review") and (a.get("imported") or a.get("group"))):
            factor = D(1) if immediate else rate
            if y==first and not immediate and a.get("category")!="Immateriale":
                factor /= 2
        if end:
            # No automatic full-year charge in the year of disposal.
            factor = min(factor,dec(end.get("exitRate"))/100)
        if override is not None:
            factor = min(factor,override/100)
        charge = min(money(cost*factor),cost-fund)
        amort = min(money(tax*factor),tax-used)
        fund += charge
        used += amort
        allowed = money((used/tax if tax else ZERO)*base*share)
        quota = max(ZERO, allowed-deducted)
        deducted += quota
        residual = cost-fund
        remainder = tax-used
        gain = result = ZERO
        if end:
            proceeds = dec(end.get("amount"))-dec(end.get("expenses"))
            sale_vat = dec(end.get("vat"))
            result = proceeds-residual
            gain = proceeds-remainder
            if end["kind"]=="Uso personale":
                gain = max(ZERO,gain)
            if a.get("category")=="Autovettura":
                gain = money(gain*(deducted/fund if fund else (share*base/tax if tax else ZERO)))
            elif gain<0:
                gain = money(gain*share)
            if previous and end["kind"]!="Vendita":
                gain = dec(end.get("confirmedResult"))
        status = (STATES[end["kind"]] if end else "Previsto" if a.get("planned") else
                  "Pregresso forfettario" if previous else "Da attivare" if not first or first>y else
                  "Ammortizzato" if not residual else "Attivo")
        rows.append(dict(year=y,original=original,cost=cost,tax=tax,base=base,opening=opening,
            openingTax=old_tax,openingUsed=old_used,openingDed=old_ded,change=change,fiscalChange=fiscal_change,
            rate=money(100*charge/cost) if cost else ZERO, reduced=money(cost*rate/2)-charge if first and y>=first and not end and not previous and not immediate and charge<money(cost*rate/2) and residual else ZERO,
            charge=charge,quota=quota,fund=fund,used=used,deducted=deducted,remaining=ZERO if end else residual,
            fiscal=ZERO if end else remainder,available=ZERO if end or previous else max(ZERO,money(base*share)-deducted),
            exit=end,disposed=residual if end else ZERO,disposedTax=remainder if end else ZERO,status=status,
            result=result,gain=gain,bonus=bonus,adjustment=adjustment,saleVat=sale_vat,
            cash=money(a["gross"]) if yr(a.get("paid"))==y else ZERO))
        if end or (y>=year and (not residual or previous or not first or not rate)): break
    return rows


def register(tables, year):
    years = {int(r["fiscal_year"]):r for r in tables.get("fiscal_years",[])}
    books = {y:r.get("asset_book") or {} for y,r in years.items()}
    assets = {a["id"]:a for a in legacy(tables)}
    movements = defaultdict(lambda:defaultdict(list))
    frozen = {}
    maintenance = []
    for y,b in sorted(books.items()):
        if y<=year:
            for a in b.get("entries",[]):
                assets[a["id"]] = a
            for m in b.get("moves",[]):
                movements[m["asset"]][y].append(m)
            if b.get("maintenance"):
                maintenance.append((y,b["maintenance"]))
        if years[y]["status"]=="closed":
            for item in b.get("snapshot",[]):
                frozen[item["asset"]["id"],y]=item["row"]
    items, issues, warnings, vat_rows, sales = [], [], [], [], []
    purchases = {identity(i):i for i in tables.get("purchase_vat_invoices",[])}
    adjustments = defaultdict(lambda:ZERO)
    seen = set()
    linked_vat = {}
    batch_vat = {}
    auto_vat = {}
    sale_docs = {str(r.get("invoice_number","")).strip().casefold() for r in tables.get("sales_vat_invoices",[]) if yr(r.get("invoice_date"))==year}
    for imp in tables.get("invoice_imports",[]):
        ids=imp.get("record_ids") or {}
        if ids.get("assets") and ids.get("purchase"):
            batch_vat[ids["purchase"]]=dec(ids["asset_vat"])
            auto_vat[ids["purchase"]]=dec(ids["auto_vat"])
        if (ids.get("asset") or ids.get("assets")) and ids.get("purchase"):
            for p in purchases.values():
                if p["id"]==ids["purchase"] and yr(p.get("registered_date"))==year:
                    linked_vat[p["id"]]=dec(p["deductible_vat"])
    for a in assets.values():
        if yr(a["purchase"])>year or a.get("void"): continue
        key = a["id"]
        moves = movements[key]
        rows = plan(a,moves,year,frozen)
        current = next((r for r in rows if r["year"]==year),None)
        if not current: continue
        item = dict(asset=a,row=current,plan=rows,moves=[m for y in sorted(moves) for m in moves[y]])
        items.append(item)
        if a.get("planned"): continue
        label = a["code"]+" · "+a["description"]
        if a.get("review"): issues.append(label+" · verifica i dati di acquisto")
        if not a.get("service") and not a.get("previous") and not any(m["kind"]=="Entrata in funzione" for m in item["moves"]):
            warnings.append(label+" · entrata in funzione da confermare")
        if not a.get("invoice_number") and not a.get("document"):
            issues.append(label+" · manca il riferimento al documento")
        if a.get("previous") and not a.get("transitionChecked") and year==2027:
            issues.append(label+" · verifica il passaggio dal forfettario e la rettifica IVA")
        if a.get("invoice_number"):
            doc = identity(a)
            if doc in seen and not a.get("group"):
                issues.append(label+" · possibile fattura duplicata")
            seen.add(doc)
            if doc in purchases and yr(purchases[doc].get("registered_date"))==year and not a.get("previous"):
                linked_vat[purchases[doc]["id"]]=dec(purchases[doc]["deductible_vat"])
            if a.get("imported") and doc not in purchases and not a.get("previous"):
                issues.append(label+" · documento IVA importato non trovato")
            if not a.get("previous") and not a.get("imported") and yr(a.get("registered"))==year:
                if doc in purchases:
                    if money(purchases[doc]["deductible_vat"])!=money(a.get("credit")) and not a.get("group"):
                        issues.append(label+" · IVA diversa dal registro acquisti")
                elif dec(a.get("vat")):
                    vat_rows.append(dict(id="asset-"+key, supplier=a["supplier"], invoice_number=a["invoice_number"],
                        invoice_date=a["invoice_date"], operation_date=a["invoice_date"],received_date=a["received"],
                        registered_date=a["registered"],vat_amount=a["vat"],deductible_vat=a["credit"],
                        category="auto" if a["category"]=="Autovettura" else "altro",anticipate=False,
                        notes="Cespiti · "+a["code"]))
        for m in moves.get(year,[]):
            if m["kind"]=="Vendita" and str(m.get("document","")).strip().casefold() in sale_docs:
                issues.append(label+" · controlla la vendita già presente nel registro IVA")
                continue
            if m["kind"] in EXITS and dec(m.get("vat")):
                sales.append([int(m["date"][5:7]),m["vat"]])
            if m["kind"]=="Rettifica IVA" and m.get("monthly"):
                adjustments[int(m["date"][5:7])]+=dec(m["amount"])
    grouped={}
    for v in vat_rows:
        doc=identity(v)
        if doc not in grouped: grouped[doc]=v
        else:
            for field in ("vat_amount","deductible_vat"):
                grouped[doc][field]=dec(grouped[doc][field])+dec(v[field])
    vat_rows=list(grouped.values())
    active=[i for i in items if not i["asset"].get("planned")]
    totals={k:sum((dec(i["row"][k]) for i in active),ZERO) for k in
            ("charge","quota","bonus","gain","result","fund","cost","remaining","cash","adjustment","saleVat","deducted")}
    for i in active:
        if i["row"]["exit"]:
            for k in ("cost","fund","deducted"):
                totals[k]-=dec(i["row"][k])
    carry = ZERO
    repairs = []
    for y,m in maintenance:
        excess=max(ZERO,money(m["amount"])-money(dec(m["base"])*D(".05")))
        k=year-y
        part=money(excess*k/5)-money(excess*(k-1)/5) if 1<=k<=5 else -excess if k==0 else ZERO
        carry+=part
        repairs.append(dict(year=y,base=m["base"],amount=m["amount"],excess=excess,part=part,document=m["document"]))
    totals["carry"]=carry
    totals["purchaseVat"]=sum((batch_vat.get(k,v) for k,v in linked_vat.items()),ZERO)+sum((dec(v["deductible_vat"]) for v in vat_rows),ZERO)
    totals["monthlyAdjustment"]=sum(adjustments.values(),ZERO)
    totals["planned"]=sum((dec(i["row"]["quota"]) for i in items if i["asset"].get("planned")),ZERO)
    replaces=set()
    conflicts=[]
    excluded=[]
    decisions=books.get(year,{}).get("resolutions",{})
    cats={c["id"]:c for c in tables.get("cost_categories",[]) if c.get("fiscal_year_id")==years.get(year,{}).get("id")}
    for i in active:
        a=i["asset"]
        if not (a.get("previous") or a.get("review")) and (yr(a["purchase"])==year or dec(i["row"]["charge"])) and a.get("category") in ("PC","Telefono","Tablet"):
            replaces.add("pc" if a["category"]=="PC" else "telefono_tablet")
    for t in ("annual_cost_estimates","costs"):
        for c in tables.get(t,[]):
            cat=cats.get(c.get("category_id"),{})
            if cat.get("code") in replaces and dec(c.get("estimated_gross_amount",c.get("gross_amount"))):
                amount=money(c.get("estimated_gross_amount",c.get("gross_amount")))
                token=str(c["id"])+"-"+str(amount)
                label=cat["name"]+" · "+("stima" if t=="annual_cost_estimates" else "spesa")+" "+str(amount)+" €"
                decision=decisions.get(token)
                conflicts.append(dict(token=token,label=label,decision=decision))
                if not decision: issues.append(label+" · verifica duplicazioni con il registro cespiti")
                if decision!="separate": excluded.append(c["id"])
    return dict(year=year,items=items,totals=totals,issues=list(dict.fromkeys(issues)),warnings=list(dict.fromkeys(warnings)),
                purchases=vat_rows,autoVat=auto_vat,sales=sales,adjustments=dict(adjustments),conflicts=conflicts,excluded=excluded,repairs=repairs,replaces=sorted(replaces))


def ledger_lines(report):
    rows=[]
    def add(label,amount,deductible):
        rows.append({"Categoria":"Ammortamenti","Causale":label,"Anno":report["year"],
                     "Importo":dec(amount),"Quota deducibile":dec(deductible),"Origine":"Registro cespiti"})
    for item in report["items"]:
        a,r=item["asset"],item["row"]
        if a.get("planned"): continue
        if dec(r["quota"]) or dec(r["charge"]):
            add(a["description"],r["charge"],r["quota"])
        if dec(r["bonus"]): add("Agevolazione · "+a["description"],0,r["bonus"])
        if dec(r["gain"])<0: add("Perdita · "+a["description"],0,-dec(r["gain"]))
    if report["totals"]["carry"]: add("Manutenzioni · variazione fiscale",0,report["totals"]["carry"])
    return rows

