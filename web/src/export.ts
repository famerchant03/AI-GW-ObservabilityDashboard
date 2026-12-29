import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

export interface Col<T = any> {
  key: string;
  label: string;
  fmt?: (v: any, row: T) => string;
  align?: "left" | "right";
  render?: (v: any, row: T) => React.ReactNode;
}

const cell = <T,>(c: Col<T>, row: any) => (c.fmt ? c.fmt(row[c.key], row) : String(row[c.key] ?? ""));

function download(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");

export function exportCsv<T>(name: string, cols: Col<T>[], rows: T[]) {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = [cols.map((c) => esc(c.label)).join(","), ...rows.map((r) => cols.map((c) => esc(cell(c, r))).join(","))];
  download(`${name}-${stamp()}.csv`, new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" }));
}

// ---------- Styled PDF export ----------
type RGB = [number, number, number];
const C = {
  navy: [15, 32, 63] as RGB, navy2: [30, 58, 115] as RGB, blue: [31, 111, 235] as RGB, teal: [20, 160, 140] as RGB, violet: [124, 77, 255] as RGB, amber: [232, 150, 20] as RGB,
  ink: [33, 41, 54] as RGB, grey: [110, 120, 135] as RGB, line: [222, 228, 238] as RGB, zebra: [246, 248, 252] as RGB, card: [240, 245, 255] as RGB,
  good: [30, 140, 70] as RGB, warn: [190, 120, 0] as RGB, bad: [200, 45, 45] as RGB,
};
const ACCENTS: RGB[] = [C.blue, C.teal, C.violet, C.amber];

// Core PDF fonts only support Latin-1; keep text readable instead of garbled.
const clean = (s: string) =>
  String(s ?? "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u203A\u00BB]/g, ">")
    .replace(/\u2192/g, "->")
    .replace(/\u2265/g, ">=")
    .replace(/\u2264/g, "<=")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2022\u2026]/g, "")
    .replace(/\s{2,}/g, " ");

const num = (raw: any, shown: string): number | null => {
  if (typeof raw === "number" && isFinite(raw)) return raw;
  const m = /^[^0-9-]*(-?[\d,]*\.?\d+)\s*([KMBkmb])?/.exec(shown.trim());
  if (!m) return null;
  const mult = ({ k: 1e3, m: 1e6, b: 1e9 } as any)[(m[2] ?? "").toLowerCase()] ?? 1;
  const v = parseFloat(m[1].replace(/,/g, "")) * mult;
  return isFinite(v) ? v : null;
};

const statusColor = (v: string): RGB | null => {
  const s = v.trim().toLowerCase();
  if (/^(ok|healthy|closed|within|success|active|enabled|good|under)\b/.test(s)) return C.good;
  if (/^(near|warn|warning|half-open|half open|throttled|watch|degraded)\b/.test(s)) return C.warn;
  if (/^(over|exceeded|breach|critical|error|failed|failure|open|blocked|disabled|bad)\b/.test(s)) return C.bad;
  return null;
};

// Rasterise the official logo once so jsPDF can embed it.
let logoCache: Promise<string | null> | null = null;
function loadLogo(): Promise<string | null> {
  if (!logoCache) {
    logoCache = (async () => {
      try {
        const svg = (await (await fetch("/ai-gateway.svg")).text()).replace("<svg ", '<svg width="384" height="384" ');
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        const img = new Image();
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
        const cv = document.createElement("canvas");
        cv.width = cv.height = 384;
        cv.getContext("2d")!.drawImage(img, 0, 0, 384, 384);
        URL.revokeObjectURL(url);
        return cv.toDataURL("image/png");
      } catch { return null; }
    })();
  }
  return logoCache;
}

const logoTile = (doc: jsPDF, logo: string | null, x: number, y: number, size: number, pad = 5) => {
  if (!logo) return;
  doc.setFillColor(255, 255, 255); doc.roundedRect(x, y, size, size, 6, 6, "F");
  doc.addImage(logo, "PNG", x + pad, y + pad, size - pad * 2, size - pad * 2);
};

const nowText = () => new Date().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function pageFrame(doc: jsPDF, title: string, subtitle: string, logo: string | null) {
  const W = doc.internal.pageSize.getWidth();
  doc.setFillColor(...C.navy); doc.rect(0, 0, W, 96, "F");
  doc.setFillColor(...C.blue); doc.rect(0, 96, W * 0.6, 4, "F");
  doc.setFillColor(...C.violet); doc.rect(W * 0.6, 96, W * 0.4, 4, "F");
  logoTile(doc, logo, 40, 22, 52);
  const x = logo ? 106 : 40;
  doc.setTextColor(150, 185, 245); doc.setFont("helvetica", "bold"); doc.setFontSize(8.5);
  doc.text("AI GATEWAY OBSERVABILITY", x, 34, { charSpace: 1.2 });
  doc.setTextColor(255, 255, 255); doc.setFontSize(20);
  doc.text(clean(title), x, 60, { maxWidth: W - x - 40 });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(200, 214, 240);
  doc.text(clean(subtitle), x, 80, { maxWidth: W - x - 40 });
}

function coverPage(doc: jsPDF, title: string, subtitle: string, logo: string | null, toc: string[]) {
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  // stepped vertical gradient
  const steps = 60;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    doc.setFillColor(Math.round(C.navy[0] + (C.navy2[0] - C.navy[0]) * t), Math.round(C.navy[1] + (C.navy2[1] - C.navy[1]) * t), Math.round(C.navy[2] + (C.navy2[2] - C.navy[2]) * t));
    doc.rect(0, (H / steps) * i, W, H / steps + 1, "F");
  }
  const G = (doc as any).GState;
  if (G) {
    doc.setGState(new G({ opacity: 0.1 }));
    doc.setFillColor(...C.blue); doc.circle(W - 60, 90, 190, "F");
    doc.setFillColor(...C.violet); doc.circle(W - 190, H - 40, 150, "F");
    doc.setFillColor(...C.teal); doc.circle(70, H - 20, 110, "F");
    doc.setGState(new G({ opacity: 1 }));
  }
  doc.setFillColor(...C.blue); doc.rect(0, 0, W * 0.6, 6, "F");
  doc.setFillColor(...C.violet); doc.rect(W * 0.6, 0, W * 0.4, 6, "F");

  logoTile(doc, logo, 56, 64, 84, 10);
  doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(150, 185, 245);
  doc.text("AZURE AI GATEWAY", 160, 96, { charSpace: 2 });
  doc.setTextColor(255, 255, 255); doc.setFontSize(15);
  doc.text("Observability", 160, 118);

  doc.setFontSize(34); doc.setTextColor(255, 255, 255);
  const lines = doc.splitTextToSize(clean(title), W - 112) as string[];
  doc.text(lines, 56, 210);
  const ty = 210 + lines.length * 38;
  doc.setFillColor(...C.teal); doc.rect(56, ty - 14, 70, 4, "F");
  doc.setFont("helvetica", "normal"); doc.setFontSize(12); doc.setTextColor(200, 214, 240);
  doc.text(clean(subtitle), 56, ty + 14, { maxWidth: W - 112 });
  doc.setFontSize(9.5); doc.setTextColor(150, 170, 205);
  doc.text(`Generated ${nowText()}`, 56, ty + 34);

  if (toc.length) {
    const top = Math.max(ty + 64, 330);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(150, 185, 245);
    doc.text("IN THIS REPORT", 56, top, { charSpace: 1.5 });
    const maxRows = Math.max(3, Math.floor((H - top - 50) / 16));
    const shown = toc.slice(0, maxRows);
    const colW = (W - 112) / 2;
    const perCol = Math.ceil(shown.length / 2);
    shown.forEach((t, i) => {
      const col = i < perCol ? 0 : 1, row = i < perCol ? i : i - perCol;
      const x = 56 + col * colW, y = top + 20 + row * 16;
      doc.setFillColor(...ACCENTS[i % 4]); doc.circle(x + 5, y - 3, 5, "F");
      doc.setFont("helvetica", "bold"); doc.setFontSize(6.5); doc.setTextColor(255, 255, 255);
      doc.text(String(i + 1), x + 5, y - 0.8, { align: "center" });
      doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(225, 233, 250);
      doc.text(clean(t), x + 16, y, { maxWidth: colW - 24 });
    });
    if (toc.length > shown.length) { doc.setFontSize(8.5); doc.setTextColor(150, 170, 205); doc.text(`+ ${toc.length - shown.length} more sections`, 56, top + 24 + perCol * 16); }
  }
  doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(120, 140, 180);
  doc.text("Confidential - generated by AI Gateway Observability", 56, H - 26);
}

function footers(doc: jsPDF, title: string, logo: string | null, skipPages: number[]) {
  const n = doc.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const gen = nowText();
  for (let i = 1; i <= n; i++) {
    if (skipPages.includes(i)) continue;
    doc.setPage(i);
    if (i > 1) {
      doc.setFillColor(...C.navy); doc.rect(0, 0, W, 28, "F");
      doc.setFillColor(...C.blue); doc.rect(0, 28, W, 2, "F");
      if (logo) doc.addImage(logo, "PNG", 40, 6, 16, 16);
      doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(8.5);
      doc.text(clean(title), logo ? 62 : 40, 18, { maxWidth: W - 160 });
      doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(170, 195, 240);
      doc.text("AI Gateway Observability", W - 40, 18, { align: "right" });
    }
    doc.setDrawColor(...C.line); doc.line(40, H - 30, W - 40, H - 30);
    if (logo) doc.addImage(logo, "PNG", 40, H - 26, 12, 12);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...C.grey);
    doc.text("Confidential - generated by AI Gateway Observability", logo ? 57 : 40, H - 17);
    doc.text(`Generated ${gen}   |   Page ${i} of ${n}`, W - 40, H - 17, { align: "right" });
  }
}

function kpiTiles(doc: jsPDF, kpis: [string, string][], y: number): number {
  const W = doc.internal.pageSize.getWidth(), per = kpis.length <= 4 ? Math.max(1, kpis.length) : Math.min(6, Math.ceil(kpis.length / 2)), gap = 8;
  const w = (W - 80 - gap * (per - 1)) / per, h = 52;
  kpis.forEach(([k, v], i) => {
    const row = Math.floor(i / per), col = i % per, x = 40 + col * (w + gap), yy = y + row * (h + gap);
    const ac = ACCENTS[i % ACCENTS.length];
    doc.setFillColor(...C.card); doc.roundedRect(x, yy, w, h, 5, 5, "F");
    doc.setFillColor(...ac); doc.roundedRect(x, yy, w, 3.5, 1.5, 1.5, "F");
    doc.setTextColor(...C.grey); doc.setFont("helvetica", "normal"); doc.setFontSize(7.2);
    doc.text(clean(k).toUpperCase(), x + 10, yy + 18, { maxWidth: w - 16 });
    doc.setTextColor(...C.navy); doc.setFont("helvetica", "bold");
    let fs = 16; doc.setFontSize(fs);
    const txt = clean(v);
    while (fs > 8 && doc.getTextWidth(txt) > w - 16) { fs -= 1; doc.setFontSize(fs); }
    doc.text(txt, x + 10, yy + 40);
  });
  return y + Math.ceil(kpis.length / per) * (h + gap);
}

// Horizontal bar chart of the top rows for the most meaningful numeric column.
function barChart(doc: jsPDF, cols: Col[], rows: any[], y: number): number {
  const labelCol = cols.find((c) => c.align !== "right") ?? cols[0];
  const pref = /cost|spend|amount|tokens|requests|count|total|used/i;
  const numCols = cols.filter((c) => c !== labelCol && c.align === "right");
  const vc = numCols.find((c) => pref.test(c.key) || pref.test(c.label)) ?? numCols[0];
  if (!labelCol || !vc || rows.length < 3) return y;
  const top = rows.map((r) => ({ l: cell(labelCol, r), s: cell(vc, r), v: num(r[vc.key], cell(vc, r)) })).filter((x) => x.v != null && x.v > 0).sort((a, b) => b.v! - a.v!).slice(0, 8);
  if (top.length < 2) return y;
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), rowH = 17, need = 40 + top.length * rowH;
  if (y + need > H - 50) { doc.addPage(); y = 44; }
  doc.setFillColor(...C.zebra); doc.roundedRect(40, y, W - 80, need - 6, 6, 6, "F");
  doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.setTextColor(...C.grey);
  doc.text(clean(`TOP ${top.length} BY ${vc.label}`.toUpperCase()), 52, y + 17, { charSpace: 0.6 });
  const labelW = 150, valW = 70, max = top[0].v!, barX = 52 + labelW + 6, barMax = W - 104 - labelW - valW - 12;
  top.forEach((x, i) => {
    const yy = y + 28 + i * rowH;
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...C.ink);
    doc.text(clean(x.l), 52, yy + 8, { maxWidth: labelW });
    doc.setFillColor(...C.line); doc.roundedRect(barX, yy, barMax, 10, 3, 3, "F");
    doc.setFillColor(...ACCENTS[i === 0 ? 0 : 1]); doc.roundedRect(barX, yy, Math.max(4, (x.v! / max) * barMax), 10, 3, 3, "F");
    doc.setFont("helvetica", "bold"); doc.setTextColor(...C.navy); doc.text(clean(x.s), W - 52, yy + 8, { align: "right" });
  });
  return y + need;
}

function table(doc: jsPDF, cols: Col[], rows: any[], y: number) {
  const avail = doc.internal.pageSize.getWidth() - 80;
  const fs = cols.length > 8 ? 7 : 8;
  doc.setFont("helvetica", "bold"); doc.setFontSize(fs);
  const tw = (s: string) => doc.getTextWidth(s);
  const widths = cols.map((c, i) => {
    const head = Math.max(...clean(c.label).split(" ").map(tw), 0);
    const body = Math.max(...rows.map((r) => tw(clean(cell(c, r)))), 0);
    return Math.ceil(Math.max(head, Math.min(body, i === 0 ? 150 : 170))) + 14;
  });
  // Split into column groups (first column repeated) so nothing gets squeezed
  const groups: number[][] = [];
  let cur: number[] = [0], used = widths[0];
  for (let i = 1; i < cols.length; i++) {
    if (cur.length > 1 && used + widths[i] > avail) { groups.push(cur); cur = [0]; used = widths[0]; }
    cur.push(i); used += widths[i];
  }
  groups.push(cur);
  groups.forEach((g, gi) => {
    const start = gi === 0 ? y : lastY(doc) + 14;
    tableGroup(doc, g.map((i) => cols[i]), g.map((i) => widths[i]), rows, start, fs, avail);
  });
}

function tableGroup(doc: jsPDF, cols: Col[], widths: number[], rows: any[], y: number, fs: number, avail: number) {
  const total = widths.reduce((a, b) => a + b, 0);
  const grow = total < avail ? (avail - total) / widths.length : 0;
  const dense = fs < 8;
  autoTable(doc, {
    startY: y,
    margin: { left: 40, right: 40, top: 44, bottom: 42 },
    head: [cols.map((c) => clean(c.label))],
    body: rows.map((r) => cols.map((c) => clean(cell(c, r)))),
    theme: "plain",
    showHead: "everyPage",
    styles: { fontSize: dense ? 7 : 8, cellPadding: { top: 5, bottom: 5, left: 6, right: 6 }, textColor: C.ink, overflow: "linebreak", lineColor: C.line, lineWidth: { bottom: 0.4 } as any },
    headStyles: { fillColor: C.navy, textColor: 255, fontStyle: "bold", fontSize: dense ? 7 : 8 },
    alternateRowStyles: { fillColor: C.zebra },
    columnStyles: Object.fromEntries(cols.map((c, i) => [i, { halign: c.align === "right" ? "right" : "left", cellWidth: widths[i] + grow }])),
    didParseCell: (d) => {
      if (d.section === "head" && cols[d.column.index]?.align === "right") d.cell.styles.halign = "right";
      if (d.section === "body" && cols[d.column.index]?.align !== "right") {
        const col = statusColor(String(d.cell.raw ?? ""));
        if (col && String(d.cell.raw).length < 18) { d.cell.styles.textColor = col; d.cell.styles.fontStyle = "bold"; }
      }
    },
  });
}

function sectionTitle(doc: jsPDF, index: number, text: string, sub: string | undefined, y: number): number {
  const H = doc.internal.pageSize.getHeight();
  if (y > H - 130) { doc.addPage(); y = 44; }
  doc.setFillColor(...ACCENTS[(index - 1) % 4]); doc.circle(48, y + 9, 9, "F");
  doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(255, 255, 255);
  doc.text(String(index), 48, y + 12, { align: "center" });
  doc.setFontSize(13); doc.setTextColor(...C.navy);
  doc.text(clean(text), 64, y + 13);
  if (sub) { doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(...C.grey); doc.text(clean(sub), 64, y + 27); return y + 38; }
  return y + 28;
}

const lastY = (doc: jsPDF, d = 0) => ((doc as any).lastAutoTable?.finalY ?? d);

export async function exportPdf<T>(name: string, title: string, subtitle: string, cols: Col<T>[], rows: T[]) {
  const logo = await loadLogo();
  const doc = new jsPDF({ orientation: cols.length > 5 ? "landscape" : "portrait", unit: "pt", format: "a4" });
  pageFrame(doc, title, subtitle, logo);
  let y = 122;
  const num1 = cols.find((c) => c.align === "right");
  const kp: [string, string][] = [["Rows", String(rows.length)]];
  if (num1 && rows.length) {
    const vals = rows.map((r: any) => num(r[num1.key], cell(num1, r))).filter((v): v is number => v != null);
    if (vals.length && vals.length === rows.length) kp.push([`Total ${num1.label}`, cell(num1, { [num1.key]: vals.reduce((a, b) => a + b, 0) })]);
  }
  y = kpiTiles(doc, kp, y) + 8;
  y = barChart(doc, cols as Col[], rows, y) + 12;
  table(doc, cols as Col[], rows, y);
  footers(doc, title, logo, []);
  doc.save(`${name}-${stamp()}.pdf`);
}

export interface Section { title: string; cols: Col[]; rows: any[] }

export async function exportReportPdf(name: string, title: string, subtitle: string, kpis: [string, string][], sections: Section[]) {
  const logo = await loadLogo();
  const doc = new jsPDF({ unit: "pt", orientation: "landscape", format: "a4" });
  const used = sections.filter((s) => s.rows.length);
  coverPage(doc, title, subtitle, logo, used.map((s) => s.title));
  doc.addPage();
  let y = 50;
  if (kpis.length) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.setTextColor(...C.navy);
    doc.text("Summary", 40, y + 6);
    doc.setFillColor(...C.teal); doc.rect(40, y + 12, 36, 3, "F");
    y = kpiTiles(doc, kpis, y + 28) + 14;
  }
  used.forEach((s, i) => {
    if (y > doc.internal.pageSize.getHeight() - 170) { doc.addPage(); y = 50; }
    y = sectionTitle(doc, i + 1, s.title, `${s.rows.length} row${s.rows.length === 1 ? "" : "s"}`, y);
    y = barChart(doc, s.cols, s.rows, y) + 8;
    table(doc, s.cols, s.rows, y);
    y = lastY(doc, y) + 30;
  });
  footers(doc, title, logo, [1]);
  doc.save(`${name}-${stamp()}.pdf`);
}
export function csvText<T>(cols: Col<T>[], rows: T[]) {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return "\ufeff" + [cols.map((c) => esc(c.label)).join(","), ...rows.map((r) => cols.map((c) => esc(cell(c, r))).join(","))].join("\n");
}

export async function exportZip(name: string, files: { name: string; cols: Col[]; rows: any[] }[]) {
  const { zipSync, strToU8 } = await import("fflate");
  const z: Record<string, Uint8Array> = {};
  files.forEach((f) => { z[`${f.name}.csv`] = strToU8(csvText(f.cols, f.rows)); });
  const zipped = zipSync(z);
  download(`${name}-${stamp()}.zip`, new Blob([zipped], { type: "application/zip" }));
}
