# EV Charging Expense Report WebUI

A lightweight local WebUI for logging EV charging sessions, previewing an A4 expense report live, and exporting crisp vector PDFs styled directly after `Matara Job Charging sessions.pdf`.

## Quick Start

**Double-click launchers (Windows — no terminal needed):**
- Double-click **`start_webui.bat`** to start the server in the background and automatically open **http://127.0.0.1:5000** in your browser.
- Double-click **`stop_webui.bat`** to cleanly stop the background server.

**Or run from a terminal:**

```powershell
python app.py
```

Then open **http://127.0.0.1:5000** in your browser.

> Optional environment variables:
> - `PORT` (default `5000`)
> - `HOST` (default `127.0.0.1`)
> - `CHROME_PATH` (optional explicit path to `chrome.exe` or `msedge.exe`)

## Features

- **Live A4 Split-Screen Preview**: Every edit updates the scaled A4 preview instantaneously using the exact stylesheet used for PDF output.
- **Smart Rate ↔ Total Calculation**: Enter Volume + Rate to auto-calculate Total, or enter Volume + exact receipt Total to auto-calculate effective Rate without rounding drift.
- **One-Click Vector PDF Export**: Uses local Chrome/Edge in isolated headless mode (`POST /api/export-pdf`) to produce selectable-text A4 PDFs, with a clean browser `@media print` fallback.
- **Local Persistence & Portability**: Auto-saves your draft in browser `localStorage`, remembers station names for autocomplete, supports named Saved Reports, and lets you Import/Export JSON files.
- **Reference Sample**: Pre-loaded with the `Matara Job` charging sessions sample so you can test and compare immediately.

## Running Tests

```powershell
python -m unittest discover -s tests -v
```
