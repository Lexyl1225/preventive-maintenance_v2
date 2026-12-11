/**
 * Year → month folders for an archive view (PM records, load balancing, checklists…).
 * Folders group archived records by their record date (performed / test / checklist
 * date). Opening a folder sets the list's date-range filter, so everything that follows
 * that filter (list, export, print) follows the open folder.
 */
import { useQuery } from "@tanstack/react-query";
import { CalendarX2, ChevronRight, Folder, FolderOpen, Library } from "lucide-react";
import type { ReactNode } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

interface FolderCount { year: number | null; month: number | null; count: number }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();

export const yearRange = (y: number) => ({ from: `${y}-01-01`, to: `${y}-12-31` });
export const monthRange = (y: number, m: number) => ({ from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}` });

/** Which folder the current date range points at, if any. */
function openFolder(from: string, to: string): { year: number | null; month: number | null } {
  const m = /^(\d{4})-(\d{2})-01$/.exec(from);
  if (!m) return { year: null, month: null };
  const y = Number(m[1]), mo = Number(m[2]);
  const yr = yearRange(y), mr = monthRange(y, mo);
  if (from === yr.from && to === yr.to) return { year: y, month: null };
  if (from === mr.from && to === mr.to) return { year: y, month: mo };
  return { year: null, month: null };
}

function Chip({ active, onClick, icon, label, count, disabled, title }: {
  active?: boolean; onClick?: () => void; icon: ReactNode; label: ReactNode; count: number; disabled?: boolean; title?: string;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} aria-pressed={active}
      className={cn(
        "inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[13px] font-semibold transition-colors",
        active ? "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-500/60 dark:bg-amber-500/10 dark:text-amber-200"
          : "border-line bg-surface text-ink hover:border-line-strong hover:bg-sunken",
        disabled && "cursor-default opacity-70 hover:border-line hover:bg-surface",
      )}>
      <span className={cn("shrink-0", active ? "text-amber-500" : "text-faint")}>{icon}</span>
      {label}
      <span className={cn("rounded-full px-1.5 text-[11px] tabular-nums", active ? "bg-amber-200/70 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100" : "bg-sunken text-muted")}>{count}</span>
    </button>
  );
}

export function ArchiveFolders({ endpoint, queryKey, from, to, onOpen }: {
  /** List endpoint, e.g. "/maintenance" or "/checklists"; folders come from `${endpoint}/archive/folders`. */
  endpoint: string;
  /** The list's own query key, so list refreshes (archive / unarchive / delete) refresh the folders too. */
  queryKey: string;
  from: string; to: string; onOpen: (range: { from: string; to: string }) => void;
}) {
  const q = useQuery({ queryKey: [queryKey, "archive-folders"], queryFn: () => api.get<FolderCount[]>(`${endpoint}/archive/folders`) });
  const rows = q.data ?? [];
  if (!rows.length) return null;

  const years = new Map<number, { total: number; months: Array<{ month: number; count: number }> }>();
  let undated = 0;
  for (const r of rows) {
    if (r.year == null || r.month == null) { undated += r.count; continue; }
    const y = years.get(r.year) ?? { total: 0, months: [] };
    y.total += r.count;
    y.months.push({ month: r.month, count: r.count });
    years.set(r.year, y);
  }
  const total = rows.reduce((s, r) => s + r.count, 0);
  const open = openFolder(from, to);
  const yearData = open.year != null ? years.get(open.year) : undefined;
  const none = { from: "", to: "" };

  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-surface-2 p-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-muted">
        <button type="button" className="hover:text-ink" onClick={() => onOpen(none)}>Archive</button>
        {open.year != null && <><ChevronRight className="h-3.5 w-3.5" />
          <button type="button" className="hover:text-ink" onClick={() => onOpen(yearRange(open.year!))}>{open.year}</button></>}
        {open.year != null && open.month != null && <><ChevronRight className="h-3.5 w-3.5" /><span className="text-ink">{MONTHS[open.month - 1]}</span></>}
      </div>

      <div className="flex flex-wrap gap-2" aria-label="Archive years">
        <Chip active={!from && !to} onClick={() => onOpen(none)} icon={<Library className="h-4 w-4" />} label="All years" count={total} />
        {[...years.entries()].map(([y, d]) => {
          const active = open.year === y;
          return <Chip key={y} active={active} onClick={() => onOpen(yearRange(y))}
            icon={active ? <FolderOpen className="h-4 w-4" /> : <Folder className="h-4 w-4" />} label={y} count={d.total} />;
        })}
        {undated > 0 && <Chip disabled icon={<CalendarX2 className="h-4 w-4" />} label="No date" count={undated}
          title="Archived records without a performed date. They appear under All years." />}
      </div>

      {yearData && open.year != null && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-2.5" aria-label={`Months in ${open.year}`}>
          {[...yearData.months].sort((a, b) => a.month - b.month).map(({ month, count }) => {
            const active = open.month === month;
            return <Chip key={month} active={active} onClick={() => onOpen(monthRange(open.year!, month))}
              icon={active ? <FolderOpen className="h-4 w-4" /> : <Folder className="h-4 w-4" />} label={MONTHS[month - 1]} count={count} />;
          })}
        </div>
      )}
    </div>
  );
}
