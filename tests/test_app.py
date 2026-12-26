"""Unit and integration tests for the EV Charging Expense Report WebUI and PDF exporter."""

from __future__ import annotations

import unittest
from datetime import date

import pymupdf

from app import app, find_browser_binary
from report_engine import (
    format_date_range,
    format_duration,
    get_sample_report,
    normalize_report,
    sanitize_filename,
)


class ReportEngineTests(unittest.TestCase):
    def test_sample_report_matches_reference_totals(self) -> None:
        norm = normalize_report(get_sample_report())

        self.assertEqual(norm["title"], "EV Charging Sessions")
        self.assertEqual(norm["session_date_display"], "15 Dec 2026")
        self.assertEqual(norm["currency_display"], "LKR (Sri Lankan Rupee)")
        self.assertEqual(norm["driver"], "Amaal")
        self.assertEqual(norm["vehicle"], "BYD Atto 1 Dynamic (EV)")
        self.assertEqual(norm["sessions_logged_display"], "2 Charging Sessions")
        self.assertEqual(norm["subtotal_label"], "Subtotal (2 sessions)")
        self.assertEqual(norm["total_energy_display"], "48.45")
        self.assertEqual(norm["total_duration_display"], "1 h 38 min")
        self.assertEqual(norm["total_amount_display"], "LKR 4,554.28")
        self.assertEqual(norm["footer_text"], "All amounts in Sri Lankan Rupees (LKR)")

        s1, s2 = norm["sessions"]
        self.assertEqual(s1["date_display"], "15 Dec 2026")
        self.assertEqual(s1["time"], "07:56")
        self.assertEqual(s1["details_display"], "18% → 100% · 55 min")
        self.assertEqual(s1["volume_display"], "28.21")
        self.assertEqual(s1["rate_display"], "95.65")
        self.assertEqual(s1["total_display"], "2,698.28")

        self.assertEqual(s2["details_display"], "30% → 93% · 43 min")
        self.assertEqual(s2["volume_display"], "20.240")
        self.assertEqual(s2["rate_display"], "91.70")
        self.assertEqual(s2["total_display"], "1,856.00")

    def test_auto_calculations_and_receipt_total_preservation(self) -> None:
        payload = {
            "currency_code": "USD",
            "sessions": [
                # Missing total -> volume * rate
                {"date": "2026-12-10", "location": "Station A", "volume_kwh": "10", "rate": "0.45"},
                # Missing rate -> total / volume
                {"date": "2026-12-10", "location": "Station B", "volume_kwh": "20.240", "total": "1856.00"},
                # Explicit total preserved even if volume * rate differs by 0.01
                {
                    "date": "2026-12-10",
                    "location": "Station C",
                    "volume_kwh": "28.21",
                    "rate": "95.65",
                    "total": "2698.28",
                },
            ],
        }
        norm = normalize_report(payload)
        self.assertEqual(norm["sessions"][0]["total_display"], "4.50")
        self.assertEqual(norm["sessions"][1]["rate_display"], "91.70")
        self.assertEqual(norm["sessions"][1]["total_display"], "1,856.00")
        self.assertEqual(norm["sessions"][2]["total_display"], "2,698.28")
        self.assertEqual(norm["total_amount_display"], "USD 4,558.78")

    def test_duration_formatting(self) -> None:
        self.assertEqual(format_duration(0), "—")
        self.assertEqual(format_duration(43), "43 min")
        self.assertEqual(format_duration(60), "1 h")
        self.assertEqual(format_duration(98), "1 h 38 min")
        self.assertEqual(format_duration(125), "2 h 5 min")

    def test_date_range_formatting(self) -> None:
        self.assertEqual(format_date_range([date(2026, 12, 15)]), "15 Dec 2026")
        self.assertEqual(
            format_date_range([date(2026, 12, 15), date(2026, 12, 17)]),
            "15–17 Dec 2026",
        )
        self.assertEqual(
            format_date_range([date(2026, 11, 28), date(2026, 12, 2)]),
            "28 Nov – 2 Dec 2026",
        )
        self.assertEqual(
            format_date_range([date(2026, 12, 30), date(2027, 1, 2)]),
            "30 Dec 2026 – 2 Jan 2027",
        )

        # Manual session_date override
        norm = normalize_report({"session_date": "Q4 2026", "sessions": []})
        self.assertEqual(norm["session_date_display"], "Q4 2026")

    def test_validation_errors(self) -> None:
        with self.assertRaises(ValueError):
            normalize_report("not a dict")
        with self.assertRaises(ValueError):
            normalize_report({"sessions": "not a list"})
        with self.assertRaises(ValueError):
            normalize_report({"sessions": [{"volume_kwh": "-5"}]})
        with self.assertRaises(ValueError):
            normalize_report({"sessions": [{"soc_start": "120"}]})

    def test_sanitize_filename(self) -> None:
        norm = normalize_report({**get_sample_report(), "job_name": "Matara Job / #1"})
        self.assertEqual(sanitize_filename(norm), "Matara_Job_1_15_Dec_2026.pdf")


class FlaskAppTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = app.test_client()

    def test_index_and_api_endpoints(self) -> None:
        res = self.client.get("/")
        self.assertEqual(res.status_code, 200)
        html = res.get_data(as_text=True)
        self.assertIn("EV Charging Expense Report", html)
        self.assertIn("btn-export-pdf", html)

        sample_res = self.client.get("/api/sample")
        self.assertEqual(sample_res.status_code, 200)
        self.assertEqual(len(sample_res.get_json()["sessions"]), 2)

        cap_res = self.client.get("/api/capabilities")
        self.assertEqual(cap_res.status_code, 200)
        self.assertIn("server_pdf", cap_res.get_json())

    def test_preview_and_export_validation_errors(self) -> None:
        res = self.client.post("/api/export-pdf", json={"sessions": "bad"})
        self.assertEqual(res.status_code, 400)
        self.assertIn("error", res.get_json())

        res2 = self.client.post("/api/preview-html", json={"sessions": [{"volume_kwh": "abc"}]})
        self.assertEqual(res2.status_code, 400)

    def test_export_pdf_generates_crisp_single_page_a4_pdf(self) -> None:
        if not find_browser_binary():
            self.skipTest("No local Chrome/Edge binary found.")

        res = self.client.post("/api/export-pdf", json=get_sample_report())
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.mimetype, "application/pdf")
        pdf_bytes = res.get_data()
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))

        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        try:
            self.assertEqual(len(doc), 1, "Sample 2-session report must fit cleanly on 1 A4 page.")
            text = doc[0].get_text("text")
            for expected in (
                "EV Charging Sessions",
                "15 Dec 2026",
                "LKR (Sri Lankan Rupee)",
                "Amaal",
                "BYD Atto 1 Dynamic (EV)",
                "2 Charging Sessions",
                "S.L.A.M. Power Solutions",
                "Kamburugamuwa",
                "28.21",
                "95.65",
                "2,698.28",
                "20.240",
                "91.70",
                "1,856.00",
                "48.45 kWh",
                "1 h 38 min",
                "4,554.28",
                "Total Amount Due",
                "All amounts in Sri Lankan Rupees (LKR)",
            ):
                self.assertIn(expected, text)
        finally:
            doc.close()


if __name__ == "__main__":
    unittest.main()
