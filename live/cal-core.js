// 月曆與儀表板共用：資料整理規則（重要性、預期值快照、過去場次去重、走勢序列、筆記連結）
// 改月曆規則只改這裡，月曆.html 與 儀表板.html 一起生效。
"use strict";
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const NOW = new Date(2026, 11, 19, 12);  // 公開版快照日
const TODAY = iso(NOW);
const WD = "日一二三四五六";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = u => /^https?:\/\/[^\s"'<>]+$/.test(u || "") ? esc(u) : "";

// 跟 Obsidian 版月曆同一套色，改成國家小標籤
const COUNTRY_BG = {
  "美國": "#dbeafe", "台灣": "#dcfce7", "中國": "#fef3a0", "歐元區": "#ede9fe",
  "英國": "#fce7f3", "日本": "#ffedd5", "香港": "#fee2e2", "新加坡": "#ccfbf1", "德國": "#e5e7eb",
};
const HOL_IMPORTANT = new Set(["美國","中國","台灣","香港","新加坡","日本","南韓","印度","澳洲","越南","德國","法國","英國","歐元區"]);

// 重要性：沿用 Obsidian 版規則（基礎重要性＋頻率加權）
const baseLv = { "高": 3, "中": 2, "低": 1 };
const freqBump = { "年": 2, "季": 1, "會議": 1, "月": 0, "週": 0, "日": 0 };
const effOf = (imp, freq) => {
  const s = (baseLv[imp] || 2) + (freqBump[freq] ?? 0);
  return s >= 3 ? "高" : (s === 2 ? "中" : "低");
};
const RANK = { "高": 0, "中": 1, "低": 2 };

function fmtPeriod(s) {
  if (!s || s === "—") return "—";
  return /^\d{4}(-\d{2}){0,2}$/.test(s) ? s.slice(2) : s;
}
function fmtVal(v, unit) {
  if (!v || v === "—") return "—";
  const u = (unit || "").trim();
  if (!u || u === "—" || v.trimEnd().endsWith(u)) return v;
  return `${v}${u === "%" ? "" : " "}${u}`;
}
const pickFc = r => (r.forecast_1w || r.forecast_2w || r.forecast_3w || "").trim();
const toNum = s => {
  const m = String(s || "").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
};
const decimals = s => { const m = String(s || "").match(/\.(\d+)/); return m ? m[1].length : 0; };

let D = null, ROWS = [], OTHER = {}, LINKS = {}, VAULT = "", SERIES = {}, BASIS = {};
const state = { hiOnly: false, hidden: new Set(), sel: null, lo: 0, hi: 0, cur: 0, minIdx: 0, maxIdx: 0, busy: false };

// 欄寬（td 數＝9）：重要性｜國家｜指標｜所屬期｜實際｜對預期｜預期｜前值｜近兩年走勢
const COLS = [16, 66, 180, 72, 100, 70, 92, 92, 132];
const COLGROUP = `<colgroup>${COLS.map(w => `<col style="width:${w}px">`).join("")}</colgroup>`;

function buildLinks(notes) {
  for (const n of notes) {
    const label = n.name.replace(/^\S+\s*/, "");
    if (n.country && n.indicator) LINKS[`${n.country}/${n.indicator}`] = n.path;
    if (n.country) LINKS[`${n.country}/${label}`] ??= n.path;
  }
}
function noteUrl(country, item) {
  let p = LINKS[`${country}/${item}`];
  if (!p && /^核心/.test(item)) p = LINKS[`${country}/${item.replace(/^核心/, "")}`];
  return "";
}

const monthIdx = ds => Number(ds.slice(0, 4)) * 12 + Number(ds.slice(5, 7)) - 1;
const ym = idx => [Math.floor(idx / 12), idx % 12];
const monthKey = idx => { const [y, m] = ym(idx); return `${y}-${pad(m + 1)}`; };

function prepare() {
  const sched = D.schedule;
  const impMap = {}, fcMap = {};
  for (const r of sched) {
    const k = `${r.country}/${r.item}/${r.freq}`;
    impMap[k] ??= r.importance || "中";
    const fc = pickFc(r);
    if (fc) {
      if (r.release_date) fcMap[`${k}@${r.release_date}`] ??= fc;
      if (r.period) fcMap[`${k}#${r.period}`] ??= fc;
    }
  }
  const covered = new Set(), latest = {};
  const rows = [];
  for (const [key, data] of Object.entries(D.indicators)) {
    const [country, item, freq] = key.split("/");
    const sorted = [...data].sort((a, b) => String(a.period).localeCompare(String(b.period)));
    const last = sorted[sorted.length - 1];
    latest[key] = last;
    SERIES[key] = sorted.map(r => ({ p: r.period, v: toNum(r.actual), s: r.actual })).filter(x => x.p && x.v !== null);
    const eff = effOf(impMap[key] || "中", freq);
    for (const row of sorted) {
      const rd = row.release_date || "";
      if (!rd || rd >= TODAY) continue;
      const u = row.unit || last.unit;
      const fc = (row.forecast || "").trim() || fcMap[`${key}@${rd}`] || fcMap[`${key}#${row.period}`] || "";
      covered.add(`${key}@${rd}`); if (row.period) covered.add(`${key}#${row.period}`);
      rows.push({ rd, country, item, freq, eff, period: row.period,
        actual: fmtVal(row.actual, u), forecast: fmtVal(fc, u), previous: fmtVal(row.previous, u),
        rawA: row.actual, rawF: fc, past: true });
    }
  }
  for (const r of sched) {
    const rd = r.release_date || "";
    if (!rd) continue;
    const key = `${r.country}/${r.item}/${r.freq}`;
    const lv = latest[key] || {};
    const unit = lv.unit || "";
    const eff = effOf(r.importance || "中", r.freq);
    const base = { rd, country: r.country, item: r.item, note: r.note || "", freq: r.freq, eff, period: r.period };
    if (rd < TODAY) {
      if (covered.has(`${key}@${rd}`) || (r.period && covered.has(`${key}#${r.period}`))) continue;
      covered.add(`${key}@${rd}`);
      const prev = lv.release_date && lv.release_date < rd ? lv.actual : "";
      rows.push({ ...base, actual: "—", forecast: fmtVal(pickFc(r), unit), previous: fmtVal(prev, unit), past: true, missing: true });
    } else {
      rows.push({ ...base, actual: "", forecast: fmtVal(pickFc(r), unit), previous: fmtVal(lv.actual, unit), est: r.confidence === "推算" });
    }
  }
  rows.sort((a, b) => a.rd.localeCompare(b.rd) || (RANK[a.eff] - RANK[b.eff]) || (a.country === "美國" ? -1 : 0));
  ROWS = rows;

  OTHER = {};
  const add = (d, o) => (OTHER[d] ??= []).push(o);
  for (const e of D.events) if (e.date) add(e.date, { kind: "ev", ...e });
  for (const e of D.fixed) if (e.date) add(e.date, { kind: "fx", ...e });
  for (const h of D.holidays) if (h.date) add(h.date, { kind: "hol", ...h });

  const nowIdx = NOW.getFullYear() * 12 + NOW.getMonth();
  state.minIdx = nowIdx - 4;                      // v10.1：上個月再往回 3 個月
  state.lastRd = rows.length ? rows[rows.length - 1].rd : TODAY;
  state.maxIdx = Math.max(nowIdx + 1, monthIdx(state.lastRd));
  state.lo = nowIdx - 1; state.hi = nowIdx + 1; state.cur = nowIdx;
}



