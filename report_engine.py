"""Pure-Python normalization, validation, and calculation engine for EV charging expense reports."""

from __future__ import annotations

import copy
import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

CURRENCIES: dict[str, dict[str, str]] = {
    "LKR": {
        "code": "LKR",
        "singular": "Sri Lankan Rupee",
        "plural": "Sri Lankan Rupees",
    },
    "USD": {
        "code": "USD",
        "singular": "US Dollar",
        "plural": "US Dollars",
    },
    "EUR": {
        "code": "EUR",
        "singular": "Euro",
        "plural": "Euros",
    },
    "GBP": {
        "code": "GBP",
        "singular": "British Pound",
        "plural": "British Pounds",
    },
    "AUD": {
        "code": "AUD",
        "singular": "Australian Dollar",
        "plural": "Australian Dollars",
    },
    "INR": {
        "code": "INR",
        "singular": "Indian Rupee",
        "plural": "Indian Rupees",
    },
}

SAMPLE_REPORT: dict[str, Any] = {
    "title": "EV Charging Sessions",
    "report_ref": "",
    "session_date": "",
    "currency_code": "LKR",
    "currency_name": "",
    "driver": "Amaal",
    "vehicle": "BYD Atto 1 Dynamic (EV)",
    "vehicle_reg": "",
    "job_name": "",
    "payment_method": "",
    "show_blank_lines": True,
    "footer_note": "",
    "notes": "",
    "sessions": [
        {
            "date": "2026-12-15",
            "time": "07:56",
            "location": "S.L.A.M. Power Solutions",
            "soc_start": 18,
            "soc_end": 100,
            "duration_min": 55,
            "volume_kwh": "28.21",
            "rate": "95.65",
            "total": "2698.28",
            "note": "",
        },
        {
            "date": "2026-12-15",
            "time": "20:41",
            "location": "Kamburugamuwa – Evo Charger",
            "soc_start": 30,
            "soc_end": 93,
            "duration_min": 43,
            "volume_kwh": "20.240",
            "rate": "91.70",
            "total": "1856.00",
            "note": "",
        },
    ],
}

TWO_PLACES = Decimal("0.01")
THREE_PLACES = Decimal("0.001")


def get_sample_report() -> dict[str, Any]:
    """Return a deep copy of the sample Matara Job report."""
    return copy.deepcopy(SAMPLE_REPORT)


def _clean_str(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _parse_decimal(value: Any, field_name: str, allow_empty: bool = True) -> Decimal | None:
    if value is None:
        if allow_empty:
            return None
        raise ValueError(f"{field_name} is required.")
    raw = str(value).strip().replace(",", "")
    if raw == "":
        if allow_empty:
            return None
        raise ValueError(f"{field_name} is required.")
    try:
        dec = Decimal(raw)
    except InvalidOperation as exc:
        raise ValueError(f"Invalid number for {field_name}: {value!r}") from exc
    if not dec.is_finite():
        raise ValueError(f"Invalid finite number for {field_name}: {value!r}")
    if dec < 0:
        raise ValueError(f"{field_name} cannot be negative.")
    return dec


def _parse_optional_int(
    value: Any,
    field_name: str,
    min_val: int = 0,
    max_val: int | None = None,
) -> int | None:
    if value is None:
        return None
    raw = str(value).strip()
    if raw == "":
        return None
    try:
        # Accept strings like "55" or "55.0" cleanly
        dec = Decimal(raw)
        if dec != int(dec):
            raise ValueError(f"{field_name} must be a whole number.")
        parsed = int(dec)
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid integer for {field_name}: {value!r}") from exc
    if parsed < min_val:
        raise ValueError(f"{field_name} must be at least {min_val}.")
    if max_val is not None and parsed > max_val:
        raise ValueError(f"{field_name} must be at most {max_val}.")
    return parsed


def _parse_iso_date(value: str) -> date | None:
    raw = value.strip()
    if not raw:
        return None
    try:
        return datetime.strptime(raw, "%Y-%m-%d").date()
    except ValueError:
        return None


def format_date_obj(d: date) -> str:
    """Format a date object as '15 Dec 2026' (portable across Windows/Linux)."""
    return f"{d.day} {d.strftime('%b %Y')}"


def format_date_str(value: str) -> str:
    """Format an ISO YYYY-MM-DD string as '15 Dec 2026', or return trimmed string."""
    raw = value.strip()
    if not raw:
        return ""
    parsed = _parse_iso_date(raw)
    if parsed is not None:
        return format_date_obj(parsed)
    return raw


def format_date_range(dates: list[date], fallback_today: date | None = None) -> str:
    """Format a list of session dates into a concise single date or date range."""
    unique_sorted = sorted(set(dates))
    if not unique_sorted:
        return format_date_obj(fallback_today or date.today())
    if len(unique_sorted) == 1:
        return format_date_obj(unique_sorted[0])
    start, end = unique_sorted[0], unique_sorted[-1]
    if start.year == end.year and start.month == end.month:
        return f"{start.day}–{end.day} {end.strftime('%b %Y')}"
    if start.year == end.year:
        return f"{start.day} {start.strftime('%b')} – {end.day} {end.strftime('%b %Y')}"
    return f"{format_date_obj(start)} – {format_date_obj(end)}"


def format_duration(total_minutes: int) -> str:
    """Format total minutes as '1 h 38 min', '2 h', '45 min', or '—'."""
    if total_minutes <= 0:
        return "—"
    hours, minutes = divmod(total_minutes, 60)
    if hours > 0 and minutes > 0:
        return f"{hours} h {minutes} min"
    if hours > 0:
        return f"{hours} h"
    return f"{minutes} min"


def format_volume_display(volume: Decimal, raw_input: Any) -> str:
    """Format kWh preserving 2 or 3 decimals as entered (min 2, max 3)."""
    raw = str(raw_input).strip().replace(",", "") if raw_input is not None else ""
    decimals = 2
    if "." in raw:
        frac = raw.split(".", 1)[1]
        if len(frac) >= 3:
            decimals = 3
    else:
        # Check if normalized value itself has a non-zero 3rd decimal digit
        q3 = volume.quantize(THREE_PLACES, rounding=ROUND_HALF_UP)
        if q3 != volume.quantize(TWO_PLACES, rounding=ROUND_HALF_UP):
            decimals = 3

    if decimals == 3:
        return f"{volume.quantize(THREE_PLACES, rounding=ROUND_HALF_UP):,.3f}"
    return f"{volume.quantize(TWO_PLACES, rounding=ROUND_HALF_UP):,.2f}"


def format_total_energy(total_energy: Decimal) -> str:
    """Format total kWh cleanly: 2 decimals unless 3rd decimal digit is non-zero."""
    q3 = total_energy.quantize(THREE_PLACES, rounding=ROUND_HALF_UP)
    q2 = total_energy.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
    if q3 != q2:
        return f"{q3:,.3f}"
    return f"{q2:,.2f}"


def _resolve_currency(code_raw: str, custom_name_raw: str) -> dict[str, str]:
    code = (code_raw or "LKR").strip().upper() or "LKR"
    if code in CURRENCIES and not custom_name_raw:
        return CURRENCIES[code]
    if code in CURRENCIES:
        entry = dict(CURRENCIES[code])
        if custom_name_raw:
            entry["singular"] = custom_name_raw
            entry["plural"] = custom_name_raw
        return entry
    singular = custom_name_raw or ""
    plural = custom_name_raw or code
    return {"code": code, "singular": singular, "plural": plural}


def normalize_report(payload: Any, fallback_today: date | None = None) -> dict[str, Any]:
    """Validate and normalize raw report JSON into a render-ready dictionary."""
    if not isinstance(payload, dict):
        raise ValueError("Report payload must be a JSON object.")

    raw_sessions = payload.get("sessions", [])
    if not isinstance(raw_sessions, list):
        raise ValueError("'sessions' must be a list.")

    currency = _resolve_currency(
        _clean_str(payload.get("currency_code", "LKR")),
        _clean_str(payload.get("currency_name", "")),
    )

    normalized_sessions: list[dict[str, Any]] = []
    parsed_dates: list[date] = []
    total_energy = Decimal("0")
    total_duration_min = 0
    total_amount = Decimal("0")

    for idx, item in enumerate(raw_sessions, start=1):
        if not isinstance(item, dict):
            raise ValueError(f"Session #{idx} must be a JSON object.")

        date_raw = _clean_str(item.get("date", ""))
        parsed_d = _parse_iso_date(date_raw)
        if parsed_d is not None:
            parsed_dates.append(parsed_d)

        time_str = _clean_str(item.get("time", ""))
        location = _clean_str(item.get("location", ""))
        soc_start = _parse_optional_int(
            item.get("soc_start"), f"Session #{idx} start SoC", min_val=0, max_val=100
        )
        soc_end = _parse_optional_int(
            item.get("soc_end"), f"Session #{idx} end SoC", min_val=0, max_val=100
        )
        duration_min = _parse_optional_int(
            item.get("duration_min"), f"Session #{idx} duration", min_val=0
        )
        note = _clean_str(item.get("note", ""))

        vol_raw = item.get("volume_kwh")
        rate_raw = item.get("rate")
        total_raw = item.get("total")

        volume = _parse_decimal(vol_raw, f"Session #{idx} volume (kWh)") or Decimal("0")
        rate = _parse_decimal(rate_raw, f"Session #{idx} rate")
        total = _parse_decimal(total_raw, f"Session #{idx} total")

        # Preserve explicitly entered receipt total; derive only missing fields
        if total is not None:
            total = total.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            if rate is None:
                if volume > 0:
                    rate = (total / volume).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                else:
                    rate = Decimal("0.00")
            else:
                rate = rate.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        elif rate is not None:
            rate = rate.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            total = (volume * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
        else:
            rate = Decimal("0.00")
            total = Decimal("0.00")

        total_energy += volume
        if duration_min is not None:
            total_duration_min += duration_min
        total_amount += total

        detail_parts: list[str] = []
        if soc_start is not None and soc_end is not None:
            detail_parts.append(f"{soc_start}% → {soc_end}%")
        if duration_min is not None and duration_min > 0:
            detail_parts.append(f"{duration_min} min")
        if note:
            detail_parts.append(note)

        normalized_sessions.append(
            {
                "date": date_raw,
                "date_display": format_date_str(date_raw) or "—",
                "time": time_str,
                "location": location or "Charging Station",
                "soc_start": soc_start,
                "soc_end": soc_end,
                "duration_min": duration_min,
                "note": note,
                "details_display": " · ".join(detail_parts),
                "volume_kwh": str(volume),
                "volume_display": format_volume_display(volume, vol_raw),
                "rate": f"{rate:.2f}",
                "rate_display": f"{rate:,.2f}",
                "total": f"{total:.2f}",
                "total_display": f"{total:,.2f}",
            }
        )

    session_count = len(normalized_sessions)
    sessions_logged_display = (
        "1 Charging Session" if session_count == 1 else f"{session_count} Charging Sessions"
    )
    subtotal_label = (
        "Subtotal (1 session)" if session_count == 1 else f"Subtotal ({session_count} sessions)"
    )

    session_date_override = _clean_str(payload.get("session_date", ""))
    if session_date_override:
        session_date_display = format_date_str(session_date_override)
    else:
        session_date_display = format_date_range(parsed_dates, fallback_today=fallback_today)

    currency_code = currency["code"]
    currency_singular = currency["singular"]
    currency_plural = currency["plural"]
    currency_display = (
        f"{currency_code} ({currency_singular})" if currency_singular else currency_code
    )

    footer_note = _clean_str(payload.get("footer_note", ""))
    if footer_note:
        footer_text = footer_note
    elif currency_singular:
        footer_text = f"All amounts in {currency_plural} ({currency_code})"
    else:
        footer_text = f"All amounts in {currency_code}"

    show_blank_lines = bool(payload.get("show_blank_lines", True))
    title = _clean_str(payload.get("title", "")) or "EV Charging Sessions"

    return {
        "title": title,
        "report_ref": _clean_str(payload.get("report_ref", "")),
        "session_date": session_date_override,
        "session_date_display": session_date_display,
        "currency_code": currency_code,
        "currency_singular": currency_singular,
        "currency_plural": currency_plural,
        "currency_display": currency_display,
        "driver": _clean_str(payload.get("driver", "")),
        "vehicle": _clean_str(payload.get("vehicle", "")),
        "vehicle_reg": _clean_str(payload.get("vehicle_reg", "")),
        "job_name": _clean_str(payload.get("job_name", "")),
        "payment_method": _clean_str(payload.get("payment_method", "")),
        "show_blank_lines": show_blank_lines,
        "footer_note": footer_note,
        "footer_text": footer_text,
        "notes": _clean_str(payload.get("notes", "")),
        "sessions": normalized_sessions,
        "session_count": session_count,
        "sessions_logged_display": sessions_logged_display,
        "subtotal_label": subtotal_label,
        "total_energy_display": format_total_energy(total_energy),
        "total_duration_min": total_duration_min,
        "total_duration_display": format_duration(total_duration_min),
        "total_amount": f"{total_amount:.2f}",
        "total_amount_display": f"{currency_code} {total_amount:,.2f}",
    }


def sanitize_filename(report: dict[str, Any]) -> str:
    """Create a clean, filesystem-safe PDF filename from normalized report data."""
    base = (
        _clean_str(report.get("job_name"))
        or _clean_str(report.get("report_ref"))
        or _clean_str(report.get("title"))
        or "EV_Charging_Expense_Report"
    )
    date_part = _clean_str(report.get("session_date_display"))
    combined = f"{base} {date_part}".strip() if date_part and date_part.lower() not in base.lower() else base
    cleaned = re.sub(r"[^A-Za-z0-9._ -]+", "", combined)
    cleaned = re.sub(r"\s+", "_", cleaned).strip("._")
    if not cleaned:
        cleaned = "EV_Charging_Expense_Report"
    if not cleaned.lower().endswith(".pdf"):
        cleaned = f"{cleaned}.pdf"
    return cleaned
