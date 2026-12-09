import { refNumber, str, todayISO } from "@/lib/utils";
import type {
  GeneralServices,
  IrrAction,
  PmReference,
  PmReferenceItem,
  ServiceReportRecord,
  SpecificServices,
} from "@/types";

export const IRR_ACTIONS: readonly IrrAction[] = ["Installation", "Replacement", "Repair"];

export const IRR_SUB_OPTIONS = [
  "Panel Board",
  "Switch",
  "Circuit Breaker",
  "Rough-ins",
  "Domelight",
  "Downlight",
  "Others",
] as const;

export const REWIRING_SUB_OPTIONS = [
  "Power Lines",
  "Switch Lines",
  "Power & Switch Lines",
  "Others",
] as const;

export const TROUBLESHOOTING_OPTIONS = [
  { key: "powerSupplyCircuit", label: "Power Supply Circuit", placeholder: "Describe power supply findings, readings, or corrective action…" },
  { key: "lightingCircuit", label: "Lighting Circuit", placeholder: "Describe lighting circuit fault, ballast/driver checks, or fix…" },
  { key: "cctvCat6Cable", label: "CCTV Cat6 Cable", placeholder: "Describe camera line, RJ45/cable continuity, or repair…" },
  { key: "smdLedStrips", label: "SMD LED Strips", placeholder: "Describe LED strip section, power supply, or replacement…" },
  { key: "others", label: "Others", placeholder: "Describe issue diagnosed and corrective action taken…" },
] as const;

export type TroubleshootingKey = (typeof TROUBLESHOOTING_OPTIONS)[number]["key"];

export interface ServiceReportForm {
  reportNumber: string;
  serviceDate: string;
  branchName: string;
  branchCode: string;
  company: string;
  location: string;
  specificServices: SpecificServices;
  generalServices: GeneralServices;
  timeStarted: string;
  timeCompleted: string;
  performedBy: string;
  preparedBy: string;
  approvedByUserId: number | null;
  approvedByName: string;
  approvedSignature: string | null;
  overallRemarks: string;
  // Read-only display metadata carried through for Print preview of saved records
  loggedAt?: string | null;
  loggedByName?: string | null;
}

export const MAX_PM_REFERENCES = 25;

export const emptyPmRefItem = (): PmReferenceItem => ({
  recordId: null,
  refNumber: "",
  label: "",
});

const emptyPmRef = (): PmReference => ({
  enabled: false,
  items: [emptyPmRefItem()],
  recordId: null,
  refNumber: "",
  label: "",
});

/** Sync legacy top-level fields (`recordId`, `refNumber`, `label`) from `items`. */
export function syncPmReference(ref: PmReference): PmReference {
  const items = ref.items.length > 0 ? ref.items : [emptyPmRefItem()];
  const first = items.find((it) => it.recordId !== null || it.refNumber.trim() !== "") ?? items[0];
  return {
    ...ref,
    items,
    recordId: first?.recordId ?? null,
    refNumber: first?.refNumber ?? "",
    label: first?.label ?? "",
  };
}

/** Extract all normalized reference entries for display/printing (ignoring empty placeholder rows). */
export function pmReferenceItems(ref?: Partial<PmReference> | null): PmReferenceItem[] {
  if (!ref?.enabled) return [];
  const rawList = Array.isArray(ref.items) && ref.items.length > 0
    ? ref.items
    : (ref.recordId != null || ref.refNumber || ref.label)
      ? [{ recordId: ref.recordId ?? null, refNumber: str(ref.refNumber), label: str(ref.label) }]
      : [];
  return rawList
    .map((it) => ({
      recordId: it?.recordId ?? null,
      refNumber: str(it?.refNumber).trim(),
      label: str(it?.label).trim(),
    }))
    .filter((it) => it.recordId !== null || it.refNumber !== "" || it.label !== "");
}

export function emptySpecificServices(): SpecificServices {
  return {
    installReplaceRepair: { enabled: false, actions: [], items: [], othersText: "" },
    rewiring: { enabled: false, items: [], othersText: "" },
    others: { enabled: false, text: "" },
  };
}

export function emptyGeneralServices(): GeneralServices {
  return {
    preventiveMaintenance: {
      checklist: emptyPmRef(),
      loadBalancing: emptyPmRef(),
      meggerTest: emptyPmRef(),
    },
    troubleshooting: {
      powerSupplyCircuit: { enabled: false, remarks: "" },
      lightingCircuit: { enabled: false, remarks: "" },
      cctvCat6Cable: { enabled: false, remarks: "" },
      smdLedStrips: { enabled: false, remarks: "" },
      others: { enabled: false, label: "", remarks: "" },
    },
  };
}

export function emptyServiceReportForm(preparedBy = ""): ServiceReportForm {
  return {
    reportNumber: refNumber("SR"),
    serviceDate: todayISO(),
    branchName: "",
    branchCode: "",
    company: "",
    location: "",
    specificServices: emptySpecificServices(),
    generalServices: emptyGeneralServices(),
    timeStarted: "",
    timeCompleted: "",
    performedBy: "",
    preparedBy,
    approvedByUserId: null,
    approvedByName: "",
    approvedSignature: null,
    overallRemarks: "",
    loggedAt: null,
    loggedByName: preparedBy || null,
  };
}

export function normalizeSpecificServices(raw?: Partial<SpecificServices> | null): SpecificServices {
  const base = emptySpecificServices();
  if (!raw) return base;
  return {
    installReplaceRepair: {
      enabled: !!raw.installReplaceRepair?.enabled,
      actions: Array.isArray(raw.installReplaceRepair?.actions) ? raw.installReplaceRepair.actions : [],
      items: Array.isArray(raw.installReplaceRepair?.items) ? raw.installReplaceRepair.items : [],
      othersText: str(raw.installReplaceRepair?.othersText),
    },
    rewiring: {
      enabled: !!raw.rewiring?.enabled,
      items: Array.isArray(raw.rewiring?.items) ? raw.rewiring.items : [],
      othersText: str(raw.rewiring?.othersText),
    },
    others: {
      enabled: !!raw.others?.enabled,
      text: str(raw.others?.text),
    },
  };
}

export function normalizeGeneralServices(raw?: Partial<GeneralServices> | null): GeneralServices {
  const base = emptyGeneralServices();
  if (!raw) return base;
  const pm = raw.preventiveMaintenance;
  const ts = raw.troubleshooting;
  const normRef = (r?: Partial<PmReference> | null): PmReference => {
    const rawItems = Array.isArray(r?.items) && r.items.length > 0
      ? r.items.map((it) => ({
          recordId: it?.recordId ?? null,
          refNumber: str(it?.refNumber),
          label: str(it?.label),
        }))
      : (r?.recordId != null || r?.refNumber || r?.label)
        ? [{ recordId: r.recordId ?? null, refNumber: str(r.refNumber), label: str(r.label) }]
        : [emptyPmRefItem()];
    return syncPmReference({
      enabled: !!r?.enabled,
      items: rawItems,
      recordId: r?.recordId ?? null,
      refNumber: str(r?.refNumber),
      label: str(r?.label),
    });
  };
  return {
    preventiveMaintenance: {
      checklist: normRef(pm?.checklist),
      loadBalancing: normRef(pm?.loadBalancing),
      meggerTest: normRef(pm?.meggerTest),
    },
    troubleshooting: {
      powerSupplyCircuit: { enabled: !!ts?.powerSupplyCircuit?.enabled, remarks: str(ts?.powerSupplyCircuit?.remarks) },
      lightingCircuit: { enabled: !!ts?.lightingCircuit?.enabled, remarks: str(ts?.lightingCircuit?.remarks) },
      cctvCat6Cable: { enabled: !!ts?.cctvCat6Cable?.enabled, remarks: str(ts?.cctvCat6Cable?.remarks) },
      smdLedStrips: { enabled: !!ts?.smdLedStrips?.enabled, remarks: str(ts?.smdLedStrips?.remarks) },
      others: { enabled: !!ts?.others?.enabled, label: str(ts?.others?.label), remarks: str(ts?.others?.remarks) },
    },
  };
}

export function fromServiceReportRecord(r: ServiceReportRecord): ServiceReportForm {
  return {
    reportNumber: str(r.reportNumber),
    serviceDate: str(r.serviceDate),
    branchName: str(r.branchName),
    branchCode: str(r.branchCode),
    company: str(r.company),
    location: str(r.location),
    specificServices: normalizeSpecificServices(r.specificServices),
    generalServices: normalizeGeneralServices(r.generalServices),
    timeStarted: str(r.timeStarted),
    timeCompleted: str(r.timeCompleted),
    performedBy: str(r.performedBy),
    preparedBy: str(r.preparedBy),
    approvedByUserId: r.approvedByUserId ?? null,
    approvedByName: str(r.approvedByName),
    approvedSignature: r.approvedSignature ?? null,
    overallRemarks: str(r.overallRemarks),
    loggedAt: r.loggedAt,
    loggedByName: r.loggedByName,
  };
}

export function formatCurrentTime12h(d = new Date()): string {
  const h24 = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const meridiem = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${m} ${meridiem}`;
}

export function parseTime12hMinutes(v?: string | null): number | null {
  if (!v) return null;
  const m = v.trim().toUpperCase().match(/^(0?[1-9]|1[0-2]):([0-5]\d)\s?(AM|PM)$/);
  if (!m) return null;
  let hour = parseInt(m[1], 10) % 12;
  const min = parseInt(m[2], 10);
  if (m[3] === "PM") hour += 12;
  return hour * 60 + min;
}

export function computeDuration(start?: string | null, end?: string | null): { label: string; overnight: boolean; minutes: number } | null {
  const s = parseTime12hMinutes(start);
  const e = parseTime12hMinutes(end);
  if (s === null || e === null) return null;
  let diff = e - s;
  let overnight = false;
  if (diff < 0) {
    diff += 24 * 60;
    overnight = true;
  }
  if (diff === 0) return { label: "0 mins", overnight: false, minutes: 0 };
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  const parts: string[] = [];
  if (hrs > 0) parts.push(`${hrs} hr${hrs === 1 ? "" : "s"}`);
  if (mins > 0) parts.push(`${mins} min${mins === 1 ? "" : "s"}`);
  return { label: parts.join(" "), overnight, minutes: diff };
}

export function serviceReportCounts(form: ServiceReportForm) {
  const s = form.specificServices;
  const g = form.generalServices;
  const specificCount =
    (s.installReplaceRepair.enabled ? 1 : 0) +
    (s.rewiring.enabled ? 1 : 0) +
    (s.others.enabled ? 1 : 0);
  const pm = g.preventiveMaintenance;
  const pmCount =
    (pm.checklist.enabled ? 1 : 0) +
    (pm.loadBalancing.enabled ? 1 : 0) +
    (pm.meggerTest.enabled ? 1 : 0);
  const pmRefCount =
    pmReferenceItems(pm.checklist).length +
    pmReferenceItems(pm.loadBalancing).length +
    pmReferenceItems(pm.meggerTest).length;
  const tsCount = TROUBLESHOOTING_OPTIONS.filter((o) => g.troubleshooting[o.key].enabled).length;
  return {
    specificCount,
    pmCount,
    pmRefCount,
    tsCount,
    totalServices: specificCount + pmCount + tsCount,
  };
}
