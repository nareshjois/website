/**
 * The first-visit entrance: the system builds itself up. Pure timing and easing, no DOM; system.ts
 * draws it from its own frame loop, as factors on the running system (which starts at the same
 * moment), so when the entrance ends every factor is exactly 1 (or 0) and nothing jumps.
 *
 * The story, in seconds from the start:
 *   1. dust spirals in to the centre, in the orbit plane;
 *   2. the sun ignites with a flash and settles;
 *   3. the rings draw themselves, inner to outer, each from its planet's place round to it again;
 *   4. as each ring closes, a clump of specks gathers there and its planet pops in, its name
 *      fades in, and its moons spin out a beat later;
 *   5. the asteroid belt sweeps in round the outside, then its named asteroid settles.
 */

/** Dust: how many specks, when each may start, and how long each takes to fall in. */
export const DUST_COUNT = 28;
export const DUST_START: readonly [number, number] = [0, 0.4];
export const DUST_FALL: readonly [number, number] = [0.75, 1.05];

/** The sun ignites: it swells (overshooting) and a flash spreads and fades. */
export const SUN_AT = 1.0;
export const SUN_FOR = 0.65;
export const FLARE_FOR = 0.8;

/** Rings draw one after another, inner to outer. */
export const RING_AT = 1.4;
export const RING_STAGGER = 0.22;
export const RING_FOR = 0.55;

/** A planet (or rock) pops in over POP_FOR, specks gathering just before; its name and moons follow. */
export const POP_FOR = 0.45;
export const GATHER_FOR = 0.32;
export const GATHER_SPECKS = 3;
export const LABEL_DELAY = 0.12;
export const LABEL_FOR = 0.35;
export const MOON_DELAY = 0.22;
export const MOON_FOR = 0.5;
/** A moon spins out this far (radians) behind where it ends. */
export const MOON_SPIN = 2.4;

/** The belt's layers sweep in (turning this far into place), one after another, after the last ring. */
export const BELT_LEAD = 0.05;
export const BELT_STAGGER = 0.12;
export const BELT_FOR = 0.8;
export const BELT_SWEEP = 1.3;
/** Its linked rocks pop in as their layers arrive; the named asteroid last. */
export const ROCK_AFTER = 0.3;
export const ROCK_STAGGER = 0.07;
/** How far (0 to 1) a rock's layer has come in before the rock pops in. */
export const ROCK_LAYER_IN = 0.45;
export const ASTEROID_AFTER = 0.55;

export const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
/** Progress through [at, at + span], 0 to 1. */
export const progress = (time: number, at: number, span: number) => clamp01((time - at) / span);

export const easeOutCubic = (u: number) => 1 - (1 - u) ** 3;
export const easeInQuad = (u: number) => u * u;
export const easeInOutCubic = (u: number) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
/** Out past 1 and back: exactly 0 at 0 and 1 at 1. */
export function easeOutBack(u: number, overshoot = 1.9): number {
	const c = overshoot + 1;
	return 1 + c * (u - 1) ** 3 + overshoot * (u - 1) ** 2;
}

/** A body popping in: scale (with overshoot) and opacity, from its start time. */
export function pop(time: number, at: number): { scale: number; opacity: number } {
	const u = progress(time, at, POP_FOR);
	return { scale: Math.max(0, easeOutBack(u)), opacity: clamp01(u / 0.3) };
}

/** When each ring starts to draw (in ring order, inner to outer). */
export function ringStart(index: number): number {
	return RING_AT + index * RING_STAGGER;
}

/** When the planet on ring `index` pops in: as its ring closes. */
export function planetAt(index: number): number {
	return ringStart(index) + RING_FOR;
}

/** When the belt starts, after `rings` rings. */
export function beltAt(rings: number): number {
	return planetAt(Math.max(0, rings - 1)) - RING_FOR + BELT_LEAD + RING_FOR * 0.6;
}

/** The whole entrance's length, for `rings` rings, `layers` belt layers and `rocks` linked rocks. */
export function formationLength(rings: number, layers: number, rocks: number): number {
	const belt = beltAt(rings);
	return Math.max(
		planetAt(rings - 1) + Math.max(LABEL_DELAY + LABEL_FOR, MOON_DELAY + MOON_FOR),
		belt + Math.max(0, layers - 1) * BELT_STAGGER + BELT_FOR,
		belt + ROCK_AFTER + Math.max(0, rocks - 1) * ROCK_STAGGER + POP_FOR,
		belt + ASTEROID_AFTER + Math.max(POP_FOR, LABEL_DELAY + LABEL_FOR),
		SUN_AT + Math.max(SUN_FOR, FLARE_FOR),
	);
}
