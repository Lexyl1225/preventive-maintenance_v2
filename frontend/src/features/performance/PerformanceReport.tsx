/**
 * Print-only version of the Performance page, laid out for A4 portrait.
 *
 * The on-screen charts use ResponsiveContainer, which keeps its screen width
 * when the browser switches to print layout and so spills past the page edge.
 * Here every chart has a fixed size that fits inside the printable area
 * (A4 = 210mm − 2 × 10mm margins ≈ 718 CSS px), animation is off so the bars
 * are drawn in full, and horizontal bars keep long names readable.
 */
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, XAxis, YAxis } from "recharts";
import type { DateRange } from "@/components/ui/Data";
import { DataTable, Footer, ReportHeader, SectionTitle, TD, TDC, TH, Tiles } from "@/features/print/PrintPages";
import { topWithOthers } from "@/lib/calc/performers";
import { cn, fmtDate } from "@/lib/utils";
import type { ChartType } from "./PerformancePage";

const PALETTE = ["#f59e0b", "#3b82f6", "#ec4899", "#10b981", "#8b5cf6", "#f97316", "#06b6d4"];
const CHART_WIDTH = 660;

type Entry = { label: string; value: number; sub?: string };

function periodLabel(range: DateRange) {
  if (range.from && range.to) return `${fmtDate(range.from)} – ${fmtDate(range.to)}`;
  if (range.from) return `From ${fmtDate(range.from)}`;
  if (range.to) return `Up to ${fmtDate(range.to)}`;
  return "All records";
}

function PrintBarChart({ data }: { data: Entry[] }) {
  const chart = topWithOthers(data, 10);
  if (!chart.some((d) => d.value > 0)) {
    return <p className="rounded-md border border-dashed border-slate-300 py-4 text-center text-slate-500">No records in this period.</p>;
  }
  const height = chart.length * 24 + 34;
  return (
    <div className="print-avoid-break rounded-md border border-slate-300 px-2 py-2">
      <BarChart width={CHART_WIDTH} height={height} data={chart} layout="vertical" margin={{ top: 4, right: 36, bottom: 4, left: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
        <XAxis type="number" allowDecimals={false} tick={{ fill: "#64748b", fontSize: 9 }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} />
        <YAxis type="category" dataKey="label" width={170} interval={0} tick={{ fill: "#0f172a", fontSize: 9.5 }} axisLine={false} tickLine={false}
          tickFormatter={(v: string) => (v.length > 28 ? v.slice(0, 27) + "…" : v)} />
        <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={14} isAnimationActive={false}>
          {chart.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
          <LabelList dataKey="value" position="right" style={{ fill: "#0f172a", fontSize: 9.5, fontWeight: 700 }} />
        </Bar>
      </BarChart>
    </div>
  );
}

/**
 * Fixed-size pie with an HTML legend beside it, instead of slice labels that can
 * run past the page edge. Top 7 + "Others" so every slice gets its own colour.
 */
function PrintPieChart({ data }: { data: Entry[] }) {
  const chart = topWithOthers(data, PALETTE.length).filter((d) => d.value > 0);
  if (!chart.length) {
    return <p className="rounded-md border border-dashed border-slate-300 py-4 text-center text-slate-500">No records in this period.</p>;
  }
  const total = chart.reduce((s, d) => s + d.value, 0);
  return (
    <div className="print-avoid-break flex items-center gap-6 rounded-md border border-slate-300 px-4 py-3">
      <PieChart width={220} height={220}>
        <Pie data={chart} dataKey="value" nameKey="label" cx="50%" cy="50%" outerRadius={100} innerRadius={48}
          paddingAngle={chart.length > 1 ? 2 : 0} strokeWidth={0} minAngle={4} isAnimationActive={false}>
          {chart.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
        </Pie>
        <text x={110} y={104} textAnchor="middle" style={{ fontSize: 18, fontWeight: 800, fill: "#0f172a" }}>{total}</text>
        <text x={110} y={120} textAnchor="middle" style={{ fontSize: 8.5, fill: "#64748b", letterSpacing: 1 }}>RECORDS</text>
      </PieChart>
      <ul className="min-w-0 flex-1 space-y-1.5">
        {chart.map((d, i) => (
          <li key={d.label} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} />
            <span className="min-w-0 flex-1 truncate">{d.label}</span>
            <b className="w-8 text-right tabular-nums">{d.value}</b>
            <span className="w-12 text-right tabular-nums text-slate-500">{((d.value / total) * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PrintChart({ type, data }: { type: ChartType; data: Entry[] }) {
  return type === "pie" ? <PrintPieChart data={data} /> : <PrintBarChart data={data} />;
}

function RankingTable({ data, nameHead }: { data: Entry[]; nameHead: string }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const rows = [...data].sort((a, b) => b.value - a.value);
  return (
    <DataTable className="mt-2" head={
      <tr>
        <th className={cn(TH, "w-10")}>Rank</th>
        <th className={cn(TH, "text-left")}>{nameHead}</th>
        <th className={cn(TH, "w-20")}>Records</th>
        <th className={cn(TH, "w-20")}>Share</th>
      </tr>
    }>
      {rows.map((d, i) => (
        <tr key={d.label}>
          <td className={cn(TDC, "font-bold text-slate-500")}>{i + 1}</td>
          <td className={TD}>
            <span className="font-semibold">{d.label}</span>
            {d.sub && <div className="text-[8.5px] text-slate-500">{d.sub}</div>}
          </td>
          <td className={cn(TDC, "font-semibold")}>{d.value}</td>
          <td className={TDC}>{total ? ((d.value / total) * 100).toFixed(1) : "0.0"}%</td>
        </tr>
      ))}
    </DataTable>
  );
}

function TopThree({ title, data }: { title: string; data: Entry[] }) {
  const top = [...data].sort((a, b) => b.value - a.value).filter((d) => d.value > 0).slice(0, 3);
  const medal = ["bg-amber-400 text-amber-950", "bg-slate-300 text-slate-800", "bg-orange-300 text-orange-950"];
  return (
    <section className="print-avoid-break overflow-hidden rounded-md border border-slate-300">
      <div className="border-b border-slate-300 bg-slate-100 px-3 py-1.5 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-600">{title}</div>
      {top.length === 0 ? <p className="px-3 py-3 text-slate-500">No records in this period.</p> : (
        <ol className="divide-y divide-slate-200">
          {top.map((d, i) => (
            <li key={d.label} className="flex items-center gap-2.5 px-3 py-2">
              <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full text-[9px] font-bold", medal[i])}>{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{d.label}</div>
                {d.sub && <div className="truncate text-[8.5px] text-slate-500">{d.sub}</div>}
              </div>
              <b className="text-[12px] tabular-nums">{d.value}</b>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function PerformanceReport({ range, totalRecords, teams, people, teamChart, peopleChart }: { range: DateRange; totalRecords: number; teams: Entry[]; people: Entry[]; teamChart: ChartType; peopleChart: ChartType }) {
  const activeTeams = teams.filter((t) => t.value > 0).length;
  const activePeople = people.filter((p) => p.value > 0).length;
  return (
    <article className="print-sheet hidden font-sans text-[10.5px] leading-snug text-slate-900 print:block">
      <style>{`@media print { @page { size: A4 portrait; } }`}</style>
      <ReportHeader title="Top Performers Report" subtitle={`Period: ${periodLabel(range)}`} date={fmtDate(new Date().toISOString().slice(0, 10))} />

      <Tiles items={[
        { label: "Records counted", value: totalRecords },
        { label: "Active teams", value: activeTeams },
        { label: "Active technicians", value: activePeople },
      ]} />

      <div className="mt-3 grid grid-cols-2 gap-3">
        <TopThree title="Top teams" data={teams} />
        <TopThree title="Top electricians / technicians" data={people} />
      </div>

      <SectionTitle>Records by team (2–4 people)</SectionTitle>
      <PrintChart type={teamChart} data={teams} />
      <RankingTable data={teams} nameHead="Team" />

      <div className="break-before-page" />
      <SectionTitle>Records by electrician / technician</SectionTitle>
      <PrintChart type={peopleChart} data={people} />
      <RankingTable data={people} nameHead="Electrician / technician" />

      <p className="print-avoid-break mt-4 text-[8.5px] text-slate-500">
        Each crew of 2–4 people is one team, counted once per record regardless of name order. A technician is credited for every record they
        worked on — solo or in any crew. Older spellings (e.g. "Joseph Cristal") count toward the current name.
      </p>
      <Footer />
    </article>
  );
}
