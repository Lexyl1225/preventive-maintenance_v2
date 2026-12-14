import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Clock, Eye, FileText, Pencil, PenTool, Plus, Printer, RotateCcw, ShieldAlert, Trash2, Users,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/ui/Button";
import {
  DateRangeFilter, EmptyState, LoadError, Pagination, rowMotion, SearchInput, Table, TableSkeleton, type DateRange,
} from "@/components/ui/Data";
import { useDialogs } from "@/components/ui/Modal";
import { Badge, Card, PageHeader, Segmented } from "@/components/ui/Surface";
import { api, errorMessage } from "@/lib/api";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import type { Page, ServiceReportSummary } from "@/types";

type Folder = "active" | "trash";

export function ServiceReportListPage() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { confirm } = useDialogs();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState("");
  const [range, setRange] = useState<DateRange>({ from: "", to: "" });
  const [page, setPage] = useState(1);

  const folder: Folder = sp.get("folder") === "trash" ? "trash" : "active";
  const inTrash = folder === "trash";
  const setFolder = (nextFolder: Folder) => {
    const next = new URLSearchParams(sp);
    if (nextFolder === "trash") next.set("folder", "trash");
    else next.delete("folder");
    setSp(next, { replace: true });
    setPage(1);
  };

  const params = {
    q: q || undefined,
    dateFrom: range.from || undefined,
    dateTo: range.to || undefined,
    deleted: inTrash || undefined,
    page,
    pageSize: 20,
  };

  const list = useQuery({
    queryKey: ["/service-reports", params],
    queryFn: () => api.get<Page<ServiceReportSummary>>("/service-reports", params),
    placeholderData: keepPreviousData,
  });

  const [activeCount, trashCount] = useQueries({
    queries: ([false, true] as const).map((deleted) => ({
      queryKey: ["/service-reports", "count", deleted ? "trash" : "active"],
      queryFn: () => api.get<Page<ServiceReportSummary>>("/service-reports", { deleted: deleted || undefined, pageSize: 1 }).then((p) => p.total),
    })),
  }).map((r) => r.data);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["/service-reports"] });
    qc.invalidateQueries({ queryKey: ["stats"] });
  };

  const restore = useMutation({
    mutationFn: (id: number) => api.post(`/service-reports/${id}/restore`),
    onSuccess: () => {
      refresh();
      toast.success("Service Report restored to main folder");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const del = useMutation({
    mutationFn: (id: number) => api.del(`/service-reports/${id}`),
    onSuccess: (_, id) => {
      refresh();
      toast.success("Moved to Trash", isAdmin ? {
        action: { label: "Restore", onClick: () => restore.mutate(id) },
      } : {
        description: "An administrator can restore it from Trash.",
      });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const items = list.data?.items ?? [];
  const filtered = !!(q || range.from || range.to);
  const badge = (n: number | undefined) => n != null && (
    <span className="rounded-full bg-sunken px-1.5 text-[11px] tabular-nums text-muted">{n}</span>
  );

  return (
    <div>
      <PageHeader
        title={inTrash ? "Service Reports — Trash" : "Service Reports"}
        subtitle={
          inTrash
            ? "Soft-deleted service reports. Administrators can restore reports back to the main folder."
            : "Electrical field service reports, preventive maintenance references, troubleshooting logs, and e-signed approvals."
        }
        icon={inTrash ? <Trash2 className="h-6 w-6" /> : <FileText className="h-6 w-6" />}
        actions={
          !inTrash && (
            <Link to="/service-reports/new">
              <Button icon={<Plus className="h-4 w-4" />}>New Service Report</Button>
            </Link>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          layoutId="service-reports-folder"
          value={folder}
          onChange={setFolder}
          options={[
            {
              value: "active",
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5" />
                  Service Reports
                  {badge(activeCount)}
                </span>
              ),
            },
            {
              value: "trash",
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <Trash2 className="h-3.5 w-3.5" />
                  Trash
                  {badge(trashCount)}
                </span>
              ),
            },
          ]}
        />
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <SearchInput
            className="min-w-[220px] flex-1"
            value={q}
            onChange={(v) => { setQ(v); setPage(1); }}
            placeholder="Report no., branch, company, location, technician, approver…"
          />
          <DateRangeFilter value={range} onChange={(r) => { setRange(r); setPage(1); }} />
          {inTrash && (
            <p className="inline-flex w-full items-center gap-2 text-xs text-muted">
              <ShieldAlert className="h-3.5 w-3.5 text-warn" />
              {isAdmin
                ? "Deleted reports are stored safely here. Click Restore on any report to return it to the main Service Report folder."
                : "Deleted reports are read-only. Contact an administrator if a report needs to be restored."}
            </p>
          )}
        </div>

        {list.isLoading ? (
          <TableSkeleton cols={7} />
        ) : list.isError && !list.data ? (
          <LoadError error={list.error} onRetry={() => list.refetch()} />
        ) : items.length === 0 ? (
          inTrash && !filtered ? (
            <EmptyState
              title="Trash is empty"
              art={<div className="grid h-24 w-24 place-items-center rounded-3xl bg-sunken text-faint"><Trash2 className="h-11 w-11" /></div>}
              message="Deleted service reports will appear here so administrators can review or restore them."
            />
          ) : (
            <EmptyState
              title={filtered ? "Nothing matches your filters" : "No service reports yet"}
              message={filtered ? "Try a different search query or date range." : "Create your first electrical service report with services performed, hours, crew, and signatories."}
              action={
                !filtered && !inTrash && (
                  <Link to="/service-reports/new">
                    <Button icon={<Plus className="h-4 w-4" />}>Create the first report</Button>
                  </Link>
                )
              }
            />
          )
        ) : (
          <div className={cn("transition-opacity", list.isFetching && "opacity-70")}>
            <Table
              head={
                <>
                  <th>Report</th>
                  <th>Site / Branch</th>
                  <th>Services</th>
                  <th>Hours &amp; Crew</th>
                  <th>Signatories</th>
                  {inTrash ? <th>Deleted</th> : <th>Service Date</th>}
                  <th className="text-right">Actions</th>
                </>
              }
            >
              <AnimatePresence initial={false}>
                {items.map((r, i) => (
                  <motion.tr
                    key={r.id}
                    {...rowMotion}
                    transition={{ delay: i * 0.02 }}
                    className="group cursor-pointer hover:bg-surface-2"
                    onClick={() => navigate(`/service-reports/${r.id}`)}
                  >
                    <td>
                      <div className="font-mono text-xs font-bold text-ink">{r.reportNumber}</div>
                      <div className="mt-0.5 text-[11px] text-muted">
                        Logged {fmtDateTime(r.loggedAt)}
                      </div>
                    </td>
                    <td>
                      <div className="font-medium text-ink">{r.branchName || r.company || "—"}</div>
                      <div className="max-w-[200px] truncate text-xs text-muted">
                        {[r.branchCode, r.location].filter(Boolean).join(" · ") || "—"}
                      </div>
                    </td>
                    <td>
                      {r.serviceTags.length === 0 ? (
                        <span className="text-xs text-faint">None selected</span>
                      ) : (
                        <div className="flex max-w-[240px] flex-wrap gap-1">
                          {r.serviceTags.slice(0, 3).map((tag) => (
                            <Badge key={tag} tone={tag === "Troubleshooting" ? "warn" : tag.startsWith("PM") || tag.includes("Balancing") || tag.includes("Megger") ? "info" : "neutral"}>
                              {tag}
                            </Badge>
                          ))}
                          {r.serviceTags.length > 3 && (
                            <Badge tone="neutral">+{r.serviceTags.length - 3}</Badge>
                          )}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-ink">
                        <Clock className="h-3.5 w-3.5 text-faint" />
                        {r.timeStarted || r.timeCompleted
                          ? `${r.timeStarted || "—"} – ${r.timeCompleted || "—"}`
                          : <span className="text-faint">—</span>}
                      </div>
                      <div className="mt-0.5 flex max-w-[190px] items-center gap-1.5 truncate text-xs text-muted" title={r.performedBy ?? undefined}>
                        <Users className="h-3.5 w-3.5 shrink-0 text-faint" />
                        <span className="truncate">{r.performedBy || "—"}</span>
                      </div>
                    </td>
                    <td>
                      <div className="text-xs text-ink">
                        <span className="text-muted">Prep:</span> {r.preparedBy || "—"}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                        <span>Appr: {r.approvedByName || "—"}</span>
                        {r.hasSignature && (
                          <Badge tone="ok" className="px-1.5 py-0 text-[10px]">
                            <PenTool className="h-2.5 w-2.5" /> Signed
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td>
                      {inTrash ? (
                        <div className="leading-tight">
                          <div className="whitespace-nowrap text-xs font-medium text-ink">{fmtDateTime(r.deletedAt)}</div>
                          {r.deletedByName && <div className="text-[11px] text-muted">by {r.deletedByName}</div>}
                        </div>
                      ) : (
                        <span className="whitespace-nowrap text-ink">{fmtDate(r.serviceDate)}</span>
                      )}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-end gap-1">
                        {inTrash ? (
                          <>
                            <Button size="icon" variant="ghost" title="View" onClick={() => navigate(`/service-reports/${r.id}`)}>
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button size="icon" variant="ghost" title="Print" onClick={() => navigate(`/print/service-reports/${r.id}`)}>
                              <Printer className="h-4 w-4" />
                            </Button>
                            {isAdmin && (
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={<RotateCcw className="h-3.5 w-3.5" />}
                                loading={restore.isPending}
                                onClick={() => restore.mutate(r.id)}
                              >
                                Restore
                              </Button>
                            )}
                          </>
                        ) : (
                          <>
                            <Button size="icon" variant="ghost" title="View" aria-label={`View ${r.reportNumber}`}
                              onClick={() => navigate(`/service-reports/${r.id}?mode=view`)}>
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button size="icon" variant="ghost" title="Edit" onClick={() => navigate(`/service-reports/${r.id}`)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button size="icon" variant="ghost" title="Print" onClick={() => navigate(`/print/service-reports/${r.id}`)}>
                              <Printer className="h-4 w-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              title="Move to Trash"
                              className="hover:text-danger"
                              onClick={async () => {
                                const ok = await confirm({
                                  title: `Move "${r.reportNumber}" to Trash?`,
                                  message: "The report will be moved to the Trash folder. Administrators can restore it at any time.",
                                  confirmLabel: "Move to Trash",
                                  danger: true,
                                });
                                if (ok) del.mutate(r.id);
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </motion.tr>
                ))}
              </AnimatePresence>
            </Table>
            <Pagination page={page} pageSize={20} total={list.data?.total ?? 0} onPage={setPage} />
          </div>
        )}
      </Card>
    </div>
  );
}
