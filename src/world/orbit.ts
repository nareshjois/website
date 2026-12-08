export const TILT_MIN = 0.15;
export const TILT_MAX = 0.95;
export const TILT_DEFAULT = 0.36;
/** Angle nearest the viewer. */
export const FRONT = Math.PI / 2;
/**
 * Stacking: the sun (and the near half of the rings) sits at Z_SUN; a body at distance d towards
 * the viewer in the orbit plane (fraction of R, -1 back to 1 front) at Z_SUN + Z_SPAN * d. Fine-grained, so the nearer of two close bodies is on top and
 * takes the press where their hit areas overlap.
 */
export const Z_SUN = 1000;
export const Z_SPAN = 500;

/** R, px: the farthest any orbit reaches from the sun. */
export interface View {
	cx: number;
	cy: number;
	tilt: number;
	R: number;
}

export interface Projected {
	x: number;
	y: number;
	depth: number;
	scale: number;
	z: number;
	opacity: number;
}

export function clampTilt(tilt: number): number {
	return Math.min(TILT_MAX, Math.max(TILT_MIN, tilt));
}

/** Pass `tiltOverride` to size the system for a tilt the visitor has dragged to. */
export function layoutFor(width: number, height: number, tiltOverride?: number): View {
	const tilt = clampTilt(tiltOverride ?? (height > width ? (TILT_DEFAULT * height) / width : TILT_DEFAULT));
	const R = Math.min(width * 0.44, (height * 0.4) / tilt);
	return { cx: width / 2, cy: height / 2, tilt, R };
}

/**
 * A planet's orbit: an ellipse in the orbit plane with the sun at one focus. Sizes are fractions
 * of R, so the farthest any orbit reaches from the sun, a * (1 + e), must not exceed 1.
 */
export interface Orbit {
	/** Semi-major axis. */
	a: number;
	/** Eccentricity, 0 (round) to under 1. */
	e: number;
	/** Direction from the sun to the orbit's nearest point, radians in the orbit plane. */
	w: number;
	/** Mean motion, radians per second: once round in 2 pi / speed seconds, quicker near the sun. */
	speed: number;
	/** Mean anomaly at t = 0, radians. */
	phase: number;
}

/** Where a body is in the orbit plane: direction from the sun (radians) and distance (fraction of R). */
export interface OrbitPoint {
	angle: number;
	r: number;
}

/** Kepler's equation, M = E - e sin E, solved for the eccentric anomaly E, then the true anomaly. */
export function trueAnomaly(mean: number, e: number): number {
	let E = e < 0.8 ? mean : Math.PI;
	for (let i = 0; i < 6; i++) E -= (E - e * Math.sin(E) - mean) / (1 - e * Math.cos(E));
	return 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
}

/** Distance from the sun at true anomaly `nu`. */
export function distanceAt(orbit: Orbit, nu: number): number {
	return (orbit.a * (1 - orbit.e * orbit.e)) / (1 + orbit.e * Math.cos(nu));
}

/** Where the body is at time t with the whole system turned by `rot` (a drag turns the plane, rings and all). */
export function orbitAt(orbit: Orbit, t: number, rot: number): OrbitPoint {
	const nu = trueAnomaly(orbit.phase + orbit.speed * t, orbit.e);
	return { angle: orbit.w + rot + nu, r: distanceAt(orbit, nu) };
}

/**
 * Screen place of a point in the orbit plane. Size and dimming follow the direction (how far
 * round to the front), stacking the true depth, so the nearer of two bodies is always on top.
 */
export function project(angle: number, r: number, view: View): Projected {
	const depth = Math.sin(angle);
	return {
		x: view.cx + view.R * r * Math.cos(angle),
		y: view.cy + view.R * r * depth * view.tilt,
		depth,
		scale: 1 + 0.35 * depth,
		z: Math.round(Z_SUN + Z_SPAN * r * depth),
		opacity: depth < 0 ? 0.7 + 0.3 * (1 + depth) : 1,
	};
}

/** The rot value that puts this body at FRONT at time t. */
export function rotToFront(orbit: Orbit, t: number): number {
	return FRONT - orbit.w - trueAnomaly(orbit.phase + orbit.speed * t, orbit.e);
}

/**
 * The orbit's ring as an SVG ellipse centred at 0,0 with radii rx, ry (px), and the transform
 * that puts it round the sun at cx, cy, turned by `rot` and tipped by the view's tilt.
 */
export function ringFor(orbit: Orbit, view: View, rot: number): { rx: number; ry: number; transform: string } {
	const { a, e, w } = orbit;
	const deg = (((w + rot) * 180) / Math.PI) % 360;
	const r2 = (n: number) => Math.round(n * 100) / 100;
	return {
		rx: r2(view.R * a),
		ry: r2(view.R * a * Math.sqrt(1 - e * e)),
		transform: `translate(${r2(view.cx)} ${r2(view.cy)}) scale(1 ${Math.round(view.tilt * 10000) / 10000}) rotate(${r2(deg)}) translate(${r2(-view.R * a * e)} 0)`,
	};
}

/**
 * The transform that draws the orbit plane, in units of R, round the sun at cx, cy, turned by
 * `angle` and tipped by the view's tilt: as `ringFor` does for a ring, for the belt's layers.
 */
export function planeTransform(view: View, angle: number): string {
	const r2 = (n: number) => Math.round(n * 100) / 100;
	const deg = r2((((angle * 180) / Math.PI) % 360 + 360) % 360);
	return `translate(${r2(view.cx)} ${r2(view.cy)}) scale(1 ${Math.round(view.tilt * 10000) / 10000}) rotate(${deg}) scale(${r2(view.R)})`;
}

/**
 * A moon's small orbit round its planet: a circle in the orbit plane, seen tipped by the view's
 * tilt and then leaned by `incline`, so each moon's ellipse slants its own way.
 */
export interface MoonOrbit {
	/** Distance from the planet's centre, in planet diameters. */
	dist: number;
	/** Radians per second. */
	speed: number;
	/** Angle at t = 0, radians. */
	phase: number;
	/** Lean of the drawn ellipse, radians (screen, clockwise). */
	incline: number;
}

/**
 * Where a moon is round its planet, per px of distance: multiply by `moonReach` for its offset
 * from the planet's centre. The system's turn `rot` turns it too. `front`: on the near side,
 * drawn over the planet.
 */
export function moonDirection(moon: MoonOrbit, t: number, rot: number, tilt: number): { ux: number; uy: number; front: boolean } {
	const m = moon.phase + moon.speed * t + rot;
	const x = Math.cos(m);
	const y = Math.sin(m) * tilt;
	const c = Math.cos(moon.incline);
	const s = Math.sin(moon.incline);
	return { ux: x * c - y * s, uy: x * s + y * c, front: Math.sin(m) > 0 };
}

/**
 * A moon's distance from its planet's centre in the orbit plane, px, for a planet drawn `planetD`
 * px across: at least the planet's radius plus a margin, so the moon itself stays off the planet
 * on small screens. On screen the tilt shortens it as the moon passes in front or behind, so the
 * hit area is trimmed separately (`moonHitScale`).
 */
export function moonReach(dist: number, planetD: number): number {
	return Math.max(dist * planetD, planetD / 2 + dist * MOON_CLEAR);
}

/**
 * How much of a moon's hit area (radius `padR` px on screen) to keep so it never reaches over its
 * planet's disc: the moon is `offset` px from the planet's centre, the planet `planetR` and the
 * moon `moonR` px in radius. Never smaller than the moon itself, which wins on its own disc.
 */
export function moonHitScale(offset: number, planetR: number, moonR: number, padR: number): number {
	// No hit area yet (not shown, or popping in from nothing): nothing to trim.
	if (!(padR > 0)) return 1;
	return Math.min(1, Math.max(moonR, offset - planetR) / padR);
}

/** px per unit of a moon's `dist` kept clear between the planet's edge and the moon's centre. */
export const MOON_CLEAR = 20;

/** A moon's stacking: just above or below its planet, never crossing the sun's level. */
export function moonZ(planetZ: number, front: boolean): number {
	const z = planetZ + (front ? 1 : -1);
	if (planetZ < Z_SUN) return Math.min(z, Z_SUN - 1);
	if (planetZ > Z_SUN) return Math.max(z, Z_SUN + 1);
	return z;
}

export function stepInertia(velocity: number): number {
	const next = velocity * 0.94;
	return Math.abs(next) < 1e-4 ? 0 : next;
}

export function clampDt(dtSeconds: number): number {
	return Math.max(0, Math.min(dtSeconds, 0.05));
}

export function isClick(movedPx: number): boolean {
	return movedPx <= 6;
}
