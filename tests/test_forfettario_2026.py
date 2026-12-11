import unittest
from unittest.mock import patch
from decimal import Decimal as D

from forfettario_2026 import calcola_modello_2026
from regime_fiscale import regime_fiscale, e_forfettario


class TestForfettario2026(unittest.TestCase):
    def setUp(self):
        self.p = {
            "forfettario_coeff_redditivita": D("0.62"),
            "forfettario_aliquota_sostitutiva": D("0.15"),
            "forfettario_limite_ragguagliato": D("82205"),
            "forfettario_limite_uscita_immediata": D("100000"),
            "forfettario_mesi_proiezione": D("11"),
            "forfettario_contributi_ap": D("0"),
            "forfettario_riduzione_inps": D("0.35"),
            "inps_fisso_foglio": D("3031.76"),
            "inps_minimale_foglio": D("18808.01"),
            "inps_aliquota_prima_foglio": D("0.2448"),
            "inps_soglia_seconda_foglio": D("56224"),
            "inps_aliquota_seconda_foglio": D("0.2548"),
            "enasarco_tasso_foglio": D("0.085"),
            "enasarco_massimale_pluri": D("30478"),
        }

    def test_regime_per_anno(self):
        self.assertTrue(e_forfettario(2026))
        self.assertEqual(regime_fiscale(2026), "forfettario")
        self.assertEqual(regime_fiscale(2027), "ordinario")

    def test_anno_completo_usa_fatturato_effettivo_anche_con_parametro_11(self):
        kwargs = dict(fatturato_registrato=D("97279.95"), mesi_compilati=12,
                      costi_annui=D("13000"), enasarco=D("5000"))
        actual = calcola_modello_2026(**kwargs, p=self.p)
        expected = calcola_modello_2026(**kwargs, p={**self.p, "forfettario_mesi_proiezione": D("12")})
        self.assertEqual(actual, expected)
        self.assertEqual(actual["fatturato_stimato"], D("97279.95"))

    def test_conto_e_accantonamenti_condividono_consuntivo_senza_vecchio_parametro(self):
        from forfettario_2026 import valori_conto_2026
        from accantonamenti_confronto import _obiettivo_2026
        p = {k: v for k, v in self.p.items() if k != "forfettario_mesi_proiezione"}
        revenues = [dict(principal_id="p", month=m, amount="0" if m<12 else "97279.95") for m in range(1,13)]
        with patch('forfettario_2026._valori_parametri', return_value=p), \
             patch('forfettario_2026.leggi_fatturato', return_value=revenues), \
             patch('forfettario_2026.elenco_mandanti', return_value=[dict(id="p",name="Mandante",enasarco_relationship="plurimandatario")]), \
             patch('forfettario_2026.costi_forfettario', return_value=([], D("13000"))):
            conto = valori_conto_2026(None, {"id":"2026"})
            target, _ = _obiettivo_2026(None, {"id":"2026"})
        self.assertEqual(conto["fatturato_stimato"], D("97279.95"))
        self.assertEqual(conto["redditivita"], D("97279.95") * D(".62"))
        self.assertEqual(target, conto["inps_totale"] + conto["imposta_sostitutiva"])
        self.assertEqual(conto["netto"] + conto["costi_annui"] + conto["enasarco"] + target, D("97279.95"))

    def test_calcolo_consuntivo_senza_proiezione_su_mesi_incompleti(self):
        r = calcola_modello_2026(
            fatturato_registrato=D("78816.98"),
            mesi_compilati=8,
            costi_annui=D("12917.49933"),
            enasarco=D("5305.7935"),
            p=self.p,
        )
        self.assertEqual(r["proiezione_12_mesi"], D("118225.4700"))
        self.assertEqual(r["fatturato_stimato"], D("78816.98"))
        self.assertEqual(r["redditivita"], D("48866.5276"))
        self.assertEqual(r["inps_eccedente"], D("7358.32510848"))
        self.assertEqual(r["inps_eccedente_agevolato"], D("4782.9113205120"))
        self.assertEqual(r["inps_totale"], D("7814.6713205120"))
        self.assertEqual(r["inps_senza_riduzione_eccedente"], D("10390.08510848"))
        self.assertEqual(r["imposta_sostitutiva"], D("6875.215140"))
        self.assertEqual(r["netto"], D("45903.8007094880"))
        self.assertEqual(r["netto_senza_riduzione_eccedente"], D("43328.38692152"))


if __name__ == "__main__":
    unittest.main()
