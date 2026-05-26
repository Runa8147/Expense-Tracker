/* app.js — Expense Tracker frontend */
"use strict";

// ── API helpers ──────────────────────────────────────────────
const API = "/api";

async function apiFetch(path, { method = "GET", body } = {}) {
  const opts = {
    method,
    headers: { "Content-Type": "application/json" },
  };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(API + path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── Utility ──────────────────────────────────────────────────
function fmt(amount) {
  return "₹" + Number(amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(dateStr) {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-");
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${d} ${months[+m - 1]} ${y}`;
}

function escHtml(str) {
  const d = document.createElement("div");
  d.textContent = String(str ?? "");
  return d.innerHTML;
}

// ── Toast ─────────────────────────────────────────────────────
const $toast = document.getElementById("toast");
let _toastTimer;
function showToast(msg, type = "success") {
  $toast.textContent = msg;
  $toast.className = `toast show ${type}`;
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => { $toast.className = "toast hidden"; }, 2800);
}

// ── State ─────────────────────────────────────────────────────
let editingId = null;
let pendingDeleteId = null;
let currentFilters = {};
let summaryPeriod = "monthly";
let summaryPoints = [];
let summaryHoverIndex = -1;

// ── Tabs ─────────────────────────────────────────────────────
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    if (btn.dataset.tab === "summary") loadSummary();
  });
});

// ── Form elements ─────────────────────────────────────────────
const $title  = document.getElementById("f-title");
const $amount = document.getElementById("f-amount");
const $cat    = document.getElementById("f-category");
const $date   = document.getElementById("f-date");
const $note   = document.getElementById("f-note");
const $submit = document.getElementById("submit-btn");
const $cancel = document.getElementById("cancel-edit-btn");
const $formErr = document.getElementById("form-error");

// Default date to today
$date.value = new Date().toISOString().split("T")[0];

function showFormError(msg) {
  $formErr.textContent = msg;
  $formErr.classList.remove("hidden");
}
function clearFormError() {
  $formErr.textContent = "";
  $formErr.classList.add("hidden");
}

function clearForm() {
  $title.value  = "";
  $amount.value = "";
  $cat.value    = "";
  $date.value   = new Date().toISOString().split("T")[0];
  $note.value   = "";
  clearFormError();
}

function setEditMode(expense) {
  editingId = expense.id;
  $title.value  = expense.title;
  $amount.value = expense.amount;
  $cat.value    = expense.category;
  $date.value   = expense.date;
  $note.value   = expense.note || "";
  document.getElementById("form-title").textContent = "Edit Expense";
  $submit.textContent = "✓ Save Changes";
  $cancel.classList.remove("hidden");
  clearFormError();
  $title.focus();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function cancelEdit() {
  editingId = null;
  document.getElementById("form-title").textContent = "Add Expense";
  $submit.textContent = "＋ Add Expense";
  $cancel.classList.add("hidden");
  clearForm();
}
$cancel.addEventListener("click", cancelEdit);

// ── Client-side validation ────────────────────────────────────
function validateForm() {
  const title  = $title.value.trim();
  const amount = parseFloat($amount.value);
  const cat    = $cat.value;
  const date   = $date.value;

  if (!title) return "Title is required.";
  if (title.length > 200) return "Title must be 200 characters or fewer.";
  if (!$amount.value || isNaN(amount) || amount <= 0) return "Enter a valid positive amount.";
  if (amount > 9_999_999) return "Amount is too large.";
  if (!cat) return "Please select a category.";
  if (!date) return "Date is required.";
  const d = new Date(date);
  if (isNaN(d.getTime())) return "Invalid date.";
  if (d.getFullYear() < 2000 || d.getFullYear() > 2100) return "Date year must be between 2000 and 2100.";
  if ($note.value.length > 1000) return "Note must be 1000 characters or fewer.";
  return null;
}

// ── Submit form ───────────────────────────────────────────────
$submit.addEventListener("click", async () => {
  clearFormError();
  const err = validateForm();
  if (err) { showFormError(err); $title.focus(); return; }

  const payload = {
    title:    $title.value.trim(),
    amount:   parseFloat(parseFloat($amount.value).toFixed(2)),
    category: $cat.value,
    date:     $date.value,
    note:     $note.value.trim() || null,
  };

  $submit.disabled = true;
  $submit.textContent = editingId ? "Saving…" : "Adding…";

  try {
    if (editingId) {
      await apiFetch(`/expenses/${editingId}`, { method: "PUT", body: payload });
      showToast("Expense updated ✓");
      cancelEdit();
    } else {
      await apiFetch("/expenses", { method: "POST", body: payload });
      showToast("Expense added ✓");
      clearForm();
    }
    await loadExpenses();
    refreshSummaryIfVisible();
  } catch (e) {
    showFormError(e.message);
  } finally {
    $submit.disabled = false;
    $submit.textContent = editingId ? "✓ Save Changes" : "＋ Add Expense";
  }
});

// ── Load & render expenses ────────────────────────────────────
const $list  = document.getElementById("expense-list");
const $count = document.getElementById("list-count");

async function loadExpenses(filters = currentFilters) {
  $list.innerHTML = `<div class="list-loading">Loading…</div>`;
  const params = new URLSearchParams();
  if (filters.category)  params.set("category",  filters.category);
  if (filters.date_from) params.set("date_from",  filters.date_from);
  if (filters.date_to)   params.set("date_to",    filters.date_to);
  if (filters.title)     params.set("title",       filters.title);

  try {
    const { data } = await apiFetch("/expenses?" + params.toString());
    renderExpenses(data);
  } catch (e) {
    $list.innerHTML = `<div class="list-empty">⚠ ${escHtml(e.message)}</div>`;
  }
}

function renderExpenses(items) {
  $count.textContent = items.length
    ? `${items.length} expense${items.length !== 1 ? "s" : ""}`
    : "";

  if (!items.length) {
    $list.innerHTML = `<div class="list-empty">No expenses found. Add one above!</div>`;
    return;
  }

  $list.innerHTML = items.map(e => `
    <div class="expense-item" data-id="${escHtml(e.id)}">
      <span class="expense-cat-dot cat-${escHtml(e.category)}"></span>
      <div class="expense-body">
        <div class="expense-title">${escHtml(e.title)}</div>
        <div class="expense-meta">
          <span class="cat-pill">${escHtml(e.category)}</span>
          <span>${escHtml(fmtDate(e.date))}</span>
        </div>
        ${e.note ? `<div class="expense-note">${escHtml(e.note)}</div>` : ""}
      </div>
      <div class="expense-right">
        <span class="expense-amount">${escHtml(fmt(e.amount))}</span>
        <div class="expense-actions">
          <button class="btn-edit" data-id="${escHtml(e.id)}">Edit</button>
          <button class="btn-del"  data-id="${escHtml(e.id)}" data-title="${escHtml(e.title)}">Delete</button>
        </div>
      </div>
    </div>
  `).join("");

  // Wire edit buttons
  $list.querySelectorAll(".btn-edit").forEach(btn => {
    btn.addEventListener("click", async () => {
      try {
        const { data } = await apiFetch(`/expenses/${btn.dataset.id}`);
        setEditMode(data);
      } catch (e) {
        showToast(e.message, "error");
      }
    });
  });

  // Wire delete buttons
  $list.querySelectorAll(".btn-del").forEach(btn => {
    btn.addEventListener("click", () => openDeleteModal(btn.dataset.id, btn.dataset.title));
  });
}

// ── Filters ───────────────────────────────────────────────────
document.getElementById("apply-filter-btn").addEventListener("click", () => {
  const from = document.getElementById("fil-from").value;
  const to   = document.getElementById("fil-to").value;
  if (from && to && from > to) {
    showToast("'From' date cannot be after 'To' date.", "error");
    return;
  }
  currentFilters = {
    category:  document.getElementById("fil-cat").value,
    date_from: from,
    date_to:   to,
    title:     document.getElementById("fil-title").value.trim(),
  };
  loadExpenses();
});

document.getElementById("clear-filter-btn").addEventListener("click", () => {
  document.getElementById("fil-cat").value   = "";
  document.getElementById("fil-from").value  = "";
  document.getElementById("fil-to").value    = "";
  document.getElementById("fil-title").value = "";
  currentFilters = {};
  loadExpenses();
});

// Allow Enter key in filter title
document.getElementById("fil-title").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("apply-filter-btn").click();
});

// ── Delete modal ──────────────────────────────────────────────
const $delModal  = document.getElementById("delete-modal");
const $delTitle  = document.getElementById("delete-modal-title");
const $confirmDel = document.getElementById("confirm-delete-btn");
const $cancelDel  = document.getElementById("cancel-delete-btn");

function openDeleteModal(id, title) {
  pendingDeleteId = id;
  $delTitle.textContent = `"${title}"`;
  $delModal.classList.remove("hidden");
}
function closeDeleteModal() {
  pendingDeleteId = null;
  $delModal.classList.add("hidden");
}
$cancelDel.addEventListener("click", closeDeleteModal);
$delModal.addEventListener("click", e => { if (e.target === $delModal) closeDeleteModal(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeDeleteModal(); });

$confirmDel.addEventListener("click", async () => {
  if (!pendingDeleteId) return;
  $confirmDel.disabled = true;
  try {
    await apiFetch(`/expenses/${pendingDeleteId}`, { method: "DELETE" });
    showToast("Expense deleted.");
    closeDeleteModal();
    if (editingId === pendingDeleteId) cancelEdit();
    await loadExpenses();
    refreshSummaryIfVisible();
  } catch (e) {
    showToast(e.message, "error");
    closeDeleteModal();
  } finally {
    $confirmDel.disabled = false;
  }
});

// ── Summary (period chart + total + split) ────────────────────
const $summaryPeriodLabel = document.getElementById("summary-period-label");
const $summaryBody  = document.getElementById("summary-body");
const $summaryErr   = document.getElementById("summary-error");
const $summaryChart = document.getElementById("summary-chart");
const ctxSummary = $summaryChart.getContext("2d");

const CAT_COLORS = {
  Food: "#e07b39", Transport: "#4a90d9", Shopping: "#9b59b6",
  Bills: "#c0392b", Entertainment: "#27ae60", Other: "#95a5a6"
};

function fmtCompact(amount) {
  const n = Number(amount);
  if (n >= 100000) return "₹" + (n / 100000).toFixed(1) + "L";
  if (n >= 1000) return "₹" + (n / 1000).toFixed(1) + "k";
  return "₹" + Math.round(n);
}

function resizeSummaryChart() {
  const wrap = $summaryChart.parentElement;
  const w = wrap.clientWidth;
  const h = 200;
  const dpr = window.devicePixelRatio || 1;
  $summaryChart.width = Math.floor(w * dpr);
  $summaryChart.height = Math.floor(h * dpr);
  $summaryChart.style.width = w + "px";
  $summaryChart.style.height = h + "px";
  ctxSummary.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawSummaryChart() {
  resizeSummaryChart();
  const w = $summaryChart.clientWidth;
  const h = 200;
  const pad = { top: 14, right: 12, bottom: 28, left: 48 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  ctxSummary.clearRect(0, 0, w, h);
  if (!summaryPoints.length) return;

  const values = summaryPoints.map(p => p.total);
  const maxVal = Math.max(...values, 0);
  const yMax = Math.max(maxVal * 1.08, 1);

  const xAt = i => pad.left + (summaryPoints.length === 1 ? plotW / 2 : (i / (summaryPoints.length - 1)) * plotW);
  const yAt = v => pad.top + plotH - (v / yMax) * plotH;

  ctxSummary.strokeStyle = "#e8e4dd";
  ctxSummary.lineWidth = 1;
  const gridLines = 4;
  ctxSummary.font = "10px DM Sans, system-ui, sans-serif";
  ctxSummary.fillStyle = "#999";
  ctxSummary.textAlign = "right";
  for (let g = 0; g <= gridLines; g++) {
    const val = (yMax / gridLines) * g;
    const y = yAt(val);
    ctxSummary.beginPath();
    ctxSummary.moveTo(pad.left, y);
    ctxSummary.lineTo(pad.left + plotW, y);
    ctxSummary.stroke();
    ctxSummary.fillText(fmtCompact(val), pad.left - 6, y + 3);
  }

  const grad = ctxSummary.createLinearGradient(0, pad.top, 0, pad.top + plotH);
  grad.addColorStop(0, "rgba(26, 26, 26, 0.12)");
  grad.addColorStop(1, "rgba(26, 26, 26, 0)");
  ctxSummary.beginPath();
  summaryPoints.forEach((p, i) => {
    const x = xAt(i);
    const y = yAt(p.total);
    if (i === 0) ctxSummary.moveTo(x, y);
    else ctxSummary.lineTo(x, y);
  });
  ctxSummary.lineTo(xAt(summaryPoints.length - 1), pad.top + plotH);
  ctxSummary.lineTo(xAt(0), pad.top + plotH);
  ctxSummary.closePath();
  ctxSummary.fillStyle = grad;
  ctxSummary.fill();

  ctxSummary.beginPath();
  summaryPoints.forEach((p, i) => {
    const x = xAt(i);
    const y = yAt(p.total);
    if (i === 0) ctxSummary.moveTo(x, y);
    else ctxSummary.lineTo(x, y);
  });
  ctxSummary.strokeStyle = "#1a1a1a";
  ctxSummary.lineWidth = 2;
  ctxSummary.lineJoin = "round";
  ctxSummary.lineCap = "round";
  ctxSummary.stroke();

  summaryPoints.forEach((p, i) => {
    const x = xAt(i);
    const y = yAt(p.total);
    const active = i === summaryHoverIndex;
    ctxSummary.beginPath();
    ctxSummary.arc(x, y, active ? 5 : 3, 0, Math.PI * 2);
    ctxSummary.fillStyle = active ? "#c84b31" : "#1a1a1a";
    ctxSummary.fill();
    if (active) {
      ctxSummary.strokeStyle = "#fff";
      ctxSummary.lineWidth = 1.5;
      ctxSummary.stroke();
    }
  });

  const step = summaryPoints.length <= 7 ? 1 : Math.ceil(summaryPoints.length / 6);
  ctxSummary.fillStyle = "#999";
  ctxSummary.textAlign = "center";
  ctxSummary.font = "9px DM Sans, system-ui, sans-serif";
  summaryPoints.forEach((p, i) => {
    if (i % step !== 0 && i !== summaryPoints.length - 1) return;
    ctxSummary.fillText(p.label, xAt(i), h - 8);
  });

  if (summaryHoverIndex >= 0 && summaryPoints[summaryHoverIndex]) {
    const p = summaryPoints[summaryHoverIndex];
    const x = xAt(summaryHoverIndex);
    const y = yAt(p.total);
    ctxSummary.strokeStyle = "rgba(200, 75, 49, 0.35)";
    ctxSummary.lineWidth = 1;
    ctxSummary.setLineDash([4, 4]);
    ctxSummary.beginPath();
    ctxSummary.moveTo(x, pad.top);
    ctxSummary.lineTo(x, pad.top + plotH);
    ctxSummary.stroke();
    ctxSummary.setLineDash([]);

    const tip = `${p.label}: ${fmt(p.total)}`;
    ctxSummary.font = "11px DM Sans, system-ui, sans-serif";
    const tw = ctxSummary.measureText(tip).width + 12;
    let tx = x - tw / 2;
    tx = Math.max(pad.left, Math.min(tx, pad.left + plotW - tw));
    const ty = Math.max(4, y - 28);
    ctxSummary.fillStyle = "#1a1a1a";
    if (ctxSummary.roundRect) {
      ctxSummary.beginPath();
      ctxSummary.roundRect(tx, ty, tw, 22, 4);
      ctxSummary.fill();
    } else {
      ctxSummary.fillRect(tx, ty, tw, 22);
    }
    ctxSummary.fillStyle = "#fff";
    ctxSummary.textAlign = "center";
    ctxSummary.fillText(tip, tx + tw / 2, ty + 15);
  }
}

function chartIndexFromEvent(evt) {
  if (!summaryPoints.length) return -1;
  const rect = $summaryChart.getBoundingClientRect();
  const x = evt.clientX - rect.left;
  const pad = { left: 48, right: 12 };
  const plotW = rect.width - pad.left - pad.right;
  if (plotW <= 0) return -1;
  const ratio = (x - pad.left) / plotW;
  const idx = Math.round(ratio * (summaryPoints.length - 1));
  return Math.max(0, Math.min(summaryPoints.length - 1, idx));
}

$summaryChart.addEventListener("mousemove", evt => {
  const idx = chartIndexFromEvent(evt);
  if (idx !== summaryHoverIndex) {
    summaryHoverIndex = idx;
    drawSummaryChart();
  }
});
$summaryChart.addEventListener("mouseleave", () => {
  summaryHoverIndex = -1;
  drawSummaryChart();
});

document.querySelectorAll(".summary-period-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".summary-period-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    summaryPeriod = btn.dataset.period;
    loadSummary();
  });
});

window.addEventListener("resize", () => {
  if (document.getElementById("tab-summary").classList.contains("active") && summaryPoints.length) {
    drawSummaryChart();
  }
});

function renderSummaryDetails({ total, count, breakdown, title }) {
  $summaryPeriodLabel.textContent = title;

  const breakdownHtml = !count
    ? `<div class="summary-empty">No expenses in this period.</div>`
    : (() => {
        const sorted = Object.entries(breakdown).sort((a, b) => b[1] - a[1]);
        const maxAmt = sorted[0]?.[1] || 1;
        return `
          <h3 class="breakdown-heading">By category</h3>
          <div class="breakdown-list">
            ${sorted.map(([cat, amt]) => `
              <div class="breakdown-row">
                <span class="expense-cat-dot cat-${escHtml(cat)}"></span>
                <span class="breakdown-cat">${escHtml(cat)}</span>
                <div class="breakdown-bar-track">
                  <div class="breakdown-bar-fill" style="width:${((amt / maxAmt) * 100).toFixed(1)}%; background:${CAT_COLORS[cat] || '#999'}"></div>
                </div>
                <span class="breakdown-amt">${fmt(amt)}</span>
              </div>
            `).join("")}
          </div>`;
      })();

  $summaryBody.innerHTML = `
    <div class="summary-total-block">
      <div>
        <div class="summary-total-label">Total spent</div>
        <div class="summary-count">${count} expense${count !== 1 ? "s" : ""}</div>
      </div>
      <div class="summary-total-value">${fmt(total)}</div>
    </div>
    ${breakdownHtml}
  `;
}

async function loadSummary() {
  $summaryBody.innerHTML = `<div class="list-loading">Loading…</div>`;
  $summaryErr.classList.add("hidden");
  try {
    const data = await apiFetch(`/summary?period=${summaryPeriod}`);
    summaryPoints = data.points || [];
    summaryHoverIndex = -1;
    drawSummaryChart();
    renderSummaryDetails(data);
  } catch (e) {
    summaryPoints = [];
    $summaryBody.innerHTML = "";
    $summaryErr.textContent = e.message;
    $summaryErr.classList.remove("hidden");
  }
}

function refreshSummaryIfVisible() {
  if (document.getElementById("tab-summary").classList.contains("active")) {
    loadSummary();
  }
}

// ── Init ──────────────────────────────────────────────────────
loadExpenses();
