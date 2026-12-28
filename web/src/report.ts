import { Col, exportReportPdf, exportZip, Section } from "./export";

// Turns the raw API payloads backing a page into report tables, so every page can export a complete CSV/PDF report.
export interface Dataset { label: string; data: any }

const humanize = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_.]/g, " ").replace(/^./, (s) => s.toUpperCase());
const usd = (v: number) => `$${v.toFixed(Math.abs(v) < 1 ? 4 : 2)}`;
const SKIP_PDF = /prompt|response|attributes|messages|spans|raw|snippet/i;
const isObj = (v: any) => v && typeof v === "object" && !Array.isArray(v);
const isRow = (v: any) => isObj(v);
const isScalar = (v: any) => v == null || typeof v !== "object";

function fmtFor(key: string, sample: any): ((v: any) => string) | undefined {
  if (typeof sample !== "number") return (v) => (v == null ? "" : typeof v === "string" && v.length > 2000 ? v.slice(0, 2000) : String(v));
  if (/cost|spend|usd|price|amount$/i.test(key)) return (v) => (v == null ? "" : usd(Number(v)));
  if (/rate$|ratio|pct|utili[sz]ation|share|percent/i.test(key)) return (v) => (v == null ? "" : `${(Number(v) * 100).toFixed(1)}%`);
  if (/(^p\d+$)|latency|duration|ms$/i.test(key)) return (v) => (v == null ? "" : `${Math.round(Number(v))} ms`);
  return (v) => (v == null ? "" : Number.isInteger(v) ? String(v) : String(Math.round(Number(v) * 10000) / 10000));
}

function colsFor(rows: any[], pdf: boolean): Col[] {
  const keys: string[] = [];
  for (const r of rows.slice(0, 200)) for (const k of Object.keys(r)) if (!keys.includes(k) && isScalar(r[k])) keys.push(k);
  return keys
    .filter((k) => !(pdf && SKIP_PDF.test(k)))
    .map((k) => {
      const sample = rows.map((r) => r[k]).find((v) => v != null);
      return { key: k, label: humanize(k), align: typeof sample === "number" ? "right" as const : "left" as const, fmt: fmtFor(k, sample) };
    });
}

function metricRows(o: Record<string, any>) {
  return Object.entries(o).filter(([, v]) => isScalar(v)).map(([metric, value]) => ({ metric: humanize(metric), value: typeof value === "number" ? fmtFor(metric, value)!(value) : value }));
}

export function buildSections(datasets: Dataset[], pdf: boolean): { kpis: [string, string][]; sections: Section[] } {
  const sections: Section[] = [];
  const kpis: [string, string][] = [];
  const add = (title: string, rows: any[]) => {
    if (!rows.length) return;
    const cols = colsFor(rows, pdf);
    if (cols.length) sections.push({ title, cols, rows });
  };
  const addArray = (title: string, rows: any[]) => {
    if (!rows.length) return;
    if (Array.isArray(rows[0])) {
      if (typeof rows[0][0] === "number") add(title, rows.flatMap((r: number[], i) => r.map((v, j) => ({ row: i, column: j, value: v }))));
      return;
    }
    if (!isRow(rows[0])) return;
    add(title, rows);
    const nested = new Set<string>();
    rows.forEach((r) => Object.entries(r).forEach(([k, v]) => { if (Array.isArray(v) && v.length && isRow(v[0])) nested.add(k); }));
    nested.forEach((k) => {
      const child = rows.flatMap((r) => (Array.isArray(r[k]) ? r[k].filter(isRow).map((c: any) => ({ parent: r.name ?? r.key ?? r.id ?? r.type ?? "", ...c })) : []));
      add(`${title} › ${humanize(k)}`, child);
    });
  };
  for (const { label, data } of datasets) {
    if (Array.isArray(data)) { addArray(label, data); continue; }
    if (!isObj(data)) continue;
    const top = metricRows(data);
    if (top.length) add(`${label} › Summary`, top);
    for (const [k, v] of Object.entries<any>(data)) {
      if (Array.isArray(v)) addArray(`${label} › ${humanize(k)}`, v);
      else if (isObj(v)) {
        const m = metricRows(v);
        if (m.length) {
          if (/kpi/i.test(k)) m.forEach((x) => kpis.push([x.metric, String(x.value)]));
          add(`${label} › ${humanize(k)}`, m);
        } else for (const [k2, v2] of Object.entries<any>(v)) if (Array.isArray(v2)) addArray(`${label} › ${humanize(k)} › ${humanize(k2)}`, v2);
      }
    }
  }
  if (!kpis.length) metricRows(Object.assign({}, ...datasets.filter((d) => isObj(d.data)).map((d) => d.data))).slice(0, 12).forEach((x) => kpis.push([x.metric, String(x.value)]));
  return { kpis, sections };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function exportPagePdf(title: string, subtitle: string, datasets: Dataset[]) {
  const { kpis, sections } = buildSections(datasets, true);
  const capped = sections.map((s) => (s.rows.length > 300 ? { ...s, title: `${s.title} (first 300 of ${s.rows.length} rows)`, rows: s.rows.slice(0, 300) } : s));
  exportReportPdf(`${slug(title)}-report`, `AI Gateway - ${title}`, subtitle, kpis, capped);
}

export async function exportPageCsv(title: string, datasets: Dataset[]) {
  const { sections } = buildSections(datasets, false);
  const used = new Set<string>();
  const files = sections.map((s, i) => {
    let n = slug(s.title) || `section-${i}`;
    while (used.has(n)) n += "-x";
    used.add(n);
    return { name: n, cols: s.cols, rows: s.rows };
  });
  await exportZip(`${slug(title)}-report`, files);
}
