import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, ExternalLink, Search, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Input } from "@/components/ui/Field";
import { api } from "@/lib/api";
import { cn, fmtDate } from "@/lib/utils";
import type { ChecklistSummary, LoadBalancingSummary, MeggerSummary, Page, PmReferenceItem } from "@/types";

export type ReferenceKind = "checklist" | "loadBalancing" | "meggerTest";

export interface ReferenceSiteInfo {
  branchName?: string | null;
  branchCode?: string | null;
  company?: string | null;
  location?: string | null;
}

interface RefOption {
  id: number;
  refNumber: string;
  label: string;
  date: string | null;
  site: ReferenceSiteInfo;
}

const META: Record<ReferenceKind, { endpoint: string; route: string; placeholder: string }> = {
  checklist: { endpoint: "/checklists", route: "/checklists", placeholder: "Search /checklists by ref no., branch, or location…" },
  loadBalancing: { endpoint: "/load-balancing", route: "/load-balancing", placeholder: "Search /load-balancing by ref ID, file, branch, or panel…" },
  meggerTest: { endpoint: "/megger-tests", route: "/megger", placeholder: "Search /megger by ref no., file, company, or location…" },
};

function toOptions(kind: ReferenceKind, items: unknown[]): RefOption[] {
  if (kind === "checklist") {
    return (items as ChecklistSummary[]).map((r) => ({
      id: r.id,
      refNumber: r.refNumber || `Checklist #${r.id}`,
      label: [r.branchName, r.branchCode, r.location].filter(Boolean).join(" · "),
      date: r.checklistDate,
      site: { branchName: r.branchName, branchCode: r.branchCode, location: r.location },
    }));
  }
  if (kind === "loadBalancing") {
    return (items as LoadBalancingSummary[]).map((r) => ({
      id: r.id,
      refNumber: r.refId || r.fileName || `LB #${r.id}`,
      label: [r.company, r.branchCode, r.panel].filter(Boolean).join(" · "),
      date: r.testDate,
      site: { company: r.company, branchCode: r.branchCode, location: r.location },
    }));
  }
  return (items as MeggerSummary[]).map((r) => ({
    id: r.id,
    refNumber: r.referenceNo || r.fileName || `Megger #${r.id}`,
    label: [r.company, r.location].filter(Boolean).join(" · "),
    date: r.testDate,
    site: { company: r.company, location: r.location },
  }));
}

export function ReferencePicker({
  kind,
  value,
  onChange,
  onApplySite,
  onRemove,
  index,
  showIndex,
  usedRecordIds,
  disabled,
}: {
  kind: ReferenceKind;
  value: PmReferenceItem;
  onChange: (next: PmReferenceItem) => void;
  onApplySite?: (site: ReferenceSiteInfo) => void;
  onRemove?: () => void;
  index?: number;
  showIndex?: boolean;
  /** Record IDs already attached in sibling rows so duplicates are clearly marked. */
  usedRecordIds?: Set<number>;
  disabled?: boolean;
}) {
  const cfg = META[kind];
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pickedSite, setPickedSite] = useState<ReferenceSiteInfo | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const list = useQuery({
    queryKey: [cfg.endpoint, "ref-picker", q],
    queryFn: () => api.get<Page<unknown>>(cfg.endpoint, { q: q.trim() || undefined, pageSize: 40, view: "all" }),
    enabled: open,
    staleTime: 15_000,
  });

  const options = toOptions(kind, list.data?.items ?? []);

  return (
    <div ref={boxRef} className="relative space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {showIndex && typeof index === "number" && (
          <span
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-sunken font-mono text-xs font-bold text-muted"
            title={`Reference #${index + 1}`}
          >
            {index + 1}
          </span>
        )}

        <div className="relative min-w-[220px] flex-1">
          <Input
            value={value.refNumber}
            disabled={disabled}
            onFocus={() => !disabled && setOpen(true)}
            onChange={(e) => {
              onChange({ recordId: null, refNumber: e.target.value, label: "" });
              setPickedSite(null);
            }}
            placeholder="Select from records or type reference no.…"
            className="h-9 pr-16 font-mono text-[13px]"
          />
          <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
            {value.refNumber && !disabled && (
              <button
                type="button"
                onClick={() => { onChange({ recordId: null, refNumber: "", label: "" }); setPickedSite(null); }}
                className="rounded-md p-1 text-faint hover:bg-surface-2 hover:text-ink"
                title="Clear reference"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {!disabled && (
              <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-ink"
                aria-label="Browse existing records"
                title="Browse existing records"
              >
                <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
              </button>
            )}
          </div>
        </div>

        {value.recordId && (
          <Link
            to={`${cfg.route}/${value.recordId}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface-2 px-3 text-xs font-semibold text-ink transition hover:border-accent hover:text-accent-strong"
          >
            Open record <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        )}

        {pickedSite && onApplySite && !disabled && (
          <button
            type="button"
            onClick={() => { onApplySite(pickedSite); setPickedSite(null); }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-accent/40 bg-accent-soft px-3 text-xs font-semibold text-ink transition hover:bg-accent hover:text-accent-ink"
          >
            <Sparkles className="h-3.5 w-3.5" /> Copy site info
          </button>
        )}

        {onRemove && !disabled && (
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
            aria-label="Remove reference"
            title="Remove this reference"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {value.label && (
        <div className={cn("text-xs text-muted", showIndex && "pl-9")}>
          Attached: <span className="font-medium text-ink">{value.label}</span>
        </div>
      )}

      {open && !disabled && (
        <div className="absolute left-0 right-0 z-30 mt-1 overflow-hidden rounded-xl border border-line bg-surface shadow-pop">
          <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-3 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-faint" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={cfg.placeholder}
              className="w-full bg-transparent text-xs text-ink placeholder:text-faint focus:outline-none"
            />
            {q && (
              <button type="button" onClick={() => setQ("")} className="text-faint hover:text-ink">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="scrollbar-thin max-h-56 overflow-y-auto p-1">
            {list.isLoading ? (
              <div className="px-3 py-4 text-center text-xs text-muted">Loading records…</div>
            ) : options.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-muted">
                No matching records found. You can still type a reference number directly above.
              </div>
            ) : (
              options.map((opt) => {
                const selectedHere = value.recordId === opt.id;
                const usedElsewhere = !selectedHere && !!usedRecordIds?.has(opt.id);
                const displayLabel = [opt.label, opt.date ? fmtDate(opt.date) : ""].filter(Boolean).join(" · ");
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={usedElsewhere}
                    onClick={() => {
                      onChange({
                        recordId: opt.id,
                        refNumber: opt.refNumber,
                        label: displayLabel,
                      });
                      setPickedSite(opt.site);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition",
                      selectedHere
                        ? "bg-accent-soft text-ink"
                        : usedElsewhere
                          ? "cursor-not-allowed opacity-50"
                          : "hover:bg-surface-2",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-mono text-xs font-bold text-ink">{opt.refNumber}</span>
                        {opt.date && <span className="shrink-0 text-[11px] text-faint">{fmtDate(opt.date)}</span>}
                      </div>
                      {opt.label && <div className="truncate text-xs text-muted">{opt.label}</div>}
                    </div>
                    {selectedHere ? (
                      <Check className="h-4 w-4 shrink-0 text-accent-strong" />
                    ) : usedElsewhere ? (
                      <span className="shrink-0 rounded-full bg-sunken px-2 py-0.5 text-[10px] font-semibold text-muted">Already added</span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
