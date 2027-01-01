/** Inbox zero's scene: first light, alpenglow or blue hour. */
export type InboxZeroVariant = "dawn" | "ember" | "blue";

/**
 * A representative point (latitude, longitude east) for common IANA zones, so the scene follows
 * the sun where the Mac's clock is set without asking for its location.
 */
const ZONE_POINTS: Readonly<Record<string, readonly [number, number]>> = {
  "America/Chicago": [41.88, -87.63],
  "America/New_York": [40.71, -74.01],
  "America/Detroit": [42.33, -83.05],
  "America/Toronto": [43.65, -79.38],
  "America/Denver": [39.74, -104.99],
  "America/Phoenix": [33.45, -112.07],
  "America/Los_Angeles": [34.05, -118.24],
  "America/Vancouver": [49.28, -123.12],
  "America/Anchorage": [61.22, -149.9],
  "Pacific/Honolulu": [21.31, -157.86],
  "America/Halifax": [44.65, -63.57],
  "America/Mexico_City": [19.43, -99.13],
  "America/Bogota": [4.71, -74.07],
  "America/Lima": [-12.05, -77.04],
  "America/Santiago": [-33.45, -70.67],
  "America/Sao_Paulo": [-23.55, -46.63],
  "America/Argentina/Buenos_Aires": [-34.6, -58.38],
  "Europe/London": [51.51, -0.13],
  "Europe/Dublin": [53.35, -6.26],
  "Europe/Lisbon": [38.72, -9.14],
  "Europe/Madrid": [40.42, -3.7],
  "Europe/Paris": [48.86, 2.35],
  "Europe/Amsterdam": [52.37, 4.9],
  "Europe/Brussels": [50.85, 4.35],
  "Europe/Berlin": [52.52, 13.4],
  "Europe/Zurich": [47.38, 8.54],
  "Europe/Rome": [41.9, 12.5],
  "Europe/Stockholm": [59.33, 18.07],
  "Europe/Oslo": [59.91, 10.75],
  "Europe/Helsinki": [60.17, 24.94],
  "Europe/Warsaw": [52.23, 21.01],
  "Europe/Athens": [37.98, 23.73],
  "Europe/Istanbul": [41.01, 28.98],
  "Europe/Kyiv": [50.45, 30.52],
  "Europe/Moscow": [55.76, 37.62],
  "Arctic/Longyearbyen": [78.22, 15.65],
  "Africa/Cairo": [30.04, 31.24],
  "Africa/Lagos": [6.52, 3.38],
  "Africa/Nairobi": [-1.29, 36.82],
  "Africa/Johannesburg": [-26.2, 28.05],
  "Asia/Dubai": [25.2, 55.27],
  "Asia/Karachi": [24.86, 67.0],
  "Asia/Kolkata": [28.61, 77.21],
  "Asia/Dhaka": [23.81, 90.41],
  "Asia/Bangkok": [13.76, 100.5],
  "Asia/Jakarta": [-6.21, 106.85],
  "Asia/Singapore": [1.35, 103.82],
  "Asia/Shanghai": [31.23, 121.47],
  "Asia/Hong_Kong": [22.32, 114.17],
  "Asia/Taipei": [25.03, 121.57],
  "Asia/Manila": [14.6, 120.98],
  "Asia/Seoul": [37.57, 126.98],
  "Asia/Tokyo": [35.68, 139.69],
  "Australia/Perth": [-31.95, 115.86],
  "Australia/Adelaide": [-34.93, 138.6],
  "Australia/Brisbane": [-27.47, 153.03],
  "Australia/Sydney": [-33.87, 151.21],
  "Australia/Melbourne": [-37.81, 144.96],
  "Pacific/Auckland": [-36.85, 174.76],
};

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;

/**
 * Sunrise and sunset on a calendar day (UTC midnight `dayStart`) at a point, by NOAA's solar
 * calculator equations; null when the sun stays up or down all day there.
 */
export function sunTimes(
  dayStart: number,
  latitude: number,
  longitude: number,
): { readonly sunrise: number; readonly sunset: number } | null {
  // Centuries since J2000, at local noon of the day.
  const century = (dayStart / DAY_MS + 2440587.5 + 0.5 - longitude / 360 - 2451545) / 36525;
  const meanLongitude = (280.46646 + century * (36000.76983 + century * 0.0003032)) % 360;
  const meanAnomaly = 357.52911 + century * (35999.05029 - 0.0001537 * century);
  const eccentricity = 0.016708634 - century * (0.000042037 + 0.0000001267 * century);
  const center =
    Math.sin(meanAnomaly * RAD) * (1.914602 - century * (0.004817 + 0.000014 * century)) +
    Math.sin(2 * meanAnomaly * RAD) * (0.019993 - 0.000101 * century) +
    Math.sin(3 * meanAnomaly * RAD) * 0.000289;
  const apparentLongitude =
    meanLongitude + center - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * century) * RAD);
  const meanObliquity =
    23 + (26 + (21.448 - century * (46.815 + century * (0.00059 - century * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos((125.04 - 1934.136 * century) * RAD);
  const declination = Math.asin(Math.sin(obliquity * RAD) * Math.sin(apparentLongitude * RAD));
  const y = Math.tan((obliquity / 2) * RAD) ** 2;
  // Minutes the sundial runs ahead of the clock.
  const equationOfTime =
    (4 / RAD) *
    (y * Math.sin(2 * meanLongitude * RAD) -
      2 * eccentricity * Math.sin(meanAnomaly * RAD) +
      4 * eccentricity * y * Math.sin(meanAnomaly * RAD) * Math.cos(2 * meanLongitude * RAD) -
      0.5 * y * y * Math.sin(4 * meanLongitude * RAD) -
      1.25 * eccentricity * eccentricity * Math.sin(2 * meanAnomaly * RAD));
  // The sun's center 0.833° below the horizon: refraction and its radius.
  const cosHourAngle =
    Math.cos(90.833 * RAD) / (Math.cos(latitude * RAD) * Math.cos(declination)) -
    Math.tan(latitude * RAD) * Math.tan(declination);
  if (cosHourAngle < -1 || cosHourAngle > 1) return null;
  const hourAngle = Math.acos(cosHourAngle) / RAD;
  const noon = 720 - 4 * longitude - equationOfTime;
  return {
    sunrise: dayStart + (noon - 4 * hourAngle) * 60_000,
    sunset: dayStart + (noon + 4 * hourAngle) * 60_000,
  };
}

/** The calendar day and minute of the day `at` reads on a clock in `zone`. */
function zoneClock(at: number, zone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    dayStart: Date.UTC(parts.year!, parts.month! - 1, parts.day!),
    minute: parts.hour! * 60 + parts.minute!,
  };
}

const NOON = 12 * 60;

/**
 * The scene for `now` on a clock in `zone`: First light from an hour before sunrise until noon,
 * Alpenglow from noon until half an hour after sunset, Blue hour otherwise. A zone with no point
 * here, or a day the sun never rises or sets, falls back to 5 AM, noon and 6 PM.
 */
export function inboxZeroVariant(now: number, zone: string): InboxZeroVariant {
  const point = ZONE_POINTS[zone];
  const clock = zoneClock(now, zone);
  const sun = point === undefined ? null : sunTimes(clock.dayStart, point[0], point[1]);
  const firstLight = sun === null ? 5 * 60 : zoneClock(sun.sunrise - 3_600_000, zone).minute;
  const dusk = sun === null ? 18 * 60 : zoneClock(sun.sunset + 1_800_000, zone).minute;
  // A clock day where the times don't fall either side of noon has no usual dawn or dusk.
  const [start, end] = firstLight < NOON && dusk > NOON ? [firstLight, dusk] : [5 * 60, 18 * 60];
  if (clock.minute >= start && clock.minute < NOON) return "dawn";
  if (clock.minute >= NOON && clock.minute < end) return "ember";
  return "blue";
}

/** The Mac's own time zone. */
export const systemTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Seeded dots, the same on every render: stars over Blue hour, lights in the valley. */
export function seededDots(
  seed: number,
  count: number,
  bounds: {
    readonly x: readonly [number, number];
    readonly y: readonly [number, number];
    readonly r: readonly [number, number];
  },
): ReadonlyArray<{
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly o: number;
}> {
  let state = seed >>> 0;
  // mulberry32
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const span = (range: readonly [number, number]) => range[0] + next() * (range[1] - range[0]);
  const round = (value: number) => Math.round(value * 10) / 10;
  return Array.from({ length: count }, () => ({
    x: round(span(bounds.x)),
    y: round(span(bounds.y)),
    r: round(span(bounds.r)),
    o: round(0.3 + next() * 0.7),
  }));
}
