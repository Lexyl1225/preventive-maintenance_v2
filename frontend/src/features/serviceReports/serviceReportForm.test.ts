import { describe, expect, it } from "vitest";
import {
  computeDuration,
  emptyServiceReportForm,
  formatIrrEntries,
  matchingBuiltInIrrOption,
  normalizeGeneralServices,
  normalizeSpecificServices,
  parseTime12hMinutes,
  pmReferenceItems,
  serviceReportCounts,
} from "./serviceReportForm";

describe("serviceReportForm helpers", () => {
  it("parses 12-hour AM/PM times accurately", () => {
    expect(parseTime12hMinutes("12:00 AM")).toBe(0);
    expect(parseTime12hMinutes("08:30 AM")).toBe(8 * 60 + 30);
    expect(parseTime12hMinutes("12:00 PM")).toBe(12 * 60);
    expect(parseTime12hMinutes("04:45 PM")).toBe(16 * 60 + 45);
    expect(parseTime12hMinutes("invalid")).toBeNull();
  });

  it("computes duration including overnight shifts", () => {
    expect(computeDuration("08:30 AM", "11:45 AM")).toEqual({
      label: "3 hrs 15 mins",
      overnight: false,
      minutes: 195,
    });
    expect(computeDuration("10:00 PM", "01:30 AM")).toEqual({
      label: "3 hrs 30 mins",
      overnight: true,
      minutes: 210,
    });
    expect(computeDuration("09:00 AM", "")).toBeNull();
  });

  it("counts selected services across specific, PM, and troubleshooting", () => {
    const form = emptyServiceReportForm("Alex");
    expect(serviceReportCounts(form).totalServices).toBe(0);

    form.specificServices.installReplaceRepair.enabled = true;
    form.generalServices.preventiveMaintenance.checklist.enabled = true;
    form.generalServices.preventiveMaintenance.checklist.items = [
      { recordId: 1, refNumber: "PM-1", label: "Branch 1" },
      { recordId: 2, refNumber: "PM-2", label: "Branch 2" },
    ];
    form.generalServices.troubleshooting.cctvCat6Cable.enabled = true;
    form.generalServices.troubleshooting.smdLedStrips.enabled = true;

    expect(serviceReportCounts(form)).toEqual({
      specificCount: 1,
      pmCount: 1,
      pmRefCount: 2,
      tsCount: 2,
      totalServices: 4,
    });
  });

  it("normalizes both legacy single-reference and multi-reference PM entries", () => {
    const normalized = normalizeGeneralServices({
      preventiveMaintenance: {
        checklist: { enabled: true, recordId: 5, refNumber: "PM-OLD", label: "Old Branch", items: [] },
        loadBalancing: {
          enabled: true,
          recordId: null,
          refNumber: "",
          label: "",
          items: [
            { recordId: 10, refNumber: "LB-1", label: "LP-1" },
            { recordId: 11, refNumber: "LB-2", label: "PP-1" },
          ],
        },
        meggerTest: { enabled: false, recordId: null, refNumber: "", label: "", items: [] },
      },
    });
    expect(pmReferenceItems(normalized.preventiveMaintenance.checklist)).toEqual([
      { recordId: 5, refNumber: "PM-OLD", label: "Old Branch" },
    ]);
    expect(pmReferenceItems(normalized.preventiveMaintenance.loadBalancing)).toEqual([
      { recordId: 10, refNumber: "LB-1", label: "LP-1" },
      { recordId: 11, refNumber: "LB-2", label: "PP-1" },
    ]);
    expect(normalized.preventiveMaintenance.loadBalancing.refNumber).toBe("LB-1");
  });

  it("formats per-item IRR types and multiple custom Others items", () => {
    const spec = normalizeSpecificServices({
      installReplaceRepair: {
        enabled: true,
        actions: [],
        items: ["Panel Board", "Domelight", "Others"],
        itemTypes: {
          "Panel Board": "Installation",
          Domelight: "Repair",
        },
        otherItems: [
          { name: "Magnetic contactor", action: "Replacement" },
          { name: "Wall outlet", action: "Installation" },
        ],
        othersText: "",
      },
    });
    expect(formatIrrEntries(spec.installReplaceRepair)).toEqual([
      "[Installation] Panel Board",
      "[Repair] Domelight",
      "[Replacement] Magnetic contactor",
      "[Installation] Wall outlet",
    ]);
    expect(spec.installReplaceRepair.actions).toEqual(["Installation", "Replacement", "Repair"]);
    expect(spec.installReplaceRepair.othersText).toBe("Magnetic contactor, Wall outlet");
  });

  it("lifts legacy single-action IRR records and detects duplicate built-in names", () => {
    const legacy = normalizeSpecificServices({
      installReplaceRepair: {
        enabled: true,
        actions: ["Replacement"],
        items: ["Panel Board", "Others"],
        itemTypes: {},
        otherItems: [],
        othersText: "Main breaker busbar lug",
      },
    });
    expect(formatIrrEntries(legacy.installReplaceRepair)).toEqual([
      "[Replacement] Panel Board",
      "[Replacement] Main breaker busbar lug",
    ]);
    expect(matchingBuiltInIrrOption("panel board")).toBe("Panel Board");
    expect(matchingBuiltInIrrOption("Rough ins")).toBe("Rough-ins");
    expect(matchingBuiltInIrrOption("Magnetic contactor")).toBeNull();
  });
});
