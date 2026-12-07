import { describe, expect, it } from "vitest";
import {
  computeDuration,
  emptyServiceReportForm,
  parseTime12hMinutes,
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
    form.generalServices.troubleshooting.cctvCat6Cable.enabled = true;
    form.generalServices.troubleshooting.smdLedStrips.enabled = true;

    expect(serviceReportCounts(form)).toEqual({
      specificCount: 1,
      pmCount: 1,
      tsCount: 2,
      totalServices: 4,
    });
  });
});
