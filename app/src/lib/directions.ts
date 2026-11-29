import { CAMPUS, contains, PLACES, type Coordinate, type Place } from "@/data/campus";
import { bearingDegrees, distanceMeters, formatDuration, formatSeconds, turnAngle, WALK_SPEED_MPS } from "@/lib/geo";
import {
  findRoute,
  joinRoutes,
  matchWalkway,
  pointAtDistance,
  type Route,
  type RouteStep,
  type StreetManeuver,
  type TravelMode,
  type TurnDirection,
  type WalkGraph,
} from "@/lib/routing";

// Street directions from OpenStreetMap's public Valhalla server: free under fair use, apps name themselves.
export const STREET_ROUTING_ORIGIN = "https://valhalla1.openstreetmap.de";
const CLIENT_ID = "csimap";
const TIMEOUT_MS = 12_000;
const MAX_SHAPE_CHARS = 400_000;
const MAX_MANEUVERS = 1_000;
const MAX_TEXT = 200;
// Valhalla will happily snap a point to a road 14 km away.
const MAX_SNAP_METERS = 1_000;
// With a known direction of travel, the start is matched to a road running that way.
const HEADING_TOLERANCE_DEGREES = 45;
const HEADING_SEARCH_METERS: Record<TravelMode, number> = { walk: 15, bike: 25, drive: 35 };
// A heading makes Valhalla pass over nearby roads running another way and keep looking up to MAX_SNAP_METERS out, so a
// phone held sideways once started a walk two blocks away. A start further off than this is asked again without one.
const HEADING_START_METERS: Record<TravelMode, number> = { walk: 40, bike: 60, drive: 80 };
// At this speed a car is on a fast road, so drifting GPS must not start the route on the side street next to the highway.
const FAST_ROAD_MPS = 22;
const FAST_ROAD_SNAP_METERS = 60;
const FAST_ROAD_FILTER = { min_road_class: "primary" };

const COSTING: Record<TravelMode, string> = { walk: "pedestrian", drive: "auto", bike: "bicycle" };
// Valhalla counts every gate as five minutes, which sent drivers round Loop Road to skip the lift gates by the lots.
const GATE_PENALTY_SECONDS = 30;

function costingOptions(travel: TravelMode, avoidStairs: boolean) {
  // Wheelchair walking keeps to curb cuts and ramps, which is what avoiding stairs means off campus.
  if (travel === "walk") return avoidStairs ? { costing_options: { pedestrian: { type: "wheelchair" } } } : {};
  if (travel === "drive") return { costing_options: { auto: { gate_penalty: GATE_PENALTY_SECONDS } } };
  return {};
}

// Valhalla maneuver types that bend left or right. Everything else reads as going straight on.
const TURNS: Record<number, TurnDirection> = {
  9: "slight-right",
  10: "right",
  11: "sharp-right",
  12: "sharp-right",
  13: "sharp-left",
  14: "sharp-left",
  15: "left",
  16: "slight-left",
  18: "slight-right",
  19: "slight-left",
  20: "slight-right",
  21: "slight-left",
  23: "slight-right",
  24: "slight-left",
  37: "slight-right",
  38: "slight-left",
};
// The router can call a gentle fork a turn, so hard turns are checked against the road itself.
const HARD_TURNS: Record<number, "left" | "right"> = { 10: "right", 11: "right", 14: "left", 15: "left" };
const BEND_LOOKS_METERS = [40, 150];
const GENTLE_BEND_DEGREES = 32;
const DEPART = new Set([1, 2, 3]);
const ARRIVE = new Set([4, 5, 6]);
const STAIRS = 40;

// What each Valhalla maneuver type means for spoken directions, and which side it is on.
const MANEUVERS: Record<number, Pick<StreetManeuver, "type" | "side">> = {
  1: { type: "depart" },
  2: { type: "depart" },
  3: { type: "depart" },
  4: { type: "arrive" },
  5: { type: "arrive", side: "right" },
  6: { type: "arrive", side: "left" },
  7: { type: "becomes" },
  8: { type: "continue" },
  9: { type: "turn" },
  10: { type: "turn" },
  11: { type: "turn" },
  12: { type: "uturn" },
  13: { type: "uturn" },
  14: { type: "turn" },
  15: { type: "turn" },
  16: { type: "turn" },
  17: { type: "ramp" },
  18: { type: "ramp", side: "right" },
  19: { type: "ramp", side: "left" },
  20: { type: "exit", side: "right" },
  21: { type: "exit", side: "left" },
  22: { type: "keep" },
  23: { type: "keep", side: "right" },
  24: { type: "keep", side: "left" },
  25: { type: "merge" },
  26: { type: "roundabout" },
  27: { type: "leaveRoundabout" },
  37: { type: "merge", side: "right" },
  38: { type: "merge", side: "left" },
};
const MAX_TOWARD = 2;
const MAX_ROUNDABOUT_EXIT = 20;

export class StreetRoutingError extends Error {}

/** A street route from `from` to `to`. */
export async function fetchStreetRoute(
  from: Coordinate,
  to: Coordinate,
  travel: TravelMode,
  {
    avoidStairs = false,
    heading,
    speed = 0,
    signal,
  }: { avoidStairs?: boolean; heading?: number; speed?: number; signal?: AbortSignal } = {},
): Promise<Route | null> {
  const onFastRoad = travel === "drive" && speed >= FAST_ROAD_MPS;
  const facing =
    heading !== undefined && Number.isFinite(heading)
      ? { heading: ((heading % 360) + 360) % 360, heading_tolerance: HEADING_TOLERANCE_DEGREES, radius: HEADING_SEARCH_METERS[travel] }
      : {};
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, TIMEOUT_MS);

  try {
    const response = await fetch(`${STREET_ROUTING_ORIGIN}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Client-Id": CLIENT_ID },
      body: JSON.stringify({
        locations: [
          {
            lat: from.latitude,
            lon: from.longitude,
            search_cutoff: onFastRoad ? FAST_ROAD_SNAP_METERS : MAX_SNAP_METERS,
            ...(onFastRoad ? { search_filter: FAST_ROAD_FILTER } : {}),
            ...facing,
          },
          { lat: to.latitude, lon: to.longitude, search_cutoff: MAX_SNAP_METERS },
        ],
        costing: COSTING[travel],
        ...costingOptions(travel, avoidStairs),
        directions_options: { units: "miles", language: "en-US" },
      }),
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    // Valhalla answers 400 when the places cannot be joined, such as no road near one end; a fast local road ends up here too.
    if (response.status === 400) return onFastRoad ? fetchStreetRoute(from, to, travel, { avoidStairs, heading, signal }) : null;
    if (!response.ok) throw new StreetRoutingError(`Directions service returned ${response.status}`);
    const route = toRoute(await response.json(), travel);
    if (
      !route ||
      distanceMeters(route.path[0], from) > MAX_SNAP_METERS ||
      distanceMeters(route.path[route.path.length - 1], to) > MAX_SNAP_METERS
    ) {
      return null;
    }
    if (heading !== undefined && distanceMeters(route.path[0], from) > HEADING_START_METERS[travel]) {
      return fetchStreetRoute(from, to, travel, { avoidStairs, speed, signal });
    }
    return route;
  } catch (err) {
    if (signal?.aborted) throw err;
    if (err instanceof StreetRoutingError) throw err;
    throw new StreetRoutingError("Directions service could not be reached");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

// A street route point this close to a campus walkway is where the trip can carry on along the paths.
const CAMPUS_JOIN_METERS = 20;
// Campus walking directions only work inside the path network, or right beside it.
const ON_PATHS_METERS = 40;

type TripOptions = {
  avoidStairs: boolean;
  heading?: number;
  speed?: number;
  signal?: AbortSignal;
  /** The lot a drive already chose, so a reroute keeps heading for it; null drives right up to the place instead. */
  parkAt?: string | null;
  /** Lots to leave out when choosing, such as one the driver just went past. */
  skipLots?: readonly string[];
};

/** A trip from off campus: streets until the campus paths, then the paths. Drivers park in the closest open lot and walk. */
export async function fetchTripRoute(
  g: WalkGraph | null,
  from: Coordinate,
  to: Place,
  travel: TravelMode,
  options: TripOptions,
): Promise<Route | null> {
  if (!g) return fetchStreetRoute(from, to.coordinate, travel, options);
  if (travel === "drive") return driveAndWalk(g, from, to, options);
  const street = await fetchStreetRoute(from, to.coordinate, travel, options);
  if (!street) return null;
  const entry = street.path.findIndex(
    (point, i) =>
      i > 0 &&
      contains(CAMPUS.map.walkingArea, point) &&
      (matchWalkway(g, point, { avoidStairs: options.avoidStairs })?.distance ?? Infinity) <= CAMPUS_JOIN_METERS,
  );
  const campus = entry > 0 ? findRoute(g, street.path[entry], to.coordinate, { avoidStairs: options.avoidStairs }) : null;
  if (!campus) return street;
  const pace = street.duration ? street.distance / street.duration : WALK_SPEED_MPS;
  return joinRoutes(street, entry, campus, { campusSpeed: pace });
}

/** The way from here to a place mid trip: the campus paths when here is on them, otherwise the streets the trip is already on. */
export async function wayFromHere(
  g: WalkGraph | null,
  from: Coordinate,
  to: Place,
  travel: TravelMode | undefined,
  options: TripOptions,
): Promise<Route | null> {
  const onPaths =
    g !== null &&
    (contains(CAMPUS.map.walkingArea, from) ||
      (matchWalkway(g, from, { avoidStairs: false })?.distance ?? Infinity) <= ON_PATHS_METERS);
  if (g && (onPaths || !travel)) return findRoute(g, from, to.coordinate, { avoidStairs: options.avoidStairs });
  const route = await fetchTripRoute(g, from, to, travel ?? "walk", options);
  // If nothing runs the way they are going, a route without the heading beats no route at all.
  return route || options.heading === undefined ? route : fetchTripRoute(g, from, to, travel ?? "walk", { ...options, heading: undefined });
}

async function driveAndWalk(g: WalkGraph, from: Coordinate, to: Place, options: TripOptions) {
  if (options.parkAt === null) {
    const closer = await fetchStreetRoute(from, to.coordinate, "drive", options);
    return closer && { ...closer, parkAt: null };
  }
  const lot = to.category === "parking" ? null : await bestLot(g, from, to, options);
  if (!lot) return fetchStreetRoute(from, to.coordinate, "drive", options);
  const drive = await fetchStreetRoute(from, lot.coordinate, "drive", options);
  if (!drive) return fetchStreetRoute(from, to.coordinate, "drive", options);
  const parked = drive.path.length - 1;
  const walk = findRoute(g, drive.path[parked], to.coordinate, { avoidStairs: options.avoidStairs });
  if (!walk) return drive;
  const trip = joinRoutes(drive, parked, walk, {
    campusSpeed: WALK_SPEED_MPS,
    handoff: {
      text: `Park in ${lot.name} and walk the rest of the way`,
      alert: `Park in ${lot.name}.`,
      spoken: `Park in ${lot.name}, then walk the rest of the way.`,
    },
  });
  return { ...trip, parkAt: lot.id };
}

/** The open lot that makes the whole trip quickest: driving there, then walking to the place. */
async function bestLot(g: WalkGraph, from: Coordinate, to: Place, options: TripOptions) {
  const lots: Array<{ lot: Place; walkMeters: number }> = [];
  for (const lot of PLACES) {
    if (lot.category !== "parking" || lot.staffOnly || options.skipLots?.includes(lot.id)) continue;
    const walk = findRoute(g, lot.coordinate, to.coordinate, { avoidStairs: options.avoidStairs });
    if (walk) lots.push({ lot, walkMeters: walk.distance });
  }
  if (lots.length === 0) return null;
  const kept = lots.find(({ lot }) => lot.id === options.parkAt);
  if (kept) return kept.lot;
  const nearestWalk = lots.reduce((best, next) => (next.walkMeters < best.walkMeters ? next : best));
  const seconds = await fetchDriveTimes(from, lots.map(({ lot }) => lot.coordinate), options.signal).catch((err) => {
    if (options.signal?.aborted) throw err;
    return null;
  });
  if (!seconds) return nearestWalk.lot;
  let best = nearestWalk.lot;
  let bestTotal = Infinity;
  for (let i = 0; i < lots.length; i++) {
    const drive = seconds[i];
    if (drive === null) continue;
    const total = drive + lots[i].walkMeters / WALK_SPEED_MPS;
    if (total < bestTotal) {
      best = lots[i].lot;
      bestTotal = total;
    }
  }
  return best;
}

// The street server can time a drive to every lot in one request, so choosing a lot costs one call, not seven.
async function fetchDriveTimes(from: Coordinate, targets: Coordinate[], signal?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, TIMEOUT_MS);
  try {
    const response = await fetch(`${STREET_ROUTING_ORIGIN}/sources_to_targets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Client-Id": CLIENT_ID },
      body: JSON.stringify({
        sources: [{ lat: from.latitude, lon: from.longitude, search_cutoff: MAX_SNAP_METERS }],
        targets: targets.map((t) => ({ lat: t.latitude, lon: t.longitude, search_cutoff: MAX_SNAP_METERS })),
        costing: "auto",
        ...costingOptions("drive", false),
      }),
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const row = ((await response.json()) as { sources_to_targets?: unknown })?.sources_to_targets;
    const times = Array.isArray(row) && Array.isArray(row[0]) ? (row[0] as unknown[]) : null;
    if (!times || times.length !== targets.length) return null;
    return times.map((cell) => {
      const time = (cell as { time?: unknown } | null)?.time;
      return typeof time === "number" && Number.isFinite(time) && time >= 0 ? time : null;
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

const text = (value: unknown) => (typeof value === "string" ? value.slice(0, MAX_TEXT) : undefined);

const firstText = (value: unknown) => (Array.isArray(value) ? text(value[0]) : undefined);

// A sign's parts come as a list of { text } objects, such as the places an exit leads toward.
const signTexts = (value: unknown, limit: number) =>
  Array.isArray(value)
    ? value
        .slice(0, limit)
        .map((element) => text((element as { text?: unknown } | null)?.text))
        .filter((part): part is string => Boolean(part))
    : [];

function streetManeuver(raw: Record<string, unknown>, type: number): StreetManeuver {
  const sign = (raw.sign ?? {}) as Record<string, unknown>;
  const toward = signTexts(sign.exit_toward_elements, MAX_TOWARD);
  const count = raw.roundabout_exit_count;
  return {
    ...(MANEUVERS[type] ?? { type: "other" }),
    onto: firstText(raw.street_names),
    exitNumber: signTexts(sign.exit_number_elements, 1)[0],
    branch: signTexts(sign.exit_branch_elements, 1)[0],
    toward: toward.length ? toward : undefined,
    roundaboutExit:
      typeof count === "number" && Number.isInteger(count) && count > 0 && count <= MAX_ROUNDABOUT_EXIT ? count : undefined,
    highway: raw.highway === true,
  };
}

// How much the road really bends here: a real turn shows up over a short look or a longer one.
function realBend(path: Coordinate[], cumulative: number[], at: number) {
  return Math.max(
    ...BEND_LOOKS_METERS.map((look) =>
      Math.abs(
        turnAngle(
          bearingDegrees(pointAtDistance(path, cumulative, cumulative[at] - look), path[at]),
          bearingDegrees(path[at], pointAtDistance(path, cumulative, cumulative[at] + look)),
        ),
      ),
    ),
  );
}

const asBear = (line: string | undefined) => line?.replace(/\b(?:Turn|Make a sharp) (left|right)\b/g, "Bear $1");

// The answer comes from a server we do not run, so every field is checked before it is trusted.
function toRoute(data: unknown, travel: TravelMode): Route | null {
  const trip = (data as { trip?: { legs?: unknown; summary?: { time?: unknown } } } | null)?.trip;
  const leg = Array.isArray(trip?.legs) ? (trip.legs[0] as { shape?: unknown; maneuvers?: unknown }) : undefined;
  if (!leg || typeof leg.shape !== "string" || leg.shape.length > MAX_SHAPE_CHARS || !Array.isArray(leg.maneuvers)) {
    return null;
  }
  const path = decodePolyline6(leg.shape);
  if (path.length < 2 || leg.maneuvers.length === 0 || leg.maneuvers.length > MAX_MANEUVERS) return null;

  const cumulative = [0];
  for (let i = 1; i < path.length; i++) cumulative.push(cumulative[i - 1] + distanceMeters(path[i - 1], path[i]));
  const distance = cumulative[cumulative.length - 1];
  const last = path.length - 1;

  const steps: RouteStep[] = [];
  for (const raw of leg.maneuvers as Array<Record<string, unknown>>) {
    const type = typeof raw.type === "number" ? raw.type : 0;
    const begin = typeof raw.begin_shape_index === "number" ? Math.min(Math.max(0, Math.trunc(raw.begin_shape_index)), last) : 0;
    const side = travel === "walk" || begin === 0 || begin === last ? undefined : HARD_TURNS[type];
    const gentle = side !== undefined && realBend(path, cumulative, begin) < GENTLE_BEND_DEGREES;
    const worded = gentle ? asBear : (line: string | undefined) => line;
    const instruction = worded(text(raw.instruction));
    steps.push({
      kind: DEPART.has(type) ? "depart" : ARRIVE.has(type) ? "arrive" : type === STAIRS ? "stairs" : "turn",
      direction: gentle ? `slight-${side}` : (TURNS[type] ?? "straight"),
      bearing: typeof raw.bearing_after === "number" ? raw.bearing_after : undefined,
      startDistance: cumulative[begin],
      length: 0,
      text: instruction,
      alert: worded(text(raw.verbal_transition_alert_instruction) ?? text(raw.verbal_pre_transition_instruction)) ?? instruction,
      spoken: worded(text(raw.verbal_pre_transition_instruction)) ?? instruction,
      street: streetManeuver(raw, type),
    });
  }
  if (steps[steps.length - 1].kind !== "arrive") steps.push({ kind: "arrive", startDistance: distance, length: 0, street: { type: "arrive" } });
  for (let i = 0; i < steps.length - 1; i++) steps[i].length = Math.max(0, steps[i + 1].startDistance - steps[i].startDistance);

  const time = trip?.summary?.time;
  return {
    path,
    cumulative,
    distance,
    arrivalDistance: distance,
    steps,
    hasStairs: steps.some((step) => step.kind === "stairs"),
    stairs: path.map(() => false),
    travel,
    duration: typeof time === "number" && Number.isFinite(time) && time >= 0 ? time : undefined,
  };
}

// Valhalla encodes the route line as a polyline with six decimal places.
export function decodePolyline6(encoded: string): Coordinate[] {
  const points: Coordinate[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    const deltas = [0, 0];
    for (let axis = 0; axis < 2; axis++) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        if (index >= encoded.length) return points;
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20 && shift < 35);
      deltas[axis] = result & 1 ? ~(result >> 1) : result >> 1;
    }
    lat += deltas[0];
    lng += deltas[1];
    points.push({ latitude: lat / 1e6, longitude: lng / 1e6 });
  }
  return points;
}

/** The clock time someone gets there, at the router's own pace when it gave one and walking pace otherwise. */
export function arrivalClock(route: Route, meters: number, now: number) {
  const seconds = route.duration !== undefined && route.distance > 0 ? route.duration * (meters / route.distance) : meters / WALK_SPEED_MPS;
  return new Date(now + seconds * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** Time for the rest of a route: the router's own estimate when it gave one, walking pace otherwise. */
export function formatRouteTime(route: Route, meters = route.distance) {
  if (route.duration === undefined || route.distance === 0) return formatDuration(meters);
  return formatSeconds(route.duration * (meters / route.distance));
}
