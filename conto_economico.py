"""Conto economico previsionale allineato al foglio definitivo 2027."""
from decimal import Decimal as D, ROUND_HALF_UP
import streamlit as st
from supabase import Client

from calcoli_fiscali import conto_previsionale
from detrazioni_deduzioni import PROVE, _annuale
from fatturato import euro, leggi_fatturato, riepilogo
from imposte_enasarco import calcola_confronto
from imposte_parametri import _leggi as leggi_parametri
from mandanti import elenco_mandanti
from costi_tabella import totali_annui_previsionali

CENT=D("0.01")
DEFAULT_CONTRIBUTI_AP=D("8000")
DEFAULT_FONDO_PENSIONE=D("5300")
RICHIESTI=(
 "enasarco_tasso_foglio","enasarco_massimale_pluri",
 "inps_fisso_foglio","inps_minimale_foglio","inps_aliquota_prima_foglio",
 "inps_soglia_seconda_foglio","inps_aliquota_seconda_foglio","inps_massimale_foglio",
 "agenti_soglia_1_foglio","agenti_aliquota_1_foglio","agenti_soglia_2_foglio",
 "agenti_aliquota_2_foglio","agenti_soglia_3_foglio","agenti_aliquota_3_foglio",
 "irpef_aliquota_1_foglio","irpef_soglia_2_foglio","irpef_aliquota_2_foglio",
 "irpef_soglia_3_foglio","irpef_aliquota_3_foglio",
 "addizionale_veneto_foglio","addizionale_verona_foglio",
)

def _valuta(x:D)->str: return euro(x.quantize(CENT,rounding=ROUND_HALF_UP))

def detrazioni_anteprima_foglio()->D:
    return sum((_annuale(D(importo),rate,D(tasso),sanitaria)
                for _nome,importo,rate,_numero,tasso,sanitaria in PROVE),D("0"))

def calcola_conto_foglio(fatturato:D,iva_costi:D,costi_netti:D,costi_deducibili:D,
                         enasarco:D,contributi_ap:D,fondo:D,detrazioni:D,p:dict[str,D],
                         altre_deduzioni:D=D("0"),plusvalenze:D=D("0"),utile_cessione:D=D("0"))->dict[str,D]:
    """Riproduce il modello definitivo.

    Per il benchmark del foglio la quota INPS fissa è assunta pagata nell'anno
    insieme ai contributi A.P.; l'eccedenza maturata non viene dedotta dalla
    base IRPEF finché non è pagata.
    """
    r=conto_previsionale(
        fatturato=fatturato+plusvalenze,costi_netti=costi_netti,costi_deducibili=costi_deducibili,
        enasarco_stimato=enasarco,
        contributi_irpef=contributi_ap+p["inps_fisso_foglio"],
        pensione_deducibile=fondo,detrazioni=detrazioni,p=p,altre_deduzioni=altre_deduzioni)
    for k in ("netto","netto_no_costi"):
        r[k]+=utile_cessione-plusvalenze
        r[k+"_mese"]=r[k]/12
    return {
      "B1":fatturato,
      "B5":fatturato*D("0.22"),
      "B6":fatturato*D("0.22")-iva_costi,
      "DED_AGENTI":r["deduzione_agenti"],
      "B8":r["imponibile_inps"],
      "B9":r["imponibile_irpef"],
      "B11":r["inps_totale"],
      "B12":enasarco,
      "B13":costi_netti,
      "COSTI_DEDUCIBILI":costi_deducibili,
      "B14":r["imposte_lorde"],
      "B15":r["detrazioni_usate"],
      "B16":fondo,
      "B18":r["netto"],
      "B19":r["netto_mese"],
      "B21":r["netto_no_costi"],
      "B22":r["netto_no_costi_mese"],
      "INPS_ECCEDENTE":r["inps_eccedente"],
      "IRPEF":r["irpef_lorda"],
      "VENETO":r["addizionale_regionale"],
      "VERONA":r["addizionale_comunale"],
      "IMPOSTE_NETTE":r["imposte_nette"],
    }

VOCI_CONTO=(
 ("B1","Fatturato stimato integrale"),
 ("DED_AGENTI","Deduzione forfettaria agenti"),
 ("B8","Imponibile INPS"),
 ("B9","Imponibile IRPEF"),
 ("B11","Contributi INPS stimati"),
 ("B12","Enasarco stimato"),
 ("B13","Costi netti stimati"),
 ("COSTI_DEDUCIBILI","Costi deducibili annui stimati"),
 ("B14","IRPEF + addizionali prima delle detrazioni"),
 ("B15","Detrazioni utilizzate"),
 ("B16","Fondo pensione deducibile"),
 ("B18","Netto annuo teorico"),
 ("B19","Netto teorico / 12"),
 ("B21","Netto teorico senza costi"),
 ("B22","Netto teorico senza costi / 12"),
)

def valori_conto_corrente(client:Client,anno:dict,contributi_ap:D,fondo:D)->dict[str,D]:
    """Restituisce gli stessi valori esposti nella tabella Conto economico."""
    presenti=leggi_parametri(client,anno["id"])
    if any(k not in presenti for k in RICHIESTI):
        raise ValueError("Completa i parametri nella scheda Imposte.")
    mandanti=elenco_mandanti(client)
    ricavi=leggi_fatturato(client,anno["id"])
    dati,_,fatturato=riepilogo(mandanti,ricavi)
    if fatturato is None or any(x["mesi"]==0 for x in dati):
        raise ValueError("Completa almeno un mese per ogni mandante.")
    p={k:D(str(presenti[k]["value"])) for k in RICHIESTI}
    if "contributi_ap_pagati" in presenti:
        contributi_ap = D(str(presenti["contributi_ap_pagati"]["value"]))
    _,enasarco,mono=calcola_confronto(
        mandanti,ricavi,p["enasarco_tasso_foglio"],p["enasarco_massimale_pluri"]
    )
    if mono:
        raise ValueError("Completa la gestione Enasarco monomandataria prima del prospetto.")
    costi = totali_annui_previsionali(client, anno["id"])
    iva, netto, ded = costi["iva"], costi["netto"], costi["deducibile"]
    from oneri_annuali import carica_oneri
    oneri = carica_oneri(client, anno)
    report = oneri.get("cespiti")
    totals = report["totals"] if report else {}
    netto += totals.get("charge",oneri["quota_beni"]) + max(-totals.get("result",0),0)
    gain = sum((max(D(0),D(str(i["row"]["gain"]))) for i in report["items"] if not i["asset"].get("planned")),D(0)) if report else D(0)
    ded += oneri["quota_beni"]
    fondo = oneri["fondo"]
    values = calcola_conto_foglio(
        fatturato,iva,netto,ded,enasarco,contributi_ap,fondo,
        oneri["totale_detrazioni"],p,oneri["altre"],gain,max(totals.get("result",0),0)
    )
    if report:
        values["B6"]+=totals["saleVat"]-totals["purchaseVat"]-totals["monthlyAdjustment"]
    return values


def mostra_contributi_ap_previsionali(client, anno):
    presenti = leggi_parametri(client, anno["id"])
    valore = presenti.get("contributi_ap_pagati", {}).get("value",
        st.session_state.get(f"conto_contributi_ap_{anno['id']}", DEFAULT_CONTRIBUTI_AP))
    st.table([{
        "Parametro": "Contributi anni precedenti effettivamente pagati nell’anno",
        "Valore": _valuta(D(str(valore))),
    }])


def mostra_fondo_pensione_previsionale(anno):
    st.number_input(
        "Fondo pensione deducibile (€)",
        min_value=0.0, value=float(DEFAULT_FONDO_PENSIONE), step=100.0,
        key=f"conto_fondo_pensione_{anno['id']}", disabled=anno["status"] != "open",
    )


def mostra_conto_economico(client:Client,anno:dict,sidebar_slot=None)->None:
    st.subheader("Conto economico · previsione annuale")
    st.caption("Fatturato annualizzato e costi ripresi dalla scheda Costi. "
               "I contributi degli anni precedenti si impostano in Imposte; "
               "il fondo pensione in Detrazioni e deduzioni.")
    ap = st.session_state.get(f"conto_contributi_ap_{anno['id']}", DEFAULT_CONTRIBUTI_AP)
    fondo = st.session_state.get(f"conto_fondo_pensione_{anno['id']}", DEFAULT_FONDO_PENSIONE)
    try:
        valori=valori_conto_corrente(client,anno,D(str(ap)),D(str(fondo)))
    except ValueError as exc:
        st.info(str(exc)); return
    except Exception:
        st.error("Impossibile costruire il conto economico."); return
    _, registrato, _ = riepilogo(elenco_mandanti(client), leggi_fatturato(client, anno["id"]))
    c1, c2, c3 = st.columns(3)
    c1.metric("Fatturato registrato", _valuta(registrato))
    c2.metric("Stima a fine anno", _valuta(valori["B1"]))
    c3.metric("Enasarco stimato", _valuta(valori["B12"]))
    costi, imposte = st.columns(2)
    costi.metric("Costi netti stimati", _valuta(valori["B13"]))
    imposte.metric("IRPEF + addizionali prima delle detrazioni", _valuta(valori["B14"]))
    st.dataframe([{"Voce":nome,"Importo":_valuta(valori[codice])} for codice,nome in VOCI_CONTO if codice not in ("B1", "B12", "B13", "B14", "B18", "B19", "B21", "B22")],hide_index=True,width="stretch")
    n1, n2, n3 = st.columns(3)
    n1.metric("Netto annuo teorico", _valuta(valori["B18"]))
    n2.metric("Netto teorico / 12", _valuta(valori["B19"]))
    n3.metric("Netto teorico senza costi / 12", _valuta(valori["B22"]))
    st.caption("Deduzioni e fondo pensione incidono sulla base IRPEF e non vengono sottratti una seconda volta dal netto.")
