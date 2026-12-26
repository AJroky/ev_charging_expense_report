(() => {
  'use strict';

  const STORAGE_DRAFT_KEY = 'ev_invoice_draft_v1';
  const STORAGE_SAVED_KEY = 'ev_invoice_saved_v1';
  const STORAGE_STATIONS_KEY = 'ev_invoice_stations_v1';

  const DEFAULT_STATIONS = [
    'S.L.A.M. Power Solutions',
    'Kamburugamuwa – Evo Charger',
    'ChargeNET Fast Charger',
  ];

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const config = window.APP_CONFIG || {
    pdfBackendAvailable: false,
    currencies: [{ code: 'LKR', singular: 'Sri Lankan Rupee', plural: 'Sri Lankan Rupees' }],
    sampleReport: { title: 'EV Charging Sessions', currency_code: 'LKR', sessions: [] },
  };

  const currencyMap = {};
  (config.currencies || []).forEach((c) => {
    currencyMap[c.code] = c;
  });

  let state = null;
  let currentZoom = 'fit';
  let saveTimer = null;

  const els = {
    title: document.getElementById('field-title'),
    reportRef: document.getElementById('field-report-ref'),
    driver: document.getElementById('field-driver'),
    vehicle: document.getElementById('field-vehicle'),
    jobName: document.getElementById('field-job-name'),
    paymentMethod: document.getElementById('field-payment-method'),
    currencySelect: document.getElementById('field-currency-select'),
    customCurrencyRow: document.getElementById('custom-currency-row'),
    customCode: document.getElementById('field-custom-code'),
    customName: document.getElementById('field-custom-name'),
    sessionDate: document.getElementById('field-session-date'),
    vehicleReg: document.getElementById('field-vehicle-reg'),
    footerNote: document.getElementById('field-footer-note'),
    notes: document.getElementById('field-notes'),
    showBlankLines: document.getElementById('field-show-blank-lines'),
    sessionsList: document.getElementById('sessions-list'),
    summaryChips: document.getElementById('summary-chips'),
    previewMount: document.getElementById('preview-mount'),
    printHost: document.getElementById('print-sheet-host'),
    previewScroll: document.getElementById('preview-scroll'),
    previewScaleShell: document.getElementById('preview-scale-shell'),
    previewPaperFrame: document.getElementById('preview-paper-frame'),
    draftStatus: document.getElementById('draft-status'),
    savedCountBadge: document.getElementById('saved-count-badge'),
    savedModal: document.getElementById('saved-modal'),
    savedList: document.getElementById('saved-list'),
    saveReportName: document.getElementById('save-report-name'),
    stationSuggestions: document.getElementById('station-suggestions'),
    jsonFileInput: document.getElementById('json-file-input'),
    btnExportPdf: document.getElementById('btn-export-pdf'),
    btnPrint: document.getElementById('btn-print'),
    toastContainer: document.getElementById('toast-container'),
  };

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, isError = false) {
    const toast = document.createElement('div');
    toast.className = isError ? 'toast toast--error' : 'toast';
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3400);
  }

  function todayIso() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseIsoDate(raw) {
    const s = String(raw || '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const dt = new Date(year, month - 1, day);
    if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
      return null;
    }
    return { year, month, day, key: s };
  }

  function formatDateParts(p) {
    return `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
  }

  function formatDateString(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const p = parseIsoDate(s);
    return p ? formatDateParts(p) : s;
  }

  function formatDateRange(parsedDates) {
    const uniqueMap = new Map();
    parsedDates.forEach((p) => uniqueMap.set(p.key, p));
    const list = Array.from(uniqueMap.values()).sort((a, b) => a.key.localeCompare(b.key));
    if (list.length === 0) {
      const now = new Date();
      return `${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`;
    }
    if (list.length === 1) {
      return formatDateParts(list[0]);
    }
    const start = list[0];
    const end = list[list.length - 1];
    if (start.year === end.year && start.month === end.month) {
      return `${start.day}–${end.day} ${MONTHS[end.month - 1]} ${end.year}`;
    }
    if (start.year === end.year) {
      return `${start.day} ${MONTHS[start.month - 1]} – ${end.day} ${MONTHS[end.month - 1]} ${end.year}`;
    }
    return `${formatDateParts(start)} – ${formatDateParts(end)}`;
  }

  function formatDuration(totalMinutes) {
    const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
    if (mins <= 0) return '—';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h > 0 && m > 0) return `${h} h ${m} min`;
    if (h > 0) return `${h} h`;
    return `${m} min`;
  }

  function toNum(val) {
    if (val === null || val === undefined) return null;
    const cleaned = String(val).trim().replace(/,/g, '');
    if (cleaned === '') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function roundTo(val, decimals) {
    const factor = Math.pow(10, decimals);
    return Math.round((val + Number.EPSILON) * factor) / factor;
  }

  function formatNumber(val, decimals) {
    return val.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function formatVolumeDisplay(volNum, rawStr) {
    const cleaned = String(rawStr ?? '').trim().replace(/,/g, '');
    let decimals = 2;
    const dotIdx = cleaned.indexOf('.');
    if (dotIdx !== -1 && cleaned.length - dotIdx - 1 >= 3) {
      decimals = 3;
    } else if (Math.abs(roundTo(volNum, 3) - roundTo(volNum, 2)) > 0.0001) {
      decimals = 3;
    }
    return formatNumber(roundTo(volNum, decimals), decimals);
  }

  function formatTotalEnergy(totalVal) {
    const r3 = roundTo(totalVal, 3);
    const r2 = roundTo(totalVal, 2);
    return Math.abs(r3 - r2) > 0.0001 ? formatNumber(r3, 3) : formatNumber(r2, 2);
  }

  function getResolvedCurrency(report) {
    const code = String(report.currency_code || 'LKR').trim().toUpperCase() || 'LKR';
    const customName = String(report.currency_name || '').trim();
    if (currencyMap[code] && !customName) {
      return currencyMap[code];
    }
    if (currencyMap[code]) {
      return { code, singular: customName, plural: customName };
    }
    return { code, singular: customName, plural: customName || code };
  }

  function computeNormalizedClientReport(report) {
    const cur = getResolvedCurrency(report);
    const parsedDates = [];
    let totalEnergy = 0;
    let totalDuration = 0;
    let totalAmount = 0;

    const sessions = (report.sessions || []).map((s) => {
      const dateRaw = String(s.date || '').trim();
      const parsed = parseIsoDate(dateRaw);
      if (parsed) parsedDates.push(parsed);

      const volNum = toNum(s.volume_kwh) ?? 0;
      let rateNum = toNum(s.rate);
      let totalNum = toNum(s.total);

      if (totalNum !== null) {
        totalNum = roundTo(totalNum, 2);
        if (rateNum === null) {
          rateNum = volNum > 0 ? roundTo(totalNum / volNum, 2) : 0;
        } else {
          rateNum = roundTo(rateNum, 2);
        }
      } else if (rateNum !== null) {
        rateNum = roundTo(rateNum, 2);
        totalNum = roundTo(volNum * rateNum, 2);
      } else {
        rateNum = 0;
        totalNum = 0;
      }

      const durNum = toNum(s.duration_min);
      const durInt = durNum !== null ? Math.round(durNum) : null;
      const socStart = toNum(s.soc_start);
      const socEnd = toNum(s.soc_end);
      const note = String(s.note || '').trim();

      totalEnergy += volNum;
      if (durInt !== null && durInt > 0) totalDuration += durInt;
      totalAmount = roundTo(totalAmount + totalNum, 2);

      const detailParts = [];
      if (socStart !== null && socEnd !== null) {
        detailParts.push(`${Math.round(socStart)}% → ${Math.round(socEnd)}%`);
      }
      if (durInt !== null && durInt > 0) {
        detailParts.push(`${durInt} min`);
      }
      if (note) {
        detailParts.push(note);
      }

      return {
        date_display: formatDateString(dateRaw) || '—',
        time: String(s.time || '').trim(),
        location: String(s.location || '').trim() || 'Charging Station',
        details_display: detailParts.join(' · '),
        volume_display: formatVolumeDisplay(volNum, s.volume_kwh),
        rate_display: formatNumber(rateNum, 2),
        total_display: formatNumber(totalNum, 2),
      };
    });

    const count = sessions.length;
    const sessionDateOverride = String(report.session_date || '').trim();
    const sessionDateDisplay = sessionDateOverride
      ? formatDateString(sessionDateOverride)
      : formatDateRange(parsedDates);

    const currencyDisplay = cur.singular ? `${cur.code} (${cur.singular})` : cur.code;
    const footerOverride = String(report.footer_note || '').trim();
    const footerText = footerOverride
      ? footerOverride
      : cur.singular
        ? `All amounts in ${cur.plural} (${cur.code})`
        : `All amounts in ${cur.code}`;

    return {
      title: String(report.title || '').trim() || 'EV Charging Sessions',
      report_ref: String(report.report_ref || '').trim(),
      session_date_display: sessionDateDisplay,
      currency_code: cur.code,
      currency_display: currencyDisplay,
      driver: String(report.driver || '').trim(),
      vehicle: String(report.vehicle || '').trim(),
      vehicle_reg: String(report.vehicle_reg || '').trim(),
      job_name: String(report.job_name || '').trim(),
      payment_method: String(report.payment_method || '').trim(),
      show_blank_lines: Boolean(report.show_blank_lines),
      notes: String(report.notes || '').trim(),
      footer_text: footerText,
      sessions,
      session_count: count,
      sessions_logged_display: count === 1 ? '1 Charging Session' : `${count} Charging Sessions`,
      subtotal_label: count === 1 ? 'Subtotal (1 session)' : `Subtotal (${count} sessions)`,
      total_energy_display: formatTotalEnergy(totalEnergy),
      total_duration_display: formatDuration(totalDuration),
      total_amount_display: `${cur.code} ${formatNumber(totalAmount, 2)}`,
    };
  }

  // Must remain 100% structurally identical to templates/report_body.html
  function renderReportHtml(norm) {
    const refHtml = norm.report_ref
      ? `<span class="report-ref-text">${escapeHtml(norm.report_ref)}</span>`
      : norm.show_blank_lines
        ? `<span class="report-blank-line report-blank-line--ref" aria-hidden="true"></span>`
        : '';

    const driverHtml = norm.driver
      ? escapeHtml(norm.driver)
      : norm.show_blank_lines
        ? `<span class="report-blank-line report-blank-line--field" aria-hidden="true"></span>`
        : '—';

    const vehicleHtml = norm.vehicle
      ? escapeHtml(norm.vehicle)
      : norm.show_blank_lines
        ? `<span class="report-blank-line report-blank-line--field" aria-hidden="true"></span>`
        : '—';

    const regRowHtml = norm.vehicle_reg
      ? `<div class="report-card-row">
           <span class="report-card-label">Reg. No.</span>
           <span class="report-card-value">${escapeHtml(norm.vehicle_reg)}</span>
         </div>`
      : '';

    let rightTopHtml = '';
    if (norm.job_name) {
      rightTopHtml = `
        <h2 class="report-card-title">EXPENSE DETAILS</h2>
        <div class="report-card-row">
          <span class="report-card-label">Job / Trip</span>
          <span class="report-card-value">${escapeHtml(norm.job_name)}</span>
        </div>`;
    } else if (norm.show_blank_lines) {
      rightTopHtml = `
        <div class="report-card-row report-card-row--top-blank">
          <span class="report-blank-line report-blank-line--card-top" aria-hidden="true"></span>
        </div>`;
    } else {
      rightTopHtml = `<h2 class="report-card-title">EXPENSE DETAILS</h2>`;
    }

    const paymentRowHtml = (norm.payment_method || norm.show_blank_lines)
      ? `<div class="report-card-row">
           <span class="report-card-label">Payment Method</span>
           <span class="report-card-value">${
             norm.payment_method
               ? escapeHtml(norm.payment_method)
               : `<span class="report-blank-line report-blank-line--field" aria-hidden="true"></span>`
           }</span>
         </div>`
      : '';

    const rowsHtml = norm.sessions.length
      ? norm.sessions
          .map(
            (s) => `
          <tr>
            <td>
              <div class="report-cell-primary">${escapeHtml(s.date_display)}</div>
              ${s.time ? `<div class="report-cell-secondary">${escapeHtml(s.time)}</div>` : ''}
            </td>
            <td>
              <div class="report-cell-primary">${escapeHtml(s.location)}</div>
              ${s.details_display ? `<div class="report-cell-secondary">${escapeHtml(s.details_display)}</div>` : ''}
            </td>
            <td class="col-num">${escapeHtml(s.volume_display)}</td>
            <td class="col-num">${escapeHtml(s.rate_display)}</td>
            <td class="col-num report-cell-total">${escapeHtml(s.total_display)}</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="5" class="report-table-empty">No charging sessions logged yet.</td></tr>`;

    const notesHtml = norm.notes
      ? `<div class="report-notes">${escapeHtml(norm.notes)}</div>`
      : '';

    return `
      <div class="report-page">
        <div class="report-top-bar"></div>

        <header class="report-header">
          <div class="report-header-top">
            <h1 class="report-title">${escapeHtml(norm.title)}</h1>
            <div class="report-ref-wrap">${refHtml}</div>
          </div>

          <div class="report-meta-block">
            <table class="report-meta-table">
              <tbody>
                <tr>
                  <td class="report-meta-label">Session Date</td>
                  <td class="report-meta-value">${escapeHtml(norm.session_date_display)}</td>
                </tr>
                <tr>
                  <td class="report-meta-label">Currency</td>
                  <td class="report-meta-value">${escapeHtml(norm.currency_display)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </header>

        <section class="report-cards">
          <div class="report-card">
            <h2 class="report-card-title">DRIVER &amp; VEHICLE</h2>
            <div class="report-card-row">
              <span class="report-card-label">Driver</span>
              <span class="report-card-value">${driverHtml}</span>
            </div>
            <div class="report-card-row">
              <span class="report-card-label">Vehicle</span>
              <span class="report-card-value">${vehicleHtml}</span>
            </div>
            ${regRowHtml}
          </div>

          <div class="report-card">
            ${rightTopHtml}
            ${paymentRowHtml}
            <div class="report-card-row">
              <span class="report-card-label">Sessions Logged</span>
              <span class="report-card-value">${escapeHtml(norm.sessions_logged_display)}</span>
            </div>
          </div>
        </section>

        <h2 class="report-section-title">Itemized Charging Sessions</h2>

        <table class="report-table">
          <thead>
            <tr>
              <th class="col-date">Date &amp; Time</th>
              <th class="col-location">Charging Location &amp; Details</th>
              <th class="col-num col-vol">Volume<br>(kWh)</th>
              <th class="col-num col-rate">Rate<br>(${escapeHtml(norm.currency_code)}/kWh)</th>
              <th class="col-num col-total">Total<br>(${escapeHtml(norm.currency_code)})</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>

        <section class="report-summary">
          <div class="report-totals-card">
            <h2 class="report-card-title">SESSION TOTALS</h2>
            <div class="report-totals-grid">
              <div>
                <div class="report-metric-label">Total Energy</div>
                <div class="report-metric-value">${escapeHtml(norm.total_energy_display)} kWh</div>
              </div>
              <div>
                <div class="report-metric-label">Total Duration</div>
                <div class="report-metric-value">${escapeHtml(norm.total_duration_display)}</div>
              </div>
            </div>
            ${notesHtml}
          </div>

          <div class="report-amount-box">
            <div class="report-subtotal-row">
              <span class="report-subtotal-label">${escapeHtml(norm.subtotal_label)}</span>
              <span class="report-subtotal-value">${escapeHtml(norm.total_amount_display)}</span>
            </div>
            <div class="report-grand-total">
              <span class="report-grand-label">Total Amount Due</span>
              <span class="report-grand-value">${escapeHtml(norm.total_amount_display)}</span>
            </div>
          </div>
        </section>

        <footer class="report-footer">
          <span>${escapeHtml(norm.footer_text)}</span>
        </footer>
      </div>`;
  }

  function updatePreviewAndSummaries() {
    const norm = computeNormalizedClientReport(state);
    const html = renderReportHtml(norm);
    els.previewMount.innerHTML = html;
    els.printHost.innerHTML = html;

    els.summaryChips.innerHTML = `
      <span class="summary-chip">${norm.session_count} ${norm.session_count === 1 ? 'session' : 'sessions'}</span>
      <span class="summary-chip">${escapeHtml(norm.total_energy_display)} kWh</span>
      <span class="summary-chip">${escapeHtml(norm.total_duration_display)}</span>
      <span class="summary-chip summary-chip--strong">${escapeHtml(norm.total_amount_display)}</span>
    `;

    applyPreviewScale();
    scheduleDraftSave();
  }

  function applyPreviewScale() {
    const paper = els.previewMount.querySelector('.report-page');
    if (!paper) return;
    const naturalWidth = paper.offsetWidth || 794;
    const naturalHeight = paper.offsetHeight || 1123;

    let scale = 1;
    if (currentZoom === 'fit') {
      const availWidth = Math.max(260, els.previewScroll.clientWidth - 44);
      scale = Math.min(1, availWidth / naturalWidth);
    } else {
      scale = Number(currentZoom) || 1;
    }

    els.previewPaperFrame.style.width = `${naturalWidth}px`;
    els.previewPaperFrame.style.transform = `scale(${scale})`;
    els.previewScaleShell.style.width = `${Math.ceil(naturalWidth * scale)}px`;
    els.previewScaleShell.style.height = `${Math.ceil(naturalHeight * scale)}px`;
  }

  function getExportPayload() {
    const copy = deepClone(state);
    copy.sessions = (copy.sessions || []).map((s) => {
      const { _calcMode, ...clean } = s;
      return clean;
    });
    return copy;
  }

  function scheduleDraftSave() {
    els.draftStatus.textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_DRAFT_KEY, JSON.stringify(state));
        rememberStations(state.sessions);
        els.draftStatus.textContent = 'Auto-saved';
      } catch {
        els.draftStatus.textContent = 'Unsaved';
      }
    }, 250);
  }

  function getSavedStations() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_STATIONS_KEY) || '[]');
      if (Array.isArray(raw)) return raw;
    } catch {
      // ignore
    }
    return [];
  }

  function rememberStations(sessions) {
    const set = new Set(DEFAULT_STATIONS);
    getSavedStations().forEach((s) => set.add(s));
    (sessions || []).forEach((s) => {
      const loc = String(s.location || '').trim();
      if (loc) set.add(loc);
    });
    const list = Array.from(set).slice(0, 40);
    try {
      localStorage.setItem(STORAGE_STATIONS_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
    els.stationSuggestions.innerHTML = list
      .map((loc) => `<option value="${escapeHtml(loc)}"></option>`)
      .join('');
  }

  function syncMetadataInputsFromState() {
    els.title.value = state.title || '';
    els.reportRef.value = state.report_ref || '';
    els.driver.value = state.driver || '';
    els.vehicle.value = state.vehicle || '';
    els.jobName.value = state.job_name || '';
    els.paymentMethod.value = state.payment_method || '';
    els.sessionDate.value = state.session_date || '';
    els.vehicleReg.value = state.vehicle_reg || '';
    els.footerNote.value = state.footer_note || '';
    els.notes.value = state.notes || '';
    els.showBlankLines.checked = Boolean(state.show_blank_lines);

    const code = String(state.currency_code || 'LKR').toUpperCase();
    if (currencyMap[code] && !state.currency_name) {
      els.currencySelect.value = code;
      els.customCurrencyRow.hidden = true;
    } else {
      els.currencySelect.value = 'CUSTOM';
      els.customCurrencyRow.hidden = false;
      els.customCode.value = code;
      els.customName.value = state.currency_name || '';
    }
  }

  function formatSessionMiniSummary(s) {
    const loc = String(s.location || '').trim() || 'Untitled station';
    const cur = getResolvedCurrency(state).code;
    const totalNum = toNum(s.total);
    const totalStr = totalNum !== null ? `${cur} ${formatNumber(roundTo(totalNum, 2), 2)}` : `${cur} 0.00`;
    return `${loc} · ${totalStr}`;
  }

  function renderSessionsEditor() {
    const curCode = getResolvedCurrency(state).code;
    if (!state.sessions || state.sessions.length === 0) {
      els.sessionsList.innerHTML = `
        <div class="empty-sessions-box">
          No charging sessions yet. Click <strong>+ Add Session</strong> to log your first EV charge.
        </div>`;
      return;
    }

    els.sessionsList.innerHTML = state.sessions
      .map((s, idx) => {
        const mode = s._calcMode || 'from-rate';
        const rateAutoTag = mode === 'from-total' ? '<span class="auto-pill">auto</span>' : '';
        const totalAutoTag = mode === 'from-rate' ? '<span class="auto-pill">auto</span>' : '';

        return `
          <div class="session-card" data-idx="${idx}">
            <div class="session-card-head">
              <div class="session-card-title">
                <span class="session-index">#${idx + 1}</span>
                <span class="session-mini-summary" data-role="mini-summary">${escapeHtml(formatSessionMiniSummary(s))}</span>
              </div>
              <div class="session-card-actions">
                <button type="button" class="icon-btn" data-action="up" title="Move up" ${idx === 0 ? 'disabled' : ''}>↑</button>
                <button type="button" class="icon-btn" data-action="down" title="Move down" ${idx === state.sessions.length - 1 ? 'disabled' : ''}>↓</button>
                <button type="button" class="icon-btn" data-action="duplicate" title="Duplicate session">⧉</button>
                <button type="button" class="icon-btn icon-btn--danger" data-action="delete" title="Remove session">✕</button>
              </div>
            </div>

            <div class="form-grid form-grid--date-loc">
              <label class="field">
                <span class="field-label">Date</span>
                <input type="date" data-field="date" value="${escapeHtml(s.date || '')}">
              </label>
              <label class="field">
                <span class="field-label">Time</span>
                <input type="time" data-field="time" value="${escapeHtml(s.time || '')}">
              </label>
              <label class="field">
                <span class="field-label">Charging Location</span>
                <input type="text" data-field="location" list="station-suggestions" placeholder="e.g. S.L.A.M. Power Solutions" value="${escapeHtml(s.location || '')}">
              </label>
            </div>

            <div class="form-grid form-grid--soc">
              <label class="field">
                <span class="field-label">Start SoC %</span>
                <input type="number" class="num-input" data-field="soc_start" min="0" max="100" step="1" placeholder="18" value="${escapeHtml(s.soc_start ?? '')}">
              </label>
              <label class="field">
                <span class="field-label">End SoC %</span>
                <input type="number" class="num-input" data-field="soc_end" min="0" max="100" step="1" placeholder="100" value="${escapeHtml(s.soc_end ?? '')}">
              </label>
              <label class="field">
                <span class="field-label">Duration (min)</span>
                <input type="number" class="num-input" data-field="duration_min" min="0" step="1" placeholder="55" value="${escapeHtml(s.duration_min ?? '')}">
              </label>
              <label class="field">
                <span class="field-label">Detail Note <span class="opt">(opt)</span></span>
                <input type="text" data-field="note" placeholder="e.g. DC 60kW" value="${escapeHtml(s.note || '')}">
              </label>
            </div>

            <div class="form-grid form-grid--3">
              <label class="field">
                <span class="field-label">Volume (kWh)</span>
                <input type="number" class="num-input" data-field="volume_kwh" min="0" step="any" placeholder="28.21" value="${escapeHtml(s.volume_kwh ?? '')}">
              </label>
              <label class="field">
                <span class="field-label">
                  <span>Rate (${escapeHtml(curCode)}/kWh)</span>
                  <span data-role="rate-badge">${rateAutoTag}</span>
                </span>
                <input type="number" class="num-input" data-field="rate" min="0" step="any" placeholder="95.65" value="${escapeHtml(s.rate ?? '')}">
              </label>
              <label class="field">
                <span class="field-label">
                  <span>Total (${escapeHtml(curCode)})</span>
                  <span data-role="total-badge">${totalAutoTag}</span>
                </span>
                <input type="number" class="num-input" data-field="total" min="0" step="any" placeholder="2698.28" value="${escapeHtml(s.total ?? '')}">
              </label>
            </div>
          </div>`;
      })
      .join('');
  }

  function updateSessionCardCalcBadges(cardEl, mode) {
    const rateBadge = cardEl.querySelector('[data-role="rate-badge"]');
    const totalBadge = cardEl.querySelector('[data-role="total-badge"]');
    if (rateBadge) {
      rateBadge.innerHTML = mode === 'from-total' ? '<span class="auto-pill">auto</span>' : '';
    }
    if (totalBadge) {
      totalBadge.innerHTML = mode === 'from-rate' ? '<span class="auto-pill">auto</span>' : '';
    }
  }

  function handleSessionInput(e) {
    const input = e.target;
    const field = input.dataset.field;
    if (!field) return;

    const cardEl = input.closest('.session-card');
    if (!cardEl) return;
    const idx = Number(cardEl.dataset.idx);
    const session = state.sessions[idx];
    if (!session) return;

    session[field] = input.value;

    const vol = toNum(session.volume_kwh);
    const rate = toNum(session.rate);
    const total = toNum(session.total);

    if (field === 'rate') {
      session._calcMode = 'from-rate';
      updateSessionCardCalcBadges(cardEl, session._calcMode);
      if (vol !== null && rate !== null) {
        const computedTotal = roundTo(vol * rate, 2).toFixed(2);
        session.total = computedTotal;
        const totalInput = cardEl.querySelector('input[data-field="total"]');
        if (totalInput) totalInput.value = computedTotal;
      }
    } else if (field === 'total') {
      session._calcMode = 'from-total';
      updateSessionCardCalcBadges(cardEl, session._calcMode);
      if (vol !== null && vol > 0 && total !== null) {
        const computedRate = roundTo(total / vol, 2).toFixed(2);
        session.rate = computedRate;
        const rateInput = cardEl.querySelector('input[data-field="rate"]');
        if (rateInput) rateInput.value = computedRate;
      }
    } else if (field === 'volume_kwh') {
      const mode = session._calcMode || 'from-rate';
      if (mode === 'from-rate' && vol !== null && rate !== null) {
        const computedTotal = roundTo(vol * rate, 2).toFixed(2);
        session.total = computedTotal;
        const totalInput = cardEl.querySelector('input[data-field="total"]');
        if (totalInput) totalInput.value = computedTotal;
      } else if (mode === 'from-total' && vol !== null && vol > 0 && total !== null) {
        const computedRate = roundTo(total / vol, 2).toFixed(2);
        session.rate = computedRate;
        const rateInput = cardEl.querySelector('input[data-field="rate"]');
        if (rateInput) rateInput.value = computedRate;
      }
    }

    const mini = cardEl.querySelector('[data-role="mini-summary"]');
    if (mini) {
      mini.textContent = formatSessionMiniSummary(session);
    }

    updatePreviewAndSummaries();
  }

  function handleSessionAction(e) {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const cardEl = btn.closest('.session-card');
    if (!cardEl) return;
    const idx = Number(cardEl.dataset.idx);
    const action = btn.dataset.action;

    if (action === 'up' && idx > 0) {
      const [item] = state.sessions.splice(idx, 1);
      state.sessions.splice(idx - 1, 0, item);
    } else if (action === 'down' && idx < state.sessions.length - 1) {
      const [item] = state.sessions.splice(idx, 1);
      state.sessions.splice(idx + 1, 0, item);
    } else if (action === 'duplicate') {
      const clone = deepClone(state.sessions[idx]);
      state.sessions.splice(idx + 1, 0, clone);
    } else if (action === 'delete') {
      state.sessions.splice(idx, 1);
    } else {
      return;
    }

    renderSessionsEditor();
    updatePreviewAndSummaries();
  }

  function addNewSession() {
    const last = state.sessions[state.sessions.length - 1];
    state.sessions.push({
      date: (last && last.date) || todayIso(),
      time: '',
      location: '',
      soc_start: '',
      soc_end: '',
      duration_min: '',
      volume_kwh: '',
      rate: (last && last.rate) || '',
      total: '',
      note: '',
      _calcMode: 'from-rate',
    });
    renderSessionsEditor();
    updatePreviewAndSummaries();

    const cards = els.sessionsList.querySelectorAll('.session-card');
    const newest = cards[cards.length - 1];
    if (newest) {
      newest.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const locInput = newest.querySelector('input[data-field="location"]');
      if (locInput) locInput.focus();
    }
  }

  function loadState(newState, toastMsg) {
    state = deepClone(newState);
    if (!Array.isArray(state.sessions)) state.sessions = [];
    state.sessions.forEach((s) => {
      if (!s._calcMode) {
        s._calcMode = toNum(s.total) !== null ? 'from-total' : 'from-rate';
      }
    });
    syncMetadataInputsFromState();
    renderSessionsEditor();
    rememberStations(state.sessions);
    updatePreviewAndSummaries();
    if (toastMsg) showToast(toastMsg);
  }

  function startNewReport() {
    const blank = {
      title: 'EV Charging Sessions',
      report_ref: '',
      session_date: '',
      currency_code: state.currency_code || 'LKR',
      currency_name: state.currency_name || '',
      driver: state.driver || '',
      vehicle: state.vehicle || '',
      vehicle_reg: state.vehicle_reg || '',
      job_name: '',
      payment_method: state.payment_method || '',
      show_blank_lines: state.show_blank_lines !== undefined ? state.show_blank_lines : true,
      footer_note: '',
      notes: '',
      sessions: [
        {
          date: todayIso(),
          time: '',
          location: '',
          soc_start: '',
          soc_end: '',
          duration_min: '',
          volume_kwh: '',
          rate: '',
          total: '',
          note: '',
          _calcMode: 'from-rate',
        },
      ],
    };
    loadState(blank, 'Started a new blank report (driver & vehicle kept).');
  }

  // Saved Reports (localStorage)
  function getSavedReports() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_SAVED_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function setSavedReports(list) {
    localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify(list));
    els.savedCountBadge.textContent = String(list.length);
  }

  function renderSavedModalList() {
    const list = getSavedReports();
    els.savedCountBadge.textContent = String(list.length);
    if (list.length === 0) {
      els.savedList.innerHTML = `<div class="saved-empty">No saved reports yet. Give your current report a name above to save it locally.</div>`;
      return;
    }

    els.savedList.innerHTML = list
      .map((item) => {
        const dt = new Date(item.savedAt).toLocaleString();
        return `
          <div class="saved-item" data-id="${escapeHtml(item.id)}">
            <div>
              <div class="saved-item-name">${escapeHtml(item.name)}</div>
              <div class="saved-item-meta">${escapeHtml(item.summary)} · Saved ${escapeHtml(dt)}</div>
            </div>
            <div class="saved-item-actions">
              <button type="button" class="btn btn-secondary" data-saved-action="load">Load</button>
              <button type="button" class="icon-btn icon-btn--danger" data-saved-action="delete" title="Delete">✕</button>
            </div>
          </div>`;
      })
      .join('');
  }

  function openSavedModal() {
    const norm = computeNormalizedClientReport(state);
    const defaultName = (state.job_name || state.report_ref || norm.title) + ' – ' + norm.session_date_display;
    els.saveReportName.value = defaultName;
    renderSavedModalList();
    els.savedModal.hidden = false;
    els.saveReportName.focus();
  }

  function closeSavedModal() {
    els.savedModal.hidden = true;
  }

  function saveCurrentSnapshot() {
    const name = els.saveReportName.value.trim();
    if (!name) {
      showToast('Please enter a name for the report.', true);
      return;
    }
    const norm = computeNormalizedClientReport(state);
    const list = getSavedReports();
    const entry = {
      id: String(Date.now()),
      name,
      savedAt: new Date().toISOString(),
      summary: `${norm.session_count} sessions · ${norm.total_amount_display}`,
      data: getExportPayload(),
    };
    list.unshift(entry);
    setSavedReports(list);
    renderSavedModalList();
    showToast(`Saved "${name}".`);
  }

  // Export PDF
  async function exportPdf() {
    if (!config.pdfBackendAvailable) {
      showToast('Server PDF engine unavailable — opening browser Print / Save PDF.');
      window.print();
      return;
    }

    const btn = els.btnExportPdf;
    btn.disabled = true;
    btn.classList.add('is-loading');

    try {
      const res = await fetch('/api/export-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(getExportPayload()),
      });

      if (!res.ok) {
        let errMsg = `Export failed (${res.status})`;
        try {
          const errJson = await res.json();
          if (errJson && errJson.error) errMsg = errJson.error;
        } catch {
          // ignore
        }
        throw new Error(errMsg);
      }

      const blob = await res.blob();
      const filename =
        res.headers.get('X-Report-Filename') || 'EV_Charging_Expense_Report.pdf';

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast(`Exported ${filename}`);
    } catch (err) {
      showToast(err.message || 'Could not export PDF.', true);
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-loading');
    }
  }

  function exportJson() {
    const norm = computeNormalizedClientReport(state);
    const payload = getExportPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const base = (state.job_name || state.report_ref || norm.title || 'ev_report')
      .replace(/[^A-Za-z0-9._-]+/g, '_');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    showToast('Exported report JSON.');
  }

  function importJsonFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) {
          throw new Error('JSON file must contain a report object with a sessions array.');
        }
        loadState(parsed, `Imported "${file.name}".`);
      } catch (err) {
        showToast(err.message || 'Invalid JSON file.', true);
      }
    };
    reader.readAsText(file);
  }

  function bindEvents() {
    const bindField = (el, key, isCheckbox = false) => {
      el.addEventListener(isCheckbox ? 'change' : 'input', () => {
        state[key] = isCheckbox ? el.checked : el.value;
        updatePreviewAndSummaries();
      });
    };

    bindField(els.title, 'title');
    bindField(els.reportRef, 'report_ref');
    bindField(els.driver, 'driver');
    bindField(els.vehicle, 'vehicle');
    bindField(els.jobName, 'job_name');
    bindField(els.paymentMethod, 'payment_method');
    bindField(els.sessionDate, 'session_date');
    bindField(els.vehicleReg, 'vehicle_reg');
    bindField(els.footerNote, 'footer_note');
    bindField(els.notes, 'notes');
    bindField(els.showBlankLines, 'show_blank_lines', true);

    els.currencySelect.addEventListener('change', () => {
      if (els.currencySelect.value === 'CUSTOM') {
        els.customCurrencyRow.hidden = false;
        state.currency_code = els.customCode.value.trim().toUpperCase() || 'USD';
        state.currency_name = els.customName.value.trim();
      } else {
        els.customCurrencyRow.hidden = true;
        state.currency_code = els.currencySelect.value;
        state.currency_name = '';
      }
      renderSessionsEditor();
      updatePreviewAndSummaries();
    });

    els.customCode.addEventListener('input', () => {
      state.currency_code = els.customCode.value.trim().toUpperCase() || 'LKR';
      renderSessionsEditor();
      updatePreviewAndSummaries();
    });

    els.customName.addEventListener('input', () => {
      state.currency_name = els.customName.value.trim();
      updatePreviewAndSummaries();
    });

    els.sessionsList.addEventListener('input', handleSessionInput);
    els.sessionsList.addEventListener('click', handleSessionAction);

    document.getElementById('btn-add-session').addEventListener('click', addNewSession);
    document.getElementById('btn-add-session-bottom').addEventListener('click', addNewSession);

    document.getElementById('btn-load-sample').addEventListener('click', () => {
      loadState(config.sampleReport, 'Loaded Matara Job sample report.');
    });

    document.getElementById('btn-new-report').addEventListener('click', startNewReport);
    document.getElementById('btn-saved-reports').addEventListener('click', openSavedModal);
    document.getElementById('btn-close-saved').addEventListener('click', closeSavedModal);
    document.getElementById('btn-save-snapshot').addEventListener('click', saveCurrentSnapshot);

    els.savedModal.addEventListener('click', (e) => {
      if (e.target === els.savedModal) closeSavedModal();
    });

    els.savedList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-saved-action]');
      if (!btn) return;
      const itemEl = btn.closest('.saved-item');
      const id = itemEl && itemEl.dataset.id;
      const action = btn.dataset.savedAction;
      const list = getSavedReports();
      const found = list.find((r) => r.id === id);
      if (!found) return;

      if (action === 'load') {
        loadState(found.data, `Loaded "${found.name}".`);
        closeSavedModal();
      } else if (action === 'delete') {
        setSavedReports(list.filter((r) => r.id !== id));
        renderSavedModalList();
        showToast(`Deleted "${found.name}".`);
      }
    });

    document.getElementById('btn-export-json').addEventListener('click', exportJson);
    document.getElementById('btn-import-json').addEventListener('click', () => {
      els.jsonFileInput.value = '';
      els.jsonFileInput.click();
    });
    els.jsonFileInput.addEventListener('change', (e) => {
      importJsonFile(e.target.files && e.target.files[0]);
    });

    els.btnPrint.addEventListener('click', () => window.print());
    els.btnExportPdf.addEventListener('click', exportPdf);

    // Zoom controls
    document.querySelectorAll('.zoom-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.zoom-btn').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        currentZoom = btn.dataset.zoom;
        applyPreviewScale();
      });
    });

    // Mobile tabs
    document.querySelectorAll('.mobile-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.mobile-tab').forEach((t) => {
          t.classList.remove('is-active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('is-active');
        tab.setAttribute('aria-selected', 'true');
        const target = tab.dataset.tab;
        document.getElementById('editor-pane').classList.toggle('is-tab-active', target === 'editor');
        document.getElementById('preview-pane').classList.toggle('is-tab-active', target === 'preview');
        if (target === 'preview') {
          requestAnimationFrame(applyPreviewScale);
        }
      });
    });

    // Responsive preview scaling
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => applyPreviewScale());
      ro.observe(els.previewScroll);
    } else {
      window.addEventListener('resize', applyPreviewScale);
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.savedModal.hidden) {
        closeSavedModal();
      }
    });
  }

  function init() {
    bindEvents();
    els.savedCountBadge.textContent = String(getSavedReports().length);

    let initial = null;
    try {
      const raw = localStorage.getItem(STORAGE_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.sessions)) {
          initial = parsed;
        }
      }
    } catch {
      initial = null;
    }

    loadState(initial || config.sampleReport);
  }

  init();
})();
