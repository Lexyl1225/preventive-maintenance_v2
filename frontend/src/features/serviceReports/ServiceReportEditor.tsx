import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, Check, ClipboardCheck, Clock, Eye, FileCheck2, FileText, Gauge, History,
  Pencil, PenLine, PenTool, Plus, Printer, RotateCcw, Save, ShieldCheck, Trash2, Users, Wrench, Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { useAuth } from "@/auth/AuthProvider";
import { PageLoader } from "@/components/graphics/Gear";
import { Button } from "@/components/ui/Button";
import { CrewPicker } from "@/components/ui/CrewPicker";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/Field";
import { useDialogs } from "@/components/ui/Modal";
import { SignaturePad } from "@/components/ui/SignaturePad";
import { Avatar, Badge } from "@/components/ui/Surface";
import { Time12hPicker } from "@/components/ui/Time12hPicker";
import { BRANCHES, COMPANIES } from "@/config/options";
import { api, errorMessage } from "@/lib/api";
import { splitCrew } from "@/lib/calc/performers";
import { useDraft } from "@/lib/useDraft";
import { cn, fmtDateTime } from "@/lib/utils";
import type { Approver, IrrAction, IrrOtherItem, PmReference, PmReferenceItem, ServiceReportRecord } from "@/types";
import { EditorHeader, Locked, Metric, Section } from "../documents/EditorChrome";
import { ReferencePicker, type ReferenceSiteInfo } from "./ReferencePicker";
import {
  computeDuration,
  emptyIrrOtherItem,
  emptyPmRefItem,
  emptyServiceReportForm,
  formatIrrItem,
  fromServiceReportRecord,
  IRR_ACTIONS,
  IRR_SUB_OPTIONS,
  matchingBuiltInIrrOption,
  MAX_IRR_OTHER_ITEMS,
  MAX_PM_REFERENCES,
  normalizeGeneralServices,
  normalizeSpecificServices,
  pmReferenceItems,
  REWIRING_SUB_OPTIONS,
  serviceReportCounts,
  syncInstallReplaceRepair,
  syncPmReference,
  TROUBLESHOOTING_OPTIONS,
  type ServiceReportForm,
  type TroubleshootingKey,
} from "./serviceReportForm";

const CUSTOM_APPROVER = "__custom__";

function PillToggle({
  label,
  active,
  onClick,
  disabled,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <motion.button
      type="button"
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.96 }}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-medium transition-colors",
        active
          ? "border-accent bg-accent text-accent-ink shadow-sm"
          : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink",
        disabled && "cursor-default opacity-70",
      )}
    >
      {active ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5 opacity-60" />}
      {label}
    </motion.button>
  );
}

function IrrTypeSelector({
  value,
  onChange,
  disabled,
}: {
  value: IrrAction | "";
  onChange: (next: IrrAction | "") => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-[11px] font-medium uppercase tracking-wide text-faint">Type:</span>
      {IRR_ACTIONS.map((act) => {
        const on = value === act;
        return (
          <button
            key={act}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onChange(on ? "" : act)}
            className={cn(
              "rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition",
              on ? "bg-ink text-bg" : "bg-sunken text-muted hover:text-ink",
              disabled && "cursor-default opacity-70",
            )}
          >
            {act}
          </button>
        );
      })}
    </div>
  );
}

export function ServiceReportEditor() {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // ?mode=view opens a saved report read-only (the list's View action); Edit drops the param.
  const viewOnly = !isNew && searchParams.get("mode") === "view";
  const [redirecting, setRedirecting] = useState(false);
  const qc = useQueryClient();
  const { user, isAdmin } = useAuth();
  const { confirm } = useDialogs();

  const currentUserLabel = user?.fullName || user?.email || "";
  const [form, setForm, clearDraft] = useDraft<ServiceReportForm>(
    isNew ? "service-report" : null,
    () => emptyServiceReportForm(currentUserLabel),
  );
  const [liveClock, setLiveClock] = useState(() => new Date().toISOString());
  const [customApprover, setCustomApprover] = useState(false);
  const [sigEnabled, setSigEnabled] = useState(false);
  const [prepSigEnabled, setPrepSigEnabled] = useState(false);

  // Live clock for auto-filled Time Logs preview while creating a new report
  useEffect(() => {
    if (!isNew) return;
    const t = setInterval(() => setLiveClock(new Date().toISOString()), 30_000);
    return () => clearInterval(t);
  }, [isNew]);

  const existing = useQuery({
    queryKey: ["/service-reports", Number(id)],
    queryFn: () => api.get<ServiceReportRecord>(`/service-reports/${id}`),
    enabled: !isNew,
  });

  const approversQuery = useQuery({
    queryKey: ["/service-reports/approvers"],
    queryFn: () => api.get<Approver[]>("/service-reports/approvers"),
    staleTime: 60_000,
  });
  const approvers = approversQuery.data ?? [];

  useEffect(() => {
    if (existing.data) {
      const next = fromServiceReportRecord(existing.data);
      setForm(next);
      setCustomApprover(!next.approvedByUserId && !!next.approvedByName);
      setSigEnabled(!!next.approvedSignature);
      setPrepSigEnabled(!!next.preparedSignature);
    }
  }, [existing.data, setForm]);

  useEffect(() => {
    if (isNew && currentUserLabel) {
      setForm((f) => ({
        ...f,
        preparedBy: currentUserLabel,
        loggedByName: currentUserLabel,
      }));
    }
  }, [isNew, currentUserLabel, setForm]);

  useEffect(() => {
    if (isNew && form.approvedSignature) setSigEnabled(true);
    if (isNew && form.preparedSignature) setPrepSigEnabled(true);
    if (isNew && !form.approvedByUserId && form.approvedByName) setCustomApprover(true);
    // Upgrade any older localStorage draft that didn't yet have per-item IRR types or multi-reference PM `items`
    if (isNew) {
      setForm((f) => ({
        ...f,
        specificServices: normalizeSpecificServices(f.specificServices),
        generalServices: normalizeGeneralServices(f.generalServices),
      }));
    }
  }, [isNew]); // eslint-disable-line react-hooks/exhaustive-deps

  const rec = existing.data;
  const inTrash = !isNew && !!rec?.deletedAt;
  const readOnly = inTrash || viewOnly;

  // ── Updaters ──
  const setField = <K extends keyof ServiceReportForm>(k: K, v: ServiceReportForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const updateIrr = (
    updater: (cur: ServiceReportForm["specificServices"]["installReplaceRepair"]) => ServiceReportForm["specificServices"]["installReplaceRepair"],
  ) =>
    setForm((f) => {
      const cur = normalizeSpecificServices(f.specificServices).installReplaceRepair;
      return {
        ...f,
        specificServices: {
          ...f.specificServices,
          installReplaceRepair: syncInstallReplaceRepair(updater(cur)),
        },
      };
    });

  const toggleIrrItem = (item: string) =>
    updateIrr((cur) => {
      const exists = cur.items.includes(item);
      const items = exists ? cur.items.filter((x) => x !== item) : [...cur.items, item];
      const itemTypes = { ...cur.itemTypes };
      if (exists && item !== "Others") delete itemTypes[item];
      const otherItems = items.includes("Others")
        ? (cur.otherItems.length > 0 ? cur.otherItems : [emptyIrrOtherItem()])
        : [];
      return { ...cur, enabled: true, items, itemTypes, otherItems };
    });

  const setIrrItemType = (item: string, action: IrrAction | "") =>
    updateIrr((cur) => ({
      ...cur,
      enabled: true,
      items: cur.items.includes(item) ? cur.items : [...cur.items, item],
      itemTypes: { ...cur.itemTypes, [item]: action },
    }));

  const setIrrOtherItem = (idx: number, next: IrrOtherItem) =>
    updateIrr((cur) => ({
      ...cur,
      enabled: true,
      items: cur.items.includes("Others") ? cur.items : [...cur.items, "Others"],
      otherItems: cur.otherItems.map((it, i) => (i === idx ? next : it)),
    }));

  const addIrrOtherItem = () =>
    updateIrr((cur) => {
      if (cur.otherItems.length >= MAX_IRR_OTHER_ITEMS) return cur;
      return {
        ...cur,
        enabled: true,
        items: cur.items.includes("Others") ? cur.items : [...cur.items, "Others"],
        otherItems: [...cur.otherItems, emptyIrrOtherItem()],
      };
    });

  const removeIrrOtherItem = (idx: number) =>
    updateIrr((cur) => {
      const next = cur.otherItems.filter((_, i) => i !== idx);
      return {
        ...cur,
        otherItems: next.length > 0 ? next : [emptyIrrOtherItem()],
      };
    });

  const toggleRewiringItem = (item: string) =>
    setForm((f) => {
      const cur = f.specificServices.rewiring;
      const exists = cur.items.includes(item);
      const items = exists ? cur.items.filter((x) => x !== item) : [...cur.items, item];
      return {
        ...f,
        specificServices: {
          ...f.specificServices,
          rewiring: {
            ...cur,
            enabled: true,
            items,
            othersText: items.includes("Others") ? cur.othersText : "",
          },
        },
      };
    });

  type PmKey = "checklist" | "loadBalancing" | "meggerTest";

  const updatePmRef = (key: PmKey, updater: (cur: PmReference) => PmReference) =>
    setForm((f) => {
      const pmNorm = normalizeGeneralServices(f.generalServices).preventiveMaintenance;
      const next = syncPmReference(updater(pmNorm[key]));
      return {
        ...f,
        generalServices: {
          ...f.generalServices,
          preventiveMaintenance: {
            ...pmNorm,
            [key]: next,
          },
        },
      };
    });

  const setPmEnabled = (key: PmKey, enabled: boolean) =>
    updatePmRef(key, (cur) => ({
      ...cur,
      enabled,
      items: cur.items.length > 0 ? cur.items : [emptyPmRefItem()],
    }));

  const setPmItem = (key: PmKey, idx: number, item: PmReferenceItem) =>
    updatePmRef(key, (cur) => ({
      ...cur,
      enabled: true,
      items: cur.items.map((it, i) => (i === idx ? item : it)),
    }));

  const addPmItem = (key: PmKey) =>
    updatePmRef(key, (cur) => {
      if (cur.items.length >= MAX_PM_REFERENCES) return cur;
      return {
        ...cur,
        enabled: true,
        items: [...cur.items, emptyPmRefItem()],
      };
    });

  const removePmItem = (key: PmKey, idx: number) =>
    updatePmRef(key, (cur) => {
      const nextItems = cur.items.filter((_, i) => i !== idx);
      return {
        ...cur,
        items: nextItems.length > 0 ? nextItems : [emptyPmRefItem()],
      };
    });

  const setTroubleshooting = (key: TroubleshootingKey, patch: { enabled?: boolean; remarks?: string; label?: string }) =>
    setForm((f) => ({
      ...f,
      generalServices: {
        ...f.generalServices,
        troubleshooting: {
          ...f.generalServices.troubleshooting,
          [key]: { ...f.generalServices.troubleshooting[key], ...patch },
        },
      },
    }));

  const applySiteInfo = (site: ReferenceSiteInfo) => {
    setForm((f) => ({
      ...f,
      branchName: site.branchName || f.branchName,
      branchCode: site.branchCode || f.branchCode,
      company: site.company || f.company,
      location: site.location || f.location,
    }));
    toast.success("Site details copied from attached reference");
  };

  // ── Derived metrics ──
  const counts = useMemo(() => serviceReportCounts(form), [form]);
  const duration = useMemo(() => computeDuration(form.timeStarted, form.timeCompleted), [form.timeStarted, form.timeCompleted]);
  const crew = useMemo(() => splitCrew(form.performedBy), [form.performedBy]);

  // ── Mutations ──
  const refreshLists = () => {
    qc.invalidateQueries({ queryKey: ["/service-reports"] });
    qc.invalidateQueries({ queryKey: ["stats"] });
  };

  const save = useMutation({
    mutationFn: async () => {
      if (!form.reportNumber.trim()) throw new Error("Please enter a report number.");
      if (!form.serviceDate) throw new Error("Please pick a service date.");
      if (counts.totalServices === 0) {
        throw new Error("Please select at least one service under Specific Electrical Services or General Services.");
      }
      if (form.specificServices.installReplaceRepair.enabled && form.specificServices.installReplaceRepair.items.includes("Others")) {
        const customEntries = form.specificServices.installReplaceRepair.otherItems ?? [];
        const filledCustom = customEntries.filter((it) => it.name.trim() !== "");
        if (filledCustom.length === 0) {
          throw new Error("Please specify at least one 'Others' equipment / component under Installation / Replacement / Repair.");
        }
        const dupBuiltIn = filledCustom.map((it) => matchingBuiltInIrrOption(it.name)).find(Boolean);
        if (dupBuiltIn) {
          throw new Error(`“${dupBuiltIn}” is already in the equipment list under Installation / Replacement / Repair. Please select it there instead.`);
        }
      }
      if (form.specificServices.rewiring.enabled && form.specificServices.rewiring.items.includes("Others") && !form.specificServices.rewiring.othersText.trim()) {
        throw new Error("Please specify the 'Others' item under Re-wiring.");
      }
      if (form.specificServices.others.enabled && !form.specificServices.others.text.trim()) {
        throw new Error("Please describe the 'Others' service under Specific Electrical Services.");
      }
      const payload = {
        ...form,
        preparedSignature: prepSigEnabled ? form.preparedSignature : null,
        approvedSignature: sigEnabled ? form.approvedSignature : null,
      };
      return isNew
        ? api.post<ServiceReportRecord>("/service-reports", payload)
        : api.put<ServiceReportRecord>(`/service-reports/${id}`, payload);
    },
    onSuccess: (saved) => {
      refreshLists();
      if (isNew) {
        clearDraft();
        toast.success("Service report record created successfully", { toasterId: "center", description: saved.reportNumber, duration: 2500 });
        setRedirecting(true);
        // Let the confirmation register before returning to the list.
        window.setTimeout(() => navigate("/service-reports", { replace: true }), 1200);
        return;
      }
      toast.success("Service Report updated");
      setForm(fromServiceReportRecord(saved));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const moveToTrash = useMutation({
    mutationFn: () => api.del(`/service-reports/${id}`),
    onSuccess: () => {
      refreshLists();
      toast.success("Service Report moved to Trash");
      navigate("/service-reports", { replace: true });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const restore = useMutation({
    mutationFn: () => api.post<ServiceReportRecord>(`/service-reports/${id}/restore`),
    onSuccess: (restored) => {
      refreshLists();
      qc.setQueryData(["/service-reports", Number(id)], restored);
      toast.success("Service Report restored from Trash");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const print = () => {
    const draftForPrint: ServiceReportForm = {
      ...form,
      preparedSignature: prepSigEnabled ? form.preparedSignature : null,
      approvedSignature: sigEnabled ? form.approvedSignature : null,
      loggedAt: isNew ? liveClock : (rec?.loggedAt ?? form.loggedAt),
      loggedByName: isNew ? currentUserLabel : (rec?.loggedByName ?? form.loggedByName),
    };
    navigate(`/print/service-reports/${isNew ? "draft" : id}`, { state: { draft: draftForPrint } });
  };

  if (!isNew && existing.isLoading) return <PageLoader />;

  const spec = form.specificServices;
  const pm = form.generalServices.preventiveMaintenance;
  const ts = form.generalServices.troubleshooting;

  const approverSelectValue = customApprover
    ? CUSTOM_APPROVER
    : form.approvedByUserId
      ? String(form.approvedByUserId)
      : "";

  return (
    <div>
      <EditorHeader
        back={inTrash ? "/service-reports?folder=trash" : "/service-reports"}
        backLabel="Back to service reports"
        icon={<FileText className="h-5 w-5" />}
        title={isNew ? "New Service Report" : form.branchName ? `${form.branchName} — Service Report` : form.reportNumber}
        subtitle={form.reportNumber}
        badge={
          isNew ? (
            <Badge tone="info">Draft autosaved</Badge>
          ) : inTrash ? (
            <Badge tone="danger"><Trash2 className="h-3 w-3" /> In Trash</Badge>
          ) : viewOnly ? (
            <Badge tone="info"><Eye className="h-3 w-3" /> View only</Badge>
          ) : (
            <Badge tone="ok" dot>Saved</Badge>
          )
        }
        actions={
          viewOnly && !inTrash ? (
            <>
              <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={print}>Print</Button>
              <Button icon={<Pencil className="h-4 w-4" />} onClick={() => navigate(`/service-reports/${id}`, { replace: true })}>Edit</Button>
            </>
          ) : inTrash ? (
            <>
              <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={print}>Print</Button>
              {isAdmin && (
                <Button icon={<RotateCcw className="h-4 w-4" />} loading={restore.isPending} onClick={() => restore.mutate()}>
                  Restore from Trash
                </Button>
              )}
            </>
          ) : (
            <>
              {isNew ? (
                <Button
                  variant="ghost"
                  icon={<RotateCcw className="h-4 w-4" />}
                  onClick={async () => {
                    if (await confirm({ title: "Reset this Service Report?", message: "All unsaved fields will be cleared.", confirmLabel: "Reset", danger: true })) {
                      setForm(emptyServiceReportForm(currentUserLabel));
                      setCustomApprover(false);
                      setSigEnabled(false);
                    }
                  }}
                >
                  Reset
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  className="text-danger hover:bg-danger-soft hover:text-danger"
                  icon={<Trash2 className="h-4 w-4" />}
                  loading={moveToTrash.isPending}
                  onClick={async () => {
                    if (await confirm({
                      title: `Move "${form.reportNumber}" to Trash?`,
                      message: "This report will be moved to the Trash folder where an administrator can restore it.",
                      confirmLabel: "Move to Trash",
                      danger: true,
                    })) {
                      moveToTrash.mutate();
                    }
                  }}
                >
                  Delete
                </Button>
              )}
              <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={print}>Print</Button>
              <Button icon={<Save className="h-4 w-4" />} loading={save.isPending || redirecting} onClick={() => save.mutate()}>
                {isNew ? "Save report" : "Save changes"}
              </Button>
            </>
          )
        }
      />

      {inTrash && rec?.deletedAt && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger-soft/60 px-5 py-3.5 text-sm">
          <div className="flex items-center gap-3 text-ink">
            <Trash2 className="h-5 w-5 shrink-0 text-danger" />
            <div>
              <div className="font-semibold">This Service Report is in the Trash</div>
              <div className="text-xs text-muted">
                Deleted {fmtDateTime(rec.deletedAt)}{rec.deletedByName ? ` by ${rec.deletedByName}` : ""}. Read-only until restored by an administrator.
              </div>
            </div>
          </div>
          {isAdmin && (
            <Button size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" />} loading={restore.isPending} onClick={() => restore.mutate()}>
              Restore report
            </Button>
          )}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_310px]">
        <Locked locked={readOnly || redirecting} className="space-y-6">
          {/* Report & Site Information */}
          <Section title="Report & Site Information" icon={<FileCheck2 className="h-4 w-4" />}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Report number" required>
                <Input
                  value={form.reportNumber}
                  onChange={(e) => setField("reportNumber", e.target.value)}
                  className="font-mono"
                  placeholder="SR-YYYYMMDD-HHMMSS"
                />
              </Field>
              <Field label="Service date" required>
                <Input type="date" value={form.serviceDate} onChange={(e) => setField("serviceDate", e.target.value)} />
              </Field>
              <Field label="Branch code">
                <Input value={form.branchCode} onChange={(e) => setField("branchCode", e.target.value)} placeholder="e.g. TW-01, FH-04" />
              </Field>
              <Field label="Branch name">
                <Input list="sr-branch-list" value={form.branchName} onChange={(e) => setField("branchName", e.target.value)} placeholder="Select or type branch" />
                <datalist id="sr-branch-list">{BRANCHES.map((b) => <option key={b} value={b} />)}</datalist>
              </Field>
              <Field label="Company">
                <Input list="sr-company-list" value={form.company} onChange={(e) => setField("company", e.target.value)} placeholder="Select or type company" />
                <datalist id="sr-company-list">{COMPANIES.map((c) => <option key={c} value={c} />)}</datalist>
              </Field>
              <Field label="Location">
                <Input value={form.location} onChange={(e) => setField("location", e.target.value)} placeholder="Mall / building / address" />
              </Field>
            </div>
          </Section>

          {/* A. Specific Electrical Services */}
          <Section
            title="A. Specific Electrical Services"
            icon={<Zap className="h-4 w-4" />}
            delay={0.03}
            actions={<Badge tone={counts.specificCount > 0 ? "info" : "neutral"}>{counts.specificCount} selected</Badge>}
          >
            <div className="space-y-4">
              {/* 1. Installation / Replacement / Repair */}
              {(() => {
                const irr = spec.installReplaceRepair;
                const irrItemTypes = irr.itemTypes ?? {};
                const selectedBuiltInItems = irr.items.filter((x) => x !== "Others");
                const irrOtherItems = Array.isArray(irr.otherItems) && irr.otherItems.length > 0
                  ? irr.otherItems
                  : [emptyIrrOtherItem()];
                const atOtherLimit = irrOtherItems.length >= MAX_IRR_OTHER_ITEMS;

                return (
                  <div className={cn("rounded-xl border p-4 transition-colors", irr.enabled ? "border-accent/50 bg-accent-soft/25" : "border-line bg-surface")}>
                    <Checkbox
                      checked={irr.enabled}
                      onChange={(enabled) =>
                        setForm((f) => ({
                          ...f,
                          specificServices: {
                            ...f.specificServices,
                            installReplaceRepair: { ...f.specificServices.installReplaceRepair, enabled },
                          },
                        }))
                      }
                      label={<span className="font-semibold text-ink">Installation / Replacement / Repair</span>}
                    />

                    <AnimatePresence initial={false}>
                      {irr.enabled && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="mt-3 border-t border-line pt-3">
                            <div className="mb-2 text-xs font-medium text-muted">Select applicable equipment / components:</div>
                            <div className="flex flex-wrap gap-2">
                              {IRR_SUB_OPTIONS.map((opt) => {
                                const active = irr.items.includes(opt);
                                const action = opt !== "Others" ? irrItemTypes[opt] : undefined;
                                return (
                                  <PillToggle
                                    key={opt}
                                    label={active && action ? formatIrrItem(opt, action) : opt}
                                    active={active}
                                    disabled={inTrash}
                                    onClick={() => toggleIrrItem(opt)}
                                  />
                                );
                              })}
                            </div>

                            {selectedBuiltInItems.length > 0 && (
                              <div className="mt-3 space-y-2">
                                {selectedBuiltInItems.map((opt) => {
                                  const action = irrItemTypes[opt] ?? "";
                                  return (
                                    <div
                                      key={opt}
                                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/80 bg-surface/80 px-3 py-2"
                                    >
                                      <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                                        {action && (
                                          <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] font-semibold text-bg">
                                            [{action}]
                                          </span>
                                        )}
                                        <span>{opt}</span>
                                      </div>
                                      <IrrTypeSelector
                                        value={action}
                                        onChange={(next) => setIrrItemType(opt, next)}
                                        disabled={inTrash}
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            <AnimatePresence initial={false}>
                              {irr.items.includes("Others") && (
                                <motion.div
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: "auto", opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  className="overflow-hidden"
                                >
                                  <div className="mt-3 rounded-xl border border-line bg-surface/60 p-3">
                                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-xs font-semibold text-ink">
                                        Specify other equipment / components <span className="text-danger">*</span>
                                      </span>
                                      {!inTrash && (
                                        <button
                                          type="button"
                                          disabled={atOtherLimit}
                                          onClick={addIrrOtherItem}
                                          className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink transition hover:border-accent hover:bg-accent-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                                          title={atOtherLimit ? `Maximum of ${MAX_IRR_OTHER_ITEMS} custom items reached` : "Add another equipment / component"}
                                        >
                                          <Plus className="h-3.5 w-3.5 text-accent-strong" />
                                          Add
                                        </button>
                                      )}
                                    </div>

                                    <div className="space-y-2.5">
                                      {irrOtherItems.map((entry, idx) => {
                                        const dupBuiltIn = matchingBuiltInIrrOption(entry.name);
                                        return (
                                          <div
                                            key={idx}
                                            className="space-y-2 rounded-xl border border-line/80 bg-surface/80 p-2.5"
                                          >
                                            <div className="flex flex-wrap items-center gap-2">
                                              {irrOtherItems.length > 1 && (
                                                <span
                                                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-sunken font-mono text-xs font-bold text-muted"
                                                  title={`Custom item #${idx + 1}`}
                                                >
                                                  {idx + 1}
                                                </span>
                                              )}
                                              <div className="min-w-[200px] flex-1">
                                                <Input
                                                  value={entry.name}
                                                  disabled={inTrash}
                                                  onChange={(e) => setIrrOtherItem(idx, { ...entry, name: e.target.value })}
                                                  placeholder="e.g. Magnetic contactor, busbar insulator, wall outlet…"
                                                  className={cn("h-9 text-[13px]", dupBuiltIn && "border-danger focus:border-danger")}
                                                />
                                              </div>
                                              {irrOtherItems.length > 1 && !inTrash && (
                                                <button
                                                  type="button"
                                                  onClick={() => removeIrrOtherItem(idx)}
                                                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
                                                  aria-label="Remove custom item"
                                                  title="Remove this custom item"
                                                >
                                                  <Trash2 className="h-4 w-4" />
                                                </button>
                                              )}
                                            </div>

                                            {dupBuiltIn && (
                                              <div className="text-xs text-danger">
                                                “{dupBuiltIn}” is already in the equipment list above — please select it there instead.
                                              </div>
                                            )}

                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                              <IrrTypeSelector
                                                value={entry.action}
                                                onChange={(next) => setIrrOtherItem(idx, { ...entry, action: next })}
                                                disabled={inTrash}
                                              />
                                              {entry.name.trim() && (
                                                <span className="text-xs font-medium text-muted">
                                                  {formatIrrItem(entry.name, entry.action)}
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })}

                                      {!inTrash && (
                                        <div className="flex items-center justify-between pt-1">
                                          <button
                                            type="button"
                                            disabled={atOtherLimit}
                                            onClick={addIrrOtherItem}
                                            className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-line-strong bg-surface/60 px-3 py-1.5 text-xs font-semibold text-muted transition hover:border-accent hover:bg-accent-soft/50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                                          >
                                            <Plus className="h-3.5 w-3.5 text-accent-strong" />
                                            Add another equipment / component
                                          </button>
                                          {irrOtherItems.length > 1 && (
                                            <span className="text-[11px] tabular-nums text-faint">
                                              {irrOtherItems.length} / {MAX_IRR_OTHER_ITEMS} entries
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })()}

              {/* 2. Re-wiring */}
              <div className={cn("rounded-xl border p-4 transition-colors", spec.rewiring.enabled ? "border-accent/50 bg-accent-soft/25" : "border-line bg-surface")}>
                <Checkbox
                  checked={spec.rewiring.enabled}
                  onChange={(enabled) =>
                    setForm((f) => ({
                      ...f,
                      specificServices: {
                        ...f.specificServices,
                        rewiring: { ...f.specificServices.rewiring, enabled },
                      },
                    }))
                  }
                  label={<span className="font-semibold text-ink">Re-wiring</span>}
                />

                <AnimatePresence initial={false}>
                  {spec.rewiring.enabled && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="overflow-hidden"
                    >
                      <div className="mt-3 border-t border-line pt-3">
                        <div className="mb-2 text-xs font-medium text-muted">Select lines re-wired:</div>
                        <div className="flex flex-wrap gap-2">
                          {REWIRING_SUB_OPTIONS.map((opt) => (
                            <PillToggle
                              key={opt}
                              label={opt}
                              active={spec.rewiring.items.includes(opt)}
                              disabled={inTrash}
                              onClick={() => toggleRewiringItem(opt)}
                            />
                          ))}
                        </div>
                        <AnimatePresence initial={false}>
                          {spec.rewiring.items.includes("Others") && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              className="overflow-hidden"
                            >
                              <Field label="Specify other re-wiring lines" required className="mt-3">
                                <Input
                                  value={spec.rewiring.othersText}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      specificServices: {
                                        ...f.specificServices,
                                        rewiring: { ...f.specificServices.rewiring, othersText: e.target.value },
                                      },
                                    }))
                                  }
                                  placeholder="e.g. Grounding conductor, control wire, signage feeder…"
                                />
                              </Field>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* 3. Others */}
              <div className={cn("rounded-xl border p-4 transition-colors", spec.others.enabled ? "border-accent/50 bg-accent-soft/25" : "border-line bg-surface")}>
                <Checkbox
                  checked={spec.others.enabled}
                  onChange={(enabled) =>
                    setForm((f) => ({
                      ...f,
                      specificServices: {
                        ...f.specificServices,
                        others: { ...f.specificServices.others, enabled },
                      },
                    }))
                  }
                  label={<span className="font-semibold text-ink">Others</span>}
                />

                <AnimatePresence initial={false}>
                  {spec.others.enabled && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="overflow-hidden"
                    >
                      <Field label="Describe other specific electrical service" required className="mt-3 border-t border-line pt-3">
                        <Textarea
                          rows={2}
                          className="min-h-[64px]"
                          value={spec.others.text}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              specificServices: {
                                ...f.specificServices,
                                others: { ...f.specificServices.others, text: e.target.value },
                              },
                            }))
                          }
                          placeholder="Specify electrical work performed…"
                        />
                      </Field>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </Section>

          {/* B. General Services */}
          <Section
            title="B. General Services"
            icon={<Wrench className="h-4 w-4" />}
            delay={0.06}
            actions={<Badge tone={counts.pmCount + counts.tsCount > 0 ? "info" : "neutral"}>{counts.pmCount + counts.tsCount} selected</Badge>}
          >
            <div className="space-y-6">
              {/* Preventive Maintenance */}
              <div>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span className="h-4 w-1 rounded-full bg-accent" />
                  <h3 className="font-display text-sm font-bold text-ink">Preventive Maintenance</h3>
                  <span className="text-xs text-muted">— attach one or more reference numbers from existing reports</span>
                </div>

                <div className="space-y-3">
                  {(
                    [
                      { key: "checklist", title: "Checklist", singular: "Checklist", source: "/checklists", icon: ClipboardCheck },
                      { key: "loadBalancing", title: "Full Load Test / Load Balancing", singular: "Load Balancing", source: "/load-balancing", icon: Gauge },
                      { key: "meggerTest", title: "Megger Test", singular: "Megger Test", source: "/megger", icon: Zap },
                    ] as const
                  ).map(({ key, title, singular, source, icon: Icon }) => {
                    const refVal = pm[key];
                    const refItems = Array.isArray(refVal.items) && refVal.items.length > 0
                      ? refVal.items
                      : [emptyPmRefItem()];
                    const filledCount = pmReferenceItems(refVal).length;
                    const atLimit = refItems.length >= MAX_PM_REFERENCES;
                    const allRecordIds = new Set(
                      refItems.map((it) => it.recordId).filter((rid): rid is number => rid !== null),
                    );

                    return (
                      <div
                        key={key}
                        className={cn(
                          "rounded-xl border p-3.5 transition-colors",
                          refVal.enabled ? "border-info/40 bg-info-soft/25" : "border-line bg-surface",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <Checkbox
                              checked={refVal.enabled}
                              onChange={(enabled) => setPmEnabled(key, enabled)}
                              label={
                                <span className="inline-flex items-center gap-2 font-semibold text-ink">
                                  <Icon className="h-4 w-4 text-accent-strong" />
                                  {title}
                                </span>
                              }
                            />
                            {refVal.enabled && filledCount > 0 && (
                              <Badge tone="info" className="px-2 py-0 text-[11px]">
                                {filledCount} attached
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] text-faint">{source}</span>
                            {refVal.enabled && !inTrash && (
                              <button
                                type="button"
                                disabled={atLimit}
                                onClick={() => addPmItem(key)}
                                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink transition hover:border-accent hover:bg-accent-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                                title={atLimit ? `Maximum of ${MAX_PM_REFERENCES} references reached` : `Add another ${singular}`}
                              >
                                <Plus className="h-3.5 w-3.5 text-accent-strong" />
                                Add
                              </button>
                            )}
                          </div>
                        </div>

                        <AnimatePresence initial={false}>
                          {refVal.enabled && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              className="overflow-visible"
                            >
                              <div className="mt-3 space-y-2.5 border-t border-line pt-3">
                                {refItems.map((item, idx) => (
                                  <div
                                    key={idx}
                                    className={cn(
                                      refItems.length > 1 && "rounded-xl border border-line/80 bg-surface/80 p-2.5",
                                    )}
                                  >
                                    <ReferencePicker
                                      kind={key}
                                      value={item}
                                      index={idx}
                                      showIndex={refItems.length > 1}
                                      usedRecordIds={allRecordIds}
                                      onChange={(next) => setPmItem(key, idx, next)}
                                      onApplySite={applySiteInfo}
                                      onRemove={refItems.length > 1 ? () => removePmItem(key, idx) : undefined}
                                      disabled={inTrash}
                                    />
                                  </div>
                                ))}

                                {!inTrash && (
                                  <div className="flex items-center justify-between pt-1">
                                    <button
                                      type="button"
                                      disabled={atLimit}
                                      onClick={() => addPmItem(key)}
                                      className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-line-strong bg-surface/60 px-3 py-1.5 text-xs font-semibold text-muted transition hover:border-accent hover:bg-accent-soft/50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                      <Plus className="h-3.5 w-3.5 text-accent-strong" />
                                      Add another {singular}
                                    </button>
                                    {refItems.length > 1 && (
                                      <span className="text-[11px] tabular-nums text-faint">
                                        {refItems.length} / {MAX_PM_REFERENCES} entries
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Troubleshooting */}
              <div className="border-t border-line pt-5">
                <div className="mb-3 flex items-center gap-2">
                  <span className="h-4 w-1 rounded-full bg-warn" />
                  <h3 className="font-display text-sm font-bold text-ink">Troubleshooting</h3>
                  <span className="text-xs text-muted">— each selected item includes a remarks field</span>
                </div>

                <div className="space-y-3">
                  {TROUBLESHOOTING_OPTIONS.map((opt) => {
                    const item = ts[opt.key];
                    const isOthers = opt.key === "others";
                    return (
                      <div
                        key={opt.key}
                        className={cn(
                          "rounded-xl border p-3.5 transition-colors",
                          item.enabled ? "border-warn/45 bg-warn-soft/25" : "border-line bg-surface",
                        )}
                      >
                        <Checkbox
                          checked={item.enabled}
                          onChange={(enabled) => setTroubleshooting(opt.key, { enabled })}
                          label={<span className="font-semibold text-ink">{opt.label}</span>}
                        />
                        <AnimatePresence initial={false}>
                          {item.enabled && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              className="overflow-hidden"
                            >
                              <div className="mt-3 space-y-2.5 border-t border-line pt-3">
                                {isOthers && (
                                  <Field label="Specify troubleshooting system / equipment">
                                    <Input
                                      value={ts.others.label}
                                      onChange={(e) => setTroubleshooting("others", { label: e.target.value })}
                                      placeholder="e.g. Emergency light circuit, Exhaust fan, FDAS line…"
                                    />
                                  </Field>
                                )}
                                <Field label="Remarks">
                                  <Textarea
                                    rows={2}
                                    className="min-h-[60px]"
                                    value={item.remarks}
                                    onChange={(e) => setTroubleshooting(opt.key, { remarks: e.target.value })}
                                    placeholder={opt.placeholder}
                                  />
                                </Field>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </Section>

          {/* C. Service Hours */}
          <Section
            title="C. Service Hours"
            icon={<Clock className="h-4 w-4" />}
            delay={0.09}
            actions={
              duration && (
                <Badge tone={duration.overnight ? "warn" : "ok"}>
                  {duration.overnight ? `Overnight · ${duration.label}` : `Duration: ${duration.label}`}
                </Badge>
              )
            }
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Time Started" hint="12-hour format with AM/PM">
                <Time12hPicker
                  value={form.timeStarted}
                  onChange={(v) => setField("timeStarted", v)}
                  disabled={inTrash}
                />
              </Field>
              <Field label="Time Completed" hint="12-hour format with AM/PM">
                <Time12hPicker
                  value={form.timeCompleted}
                  onChange={(v) => setField("timeCompleted", v)}
                  disabled={inTrash}
                />
              </Field>
            </div>
          </Section>

          {/* D. Manpower */}
          <Section
            title="D. Manpower"
            icon={<Users className="h-4 w-4" />}
            delay={0.12}
            actions={<Badge tone={crew.length > 0 ? "info" : "neutral"}>{crew.length}/4 technicians</Badge>}
          >
            <Field
              label="Performed by"
              hint="Select 1 to 4 Electricians / Technicians, or add a custom name."
            >
              <CrewPicker value={form.performedBy} onChange={(v) => setField("performedBy", v)} />
            </Field>
          </Section>

          {/* E. Time Logs */}
          <Section title="E. Time Logs" icon={<History className="h-4 w-4" />} delay={0.15}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-4 py-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-strong">
                  <Clock className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-faint">Logged time (auto)</div>
                  <div className="truncate text-sm font-semibold text-ink">
                    {fmtDateTime(isNew ? liveClock : (rec?.loggedAt ?? form.loggedAt))}
                  </div>
                  <div className="text-[11px] text-muted">
                    {isNew ? "Stamped automatically upon saving" : "Recorded at initial submission"}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-4 py-3">
                <Avatar name={isNew ? currentUserLabel : (rec?.loggedByName ?? form.loggedByName)} />
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-faint">Logged by (auto)</div>
                  <div className="truncate text-sm font-semibold text-ink">
                    {(isNew ? currentUserLabel : (rec?.loggedByName ?? form.loggedByName)) || "—"}
                  </div>
                  <div className="text-[11px] text-muted">Current user account</div>
                </div>
              </div>
            </div>
          </Section>

          {/* F. Signatories */}
          <Section title="F. Signatories" icon={<PenLine className="h-4 w-4" />} delay={0.18}>
            <div className="grid gap-5 lg:grid-cols-2">
              {/* Prepared by */}
              <div className="rounded-xl border border-line bg-surface-2/60 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted">Prepared by</span>
                  <Badge tone="neutral">Auto-filled</Badge>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5">
                  <Avatar name={form.preparedBy || currentUserLabel} className="h-8 w-8 text-xs" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-ink">{form.preparedBy || currentUserLabel || "—"}</div>
                    <div className="text-[11px] text-muted">Current signed-in user</div>
                  </div>
                </div>

                {/* E-signature toggle (same as Approved by) */}
                <div className="mt-3 border-t border-line pt-3">
                  <Checkbox
                    checked={prepSigEnabled}
                    onChange={(on) => {
                      setPrepSigEnabled(on);
                      if (!on) setField("preparedSignature", null);
                    }}
                    label={
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                        <PenTool className="h-3.5 w-3.5 text-accent-strong" /> Add e-signature
                      </span>
                    }
                  />

                  <AnimatePresence initial={false}>
                    {prepSigEnabled && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="mt-3 overflow-hidden"
                      >
                        <SignaturePad
                          value={form.preparedSignature}
                          onChange={(dataUrl) => setField("preparedSignature", dataUrl)}
                          disabled={inTrash}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Approved by */}
              <div className="rounded-xl border border-line bg-surface-2/60 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted">Approved by</span>
                  <Badge tone={form.approvedByName ? "ok" : "neutral"}>
                    {form.approvedByUserId ? "Admin account" : form.approvedByName ? "Custom name" : "Optional"}
                  </Badge>
                </div>

                <div className="space-y-3">
                  <Field label="Select administrator or enter name">
                    <Select
                      value={approverSelectValue}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === CUSTOM_APPROVER) {
                          setCustomApprover(true);
                          setForm((f) => ({ ...f, approvedByUserId: null }));
                        } else if (!val) {
                          setCustomApprover(false);
                          setForm((f) => ({ ...f, approvedByUserId: null, approvedByName: "" }));
                        } else {
                          const picked = approvers.find((a) => String(a.id) === val);
                          setCustomApprover(false);
                          setForm((f) => ({
                            ...f,
                            approvedByUserId: picked ? picked.id : null,
                            approvedByName: picked ? (picked.fullName || picked.email) : "",
                          }));
                        }
                      }}
                    >
                      <option value="">Select an administrator…</option>
                      {approvers.map((a) => (
                        <option key={a.id} value={String(a.id)}>
                          {a.fullName ? `${a.fullName} (${a.email})` : a.email}
                        </option>
                      ))}
                      <option value={CUSTOM_APPROVER}>Other / Free-text name…</option>
                    </Select>
                  </Field>

                  <AnimatePresence initial={false}>
                    {customApprover && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <Field label="Approver name">
                          <Input
                            value={form.approvedByName}
                            onChange={(e) => setForm((f) => ({ ...f, approvedByUserId: null, approvedByName: e.target.value }))}
                            placeholder="Type approver's full name & title"
                          />
                        </Field>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* E-signature toggle */}
                  <div className="border-t border-line pt-3">
                    <Checkbox
                      checked={sigEnabled}
                      onChange={(on) => {
                        setSigEnabled(on);
                        if (!on) setField("approvedSignature", null);
                      }}
                      label={
                        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                          <PenTool className="h-3.5 w-3.5 text-accent-strong" /> Add e-signature
                        </span>
                      }
                    />

                    <AnimatePresence initial={false}>
                      {sigEnabled && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="mt-3 overflow-hidden"
                        >
                          <SignaturePad
                            value={form.approvedSignature}
                            onChange={(dataUrl) => setField("approvedSignature", dataUrl)}
                            disabled={inTrash}
                          />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>
            </div>

            <Field label="Additional notes / overall remarks" className="mt-5">
              <Textarea
                value={form.overallRemarks}
                onChange={(e) => setField("overallRemarks", e.target.value)}
                placeholder="Optional summary notes, follow-up items, or client feedback…"
              />
            </Field>
          </Section>
        </Locked>

        {/* Sticky live summary sidebar */}
        <div className="xl:sticky xl:top-36 xl:self-start">
          <Section title="Report Summary" icon={<ShieldCheck className="h-4 w-4" />}>
            <div className="grid grid-cols-2 gap-2.5">
              <Metric label="Services" value={counts.totalServices} tone={counts.totalServices > 0 ? "ok" : "warn"} />
              <Metric label="Manpower" value={`${crew.length} / 4`} tone={crew.length > 0 ? "ok" : undefined} />
            </div>

            <div className="mt-4 space-y-2 border-t border-line pt-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted">Specific Electrical</span>
                <span className="font-semibold tabular-nums text-ink">{counts.specificCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Preventive Maint.</span>
                <span className="font-semibold tabular-nums text-ink">
                  {counts.pmCount}
                  {counts.pmRefCount > 0 && (
                    <span className="ml-1 font-normal text-muted">({counts.pmRefCount} ref{counts.pmRefCount === 1 ? "" : "s"})</span>
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Troubleshooting</span>
                <span className="font-semibold tabular-nums text-ink">{counts.tsCount}</span>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-2">
                <span className="text-muted">Service hours</span>
                <span className="font-semibold text-ink">{duration ? duration.label : "Not set"}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Approver</span>
                <span className="max-w-[140px] truncate font-semibold text-ink">{form.approvedByName || "Not set"}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Preparer e-signature</span>
                {prepSigEnabled && form.preparedSignature
                  ? <Badge tone="ok" className="px-2 py-0 text-[10.5px]">Attached</Badge>
                  : <span className="text-faint">None</span>}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Approver e-signature</span>
                {sigEnabled && form.approvedSignature
                  ? <Badge tone="ok" className="px-2 py-0 text-[10.5px]">Attached</Badge>
                  : <span className="text-faint">None</span>}
              </div>
            </div>

            {counts.totalServices === 0 && !readOnly && (
              <div className="mt-4 flex items-start gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-xs text-warn">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                Select at least one service in Section A or Section B before saving.
              </div>
            )}

            <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
              <Button variant="secondary" className="w-full" icon={<Printer className="h-4 w-4" />} onClick={print}>
                Preview &amp; Print A4
              </Button>
              {!readOnly && (
                <Button className="w-full" icon={<Save className="h-4 w-4" />} loading={save.isPending || redirecting} onClick={() => save.mutate()}>
                  {isNew ? "Save report" : "Save changes"}
                </Button>
              )}
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}
