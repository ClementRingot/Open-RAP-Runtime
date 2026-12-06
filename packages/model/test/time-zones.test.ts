import { describe, expect, it } from "vitest";
import { ianaTimeZone, sapTimeZone, TIME_ZONES, timeZoneById } from "../src/index.js";

describe("time zones (D131)", () => {
  it("gives the SAP key of a SAP key or of an IANA time zone", () => {
    expect(sapTimeZone("CET")).toBe("CET");
    expect(sapTimeZone(" est ")).toBe("EST");
    expect(sapTimeZone("Europe/Paris")).toBe("CET");
    expect(sapTimeZone("asia/tokyo")).toBe("JAPAN");
    expect(sapTimeZone("Etc/UTC")).toBe("UTC");
    expect(sapTimeZone("GMT")).toBe("UTC");
  });

  it("gives the SAP time zone with the same rules for another IANA time zone", () => {
    expect(sapTimeZone("Europe/Berlin")).toBe("CET");
    expect(sapTimeZone("America/Toronto")).toBe("EST");
    expect(sapTimeZone("America/Phoenix")).toBeUndefined(); // UTC-7 without daylight saving time
    expect(sapTimeZone("Asia/Kathmandu")).toBeUndefined();
    expect(sapTimeZone("Mars/Olympus")).toBeUndefined();
    expect(sapTimeZone("")).toBeUndefined();
  });

  it("gives the IANA time zone of a SAP key", () => {
    expect(ianaTimeZone("EST")).toBe("America/New_York");
    expect(ianaTimeZone("india")).toBe("Asia/Kolkata");
    expect(ianaTimeZone("XYZ")).toBeUndefined();
    expect(timeZoneById("cet")?.name).toBe("Central Europe");
    // keys of sy-zonlo: 6 characters at most, valid IANA time zones
    for (const zone of TIME_ZONES) {
      expect(zone.id.length).toBeLessThanOrEqual(6);
      expect(() => new Intl.DateTimeFormat("en", { timeZone: zone.iana })).not.toThrow();
    }
  });
});
