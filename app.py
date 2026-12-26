"""Flask WebUI and headless Chrome A4 PDF exporter for EV charging expense reports."""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from flask import Flask, Response, jsonify, render_template, request

from report_engine import CURRENCIES, get_sample_report, normalize_report, sanitize_filename

BASE_DIR = Path(__file__).resolve().parent
REPORT_CSS_PATH = BASE_DIR / "static" / "report.css"

app = Flask(__name__)


def find_browser_binary() -> str | None:
    """Locate a local Chromium/Chrome/Edge executable for headless PDF rendering."""
    env_path = os.environ.get("CHROME_PATH", "").strip()
    if env_path and Path(env_path).is_file():
        return env_path

    candidates = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
    ]
    for path in candidates:
        if path and Path(path).is_file():
            return path

    for name in ("chrome", "google-chrome", "chromium", "chromium-browser", "msedge"):
        found = shutil.which(name)
        if found:
            return found

    return None


def render_pdf_with_chrome(html_content: str, browser_path: str) -> bytes:
    """Render an HTML document to A4 PDF bytes via isolated headless Chrome/Edge."""
    tmp_dir = Path(tempfile.mkdtemp(prefix="ev_invoice_"))
    try:
        html_path = tmp_dir / "report.html"
        pdf_path = tmp_dir / "report.pdf"
        profile_dir = tmp_dir / "chrome_profile"
        profile_dir.mkdir(exist_ok=True)

        html_path.write_text(html_content, encoding="utf-8")

        cmd = [
            browser_path,
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            f"--user-data-dir={profile_dir}",
            "--no-pdf-header-footer",
            "--virtual-time-budget=3000",
            f"--print-to-pdf={pdf_path}",
            html_path.resolve().as_uri(),
        ]

        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )

        if not pdf_path.is_file():
            detail = (result.stderr or result.stdout or "").strip()
            raise RuntimeError(
                f"Headless browser exited with code {result.returncode} without producing a PDF. {detail}"
            )

        pdf_bytes = pdf_path.read_bytes()
        if not pdf_bytes.startswith(b"%PDF-"):
            raise RuntimeError("Generated output is not a valid PDF document.")

        return pdf_bytes
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _load_report_css() -> str:
    return REPORT_CSS_PATH.read_text(encoding="utf-8")


@app.route("/")
def index() -> str:
    browser_path = find_browser_binary()
    return render_template(
        "index.html",
        pdf_backend_available=bool(browser_path),
        currencies=list(CURRENCIES.values()),
        sample_report=get_sample_report(),
    )


@app.route("/api/sample", methods=["GET"])
def api_sample() -> Response:
    return jsonify(get_sample_report())


@app.route("/api/capabilities", methods=["GET"])
def api_capabilities() -> Response:
    browser_path = find_browser_binary()
    return jsonify(
        {
            "server_pdf": bool(browser_path),
            "browser": Path(browser_path).name if browser_path else None,
        }
    )


@app.route("/api/preview-html", methods=["POST"])
def api_preview_html() -> tuple[Response, int] | Response:
    payload = request.get_json(silent=True)
    if payload is None:
        return jsonify({"error": "Request body must be valid JSON."}), 400
    try:
        normalized = normalize_report(payload)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    html = render_template("report_body.html", report=normalized)
    return jsonify({"report": normalized, "html": html})


@app.route("/api/export-pdf", methods=["POST"])
def api_export_pdf() -> tuple[Response, int] | Response:
    payload = request.get_json(silent=True)
    if payload is None:
        return jsonify({"error": "Request body must be valid JSON."}), 400

    try:
        normalized = normalize_report(payload)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    browser_path = find_browser_binary()
    if not browser_path:
        return (
            jsonify(
                {
                    "error": "No local Chrome or Edge binary was found for server PDF export. Use the Print button to save as PDF."
                }
            ),
            503,
        )

    html_doc = render_template(
        "report_pdf.html",
        report=normalized,
        report_css=_load_report_css(),
    )

    try:
        pdf_bytes = render_pdf_with_chrome(html_doc, browser_path)
    except subprocess.TimeoutExpired:
        return jsonify({"error": "PDF generation timed out. Please try again."}), 504
    except Exception as exc:
        return jsonify({"error": f"PDF generation failed: {exc}"}), 500

    filename = sanitize_filename(normalized)
    return Response(
        pdf_bytes,
        mimetype="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Report-Filename": filename,
        },
    )


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    host = os.environ.get("HOST", "127.0.0.1")
    print(f"EV Charging Expense Report WebUI running at http://{host}:{port}")
    app.run(host=host, port=port, debug=False)
