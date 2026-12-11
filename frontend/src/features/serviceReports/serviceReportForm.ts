import { refNumber, str, todayISO } from "@/lib/utils";
import type {
  GeneralServices,
  IrrAction,
  IrrOtherItem,
  PmReference,
  PmReferenceItem,
  ServiceReportRecord,
  SpecificServices,
} from "@/types";

export const IRR_ACTIONS: readonly IrrAction[] = ["Installation", "Replacement", "Repair"];

export const IRR_BUILT_IN_OPTIONS = [
  "Panel Board",
  "Switch",
  "Circuit Breaker",
  "Rough-ins",
  "Domelight",
  "Downlight",
] as const;

export const IRR_SUB_OPTIONS = [
  ...IRR_BUILT_IN_OPTIONS,
  "Others",
] as const;

export const MAX_IRR_OTHER_ITEMS = 25;

export const emptyIrrOtherItem = (): IrrOtherItem => ({
  name: "",
  action: "",
});

const isIrrAction = (v: unknown): v is IrrAction =>
  v === "Installation" || v === "Replacement" || v === "Repair";

/** Returns the matching built-in equipment name if `name` duplicates an existing option (case-insensitive). */
export function matchingBuiltInIrrOption(name: string): string | null {
  const norm = name.trim().toLowerCase().replace(/[\s-]+/g, " ");
  if (!norm) return null;
  for (const opt of IRR_BUILT_IN_OPTIONS) {
    if (opt.toLowerCase().replace(/[\s-]+/g, " ") === norm) return opt;
  }
  return null;
}

export function formatIrrItem(name: string, action?: IrrAction | "" | null): string {
  const cleanName = name.trim();
  if (!cleanName) return "";
  return action ? `[${action}] ${cleanName}` : cleanName;
}

/** Sync legacy `actions` and `othersText` fields from per-item types and custom `otherItems`. */
export function syncInstallReplaceRepair(
  irr: SpecificServices["installReplaceRepair"],
): SpecificServices["installReplaceRepair"] {
  const builtInSelected = new Set(irr.items.filter((x) => x !== "Others"));
  const itemTypes: Record<string, IrrAction | ""> = {};
  for (const [k, v] of Object.entries(irr.itemTypes ?? {})) {
    if (builtInSelected.has(k) && isIrrAction(v)) {
      itemTypes[k] = v;
    }
  }
  const hasOthers = irr.items.includes("Others");
  const otherItems = hasOthers
    ? (irr.otherItems.length > 0 ? irr.otherItems : [emptyIrrOtherItem()])
    : [];
  const populatedOtherNames = otherItems.map((it) => it.name.trim()).filter(Boolean);
  const used = new Set<IrrAction>();
  Object.values(itemTypes).forEach((a) => { if (isIrrAction(a)) used.add(a); });
  otherItems.forEach((it) => { if (it.name.trim() && isIrrAction(it.action)) used.add(it.action); });
  return {
    ...irr,
    itemTypes,
    otherItems,
    othersText: populatedOtherNames.join(", "),
    actions: IRR_ACTIONS.filter((a) => used.has(a)),
  };
}

/** Format all selected Installation / Replacement / Repair entries with their type prefix for Print / PDF / display. */
export function formatIrrEntries(irr: SpecificServices["installReplaceRepair"]): string[] {
  const builtIn = irr.items.filter((it) => it !== "Others");
  const custom = irr.items.includes("Others")
    ? irr.otherItems.map((it) => ({ name: it.name.trim(), action: it.action })).filter((it) => it.name !== "")
    : [];

  const hasPerItemAction =
    builtIn.some((it) => isIrrAction(irr.itemTypes?.[it])) ||
    custom.some((it) => isIrrAction(it.action));

  const legacyPrefix = !hasPerItemAction && irr.actions.length > 0
    ? `[${irr.actions.join(" / ")}] `
    : "";

  const entries: string[] = [];
  for (const it of builtIn) {
    const action = irr.itemTypes?.[it];
    entries.push(isIrrAction(action) ? formatIrrItem(it, action) : `${legacyPrefix}${it}`);
  }
  if (irr.items.includes("Others")) {
    if (custom.length > 0) {
      for (const c of custom) {
        entries.push(isIrrAction(c.action) ? formatIrrItem(c.name, c.action) : `${legacyPrefix}${c.name}`);
      }
    } else if (irr.othersText.trim()) {
      entries.push(`${legacyPrefix}${irr.othersText.trim()}`);
    } else {
      entries.push(`${legacyPrefix}Others`);
    }
  }
  return entries;
}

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
  preparedSignature: string | null;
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
    installReplaceRepair: { enabled: false, actions: [], items: [], itemTypes: {}, otherItems: [], othersText: "" },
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
    preparedSignature: null,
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
  const irr = raw.installReplaceRepair;
  const legacyActions = Array.isArray(irr?.actions) ? irr.actions.filter(isIrrAction) : [];
  const items = Array.isArray(irr?.items) ? irr.items : [];
  const builtInSelected = items.filter((x) => x !== "Others");
  const hasOthers = items.includes("Others");
  const othersText = str(irr?.othersText);

  const rawItemTypes: Record<string, IrrAction | ""> = {};
  if (irr?.itemTypes && typeof irr.itemTypes === "object") {
    for (const [k, v] of Object.entries(irr.itemTypes)) {
      if (builtInSelected.includes(k) && isIrrAction(v)) {
        rawItemTypes[k] = v;
      }
    }
  }

  const explicitOtherItems: IrrOtherItem[] = Array.isArray(irr?.otherItems) && irr.otherItems.length > 0
    ? irr.otherItems.map((it) => ({
        name: str(it?.name),
        action: isIrrAction(it?.action) ? it.action : "",
      }))
    : [];

  const hasExplicitPerItemType =
    Object.keys(rawItemTypes).length > 0 || explicitOtherItems.some((it) => isIrrAction(it.action));

  let otherItems: IrrOtherItem[] = explicitOtherItems;
  if (otherItems.length === 0 && hasOthers && othersText.trim()) {
    otherItems = [{ name: othersText.trim(), action: !hasExplicitPerItemType && legacyActions.length === 1 ? legacyActions[0] : "" }];
  } else if (otherItems.length === 0 && hasOthers) {
    otherItems = [emptyIrrOtherItem()];
  }

  if (!hasExplicitPerItemType && legacyActions.length === 1) {
    for (const it of builtInSelected) {
      rawItemTypes[it] = legacyActions[0];
    }
  }

  const used = new Set<IrrAction>();
  Object.values(rawItemTypes).forEach((a) => { if (isIrrAction(a)) used.add(a); });
  otherItems.forEach((it) => { if (it.name.trim() && isIrrAction(it.action)) used.add(it.action); });
  const actions = used.size > 0 ? IRR_ACTIONS.filter((a) => used.has(a)) : legacyActions;

  return {
    installReplaceRepair: {
      enabled: !!irr?.enabled,
      actions,
      items,
      itemTypes: rawItemTypes,
      otherItems,
      othersText: otherItems.map((it) => it.name.trim()).filter(Boolean).join(", ") || othersText,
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
    preparedSignature: r.preparedSignature ?? null,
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
