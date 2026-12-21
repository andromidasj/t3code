import { describe, expect, it } from "vite-plus/test";

import { inboxZeroVariant, seededDots, sunTimes } from "./inboxZero.logic";

/** Minutes past midnight on a clock in `zone`. */
const clockMinutes = (at: number, zone: string) => {
  const [hour, minute] = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  })
    .format(at)
    .split(":")
    .map(Number);
  return hour! * 60 + minute!;
};

const at = (hour: number, minute: number) => hour * 60 + minute;

describe("sunTimes", () => {
  it.each([
    // Published sunrise and sunset for each city, local time.
    {
      zone: "America/Chicago",
      point: [41.88, -87.63],
      day: "2026-12-21",
      rise: at(7, 15),
      set: at(16, 23),
    },
    {
      zone: "America/Chicago",
      point: [41.88, -87.63],
      day: "2026-06-21",
      rise: at(5, 16),
      set: at(20, 29),
    },
    {
      zone: "Europe/London",
      point: [51.51, -0.13],
      day: "2026-06-21",
      rise: at(4, 43),
      set: at(21, 21),
    },
    {
      zone: "Asia/Tokyo",
      point: [35.68, 139.69],
      day: "2026-12-21",
      rise: at(6, 47),
      set: at(16, 32),
    },
    {
      zone: "Australia/Sydney",
      point: [-33.87, 151.21],
      day: "2026-12-21",
      rise: at(5, 42),
      set: at(20, 6),
    },
  ] as const)("finds $zone's sunrise and sunset on $day within a few minutes", (row) => {
    const times = sunTimes(Date.parse(`${row.day}T00:00:00Z`), row.point[0], row.point[1])!;
    expect(Math.abs(clockMinutes(times.sunrise, row.zone) - row.rise)).toBeLessThanOrEqual(4);
    expect(Math.abs(clockMinutes(times.sunset, row.zone) - row.set)).toBeLessThanOrEqual(4);
  });

  it("has neither in polar day or polar night", () => {
    expect(sunTimes(Date.parse("2026-06-21T00:00:00Z"), 78.22, 15.65)).toBeNull();
    expect(sunTimes(Date.parse("2026-12-21T00:00:00Z"), 78.22, 15.65)).toBeNull();
  });
});

describe("inboxZeroVariant", () => {
  // Chicago on Dec 21, 2026 (CST, UTC-6): sunrise 7:15 AM, sunset 4:23 PM.
  const chicago = (time: string) =>
    inboxZeroVariant(Date.parse(`2026-12-21T${time}:00-06:00`), "America/Chicago");

  it("follows the sun where the Mac's clock is set", () => {
    expect(chicago("06:10")).toBe("blue");
    expect(chicago("06:20")).toBe("dawn");
    expect(chicago("11:59")).toBe("dawn");
    expect(chicago("12:00")).toBe("ember");
    expect(chicago("16:50")).toBe("ember");
    expect(chicago("16:56")).toBe("blue");
    expect(chicago("23:30")).toBe("blue");
  });

  it("falls back to 5 AM, noon and 6 PM for a zone it has no point for, and in polar day", () => {
    const pitcairn = (time: string) =>
      inboxZeroVariant(Date.parse(`2026-12-21T${time}:00-08:00`), "Pacific/Pitcairn");
    expect(pitcairn("04:59")).toBe("blue");
    expect(pitcairn("05:00")).toBe("dawn");
    expect(pitcairn("11:59")).toBe("dawn");
    expect(pitcairn("12:00")).toBe("ember");
    expect(pitcairn("17:59")).toBe("ember");
    expect(pitcairn("18:00")).toBe("blue");
    // Svalbard in June (CEST, UTC+2): the sun never sets.
    const svalbard = (time: string) =>
      inboxZeroVariant(Date.parse(`2026-06-21T${time}:00+02:00`), "Arctic/Longyearbyen");
    expect(svalbard("04:30")).toBe("blue");
    expect(svalbard("05:30")).toBe("dawn");
    expect(svalbard("17:30")).toBe("ember");
    expect(svalbard("18:30")).toBe("blue");
  });
});

describe("seededDots", () => {
  it("draws the same dots inside their bounds every time", () => {
    const bounds = { x: [0, 1000], y: [5, 251], r: [0.7, 1.8] } as const;
    const dots = seededDots(7, 37, bounds);
    expect(seededDots(7, 37, bounds)).toEqual(dots);
    expect(dots).toHaveLength(37);
    for (const dot of dots) {
      expect(dot.x).toBeGreaterThanOrEqual(0);
      expect(dot.x).toBeLessThanOrEqual(1000);
      expect(dot.y).toBeGreaterThanOrEqual(5);
      expect(dot.y).toBeLessThanOrEqual(251);
      expect(dot.o).toBeGreaterThanOrEqual(0.3);
      expect(dot.o).toBeLessThanOrEqual(1);
    }
  });
});
