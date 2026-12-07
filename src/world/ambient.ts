/**
 * When the sky's passing visitors (comets, shooting stars, UFOs, a satellite, a tiny rocket)
 * appear: a pure scheduler with no DOM. The stage (ambient-stage.ts) ticks it with the time in
 * seconds and draws whatever it returns.
 */

export type AmbientKind = 'shootingStar' | 'comet' | 'ufo' | 'satellite' | 'rocket';

export interface AmbientEvent {
	id: number;
	kind: AmbientKind;
	/** Seconds, on the clock passed to `tick`. */
	start: number;
	duration: number;
	/** Picks the event's path and details, so the same event always looks the same. */
	seed: number;
}

/** Seconds each kind of event lasts. */
export const DURATION: Record<AmbientKind, number> = {
	shootingStar: 1.2,
	comet: 9,
	ufo: 12,
	satellite: 20,
	rocket: 10,
};

const WEIGHT: Record<AmbientKind, number> = {
	shootingStar: 40,
	comet: 25,
	ufo: 20,
	satellite: 10,
	rocket: 5,
};

const ALL_KINDS = Object.keys(DURATION) as AmbientKind[];

/** The first event comes this long (s) after the first tick, or after a jump in time. */
const FIRST: readonly [number, number] = [3, 8];
/** Seconds between one event's start and the next, unless the caller asks for another range. */
const GAP: readonly [number, number] = [4, 14];
/** A jump forward longer than this (s), such as a tab coming back, starts afresh rather than catching up. */
const MAX_JUMP = 30;
/** A spawn this late (s) still starts at its scheduled time; later ones start at the tick. */
const CATCH_UP = 1;

export function createScheduler(opts: {
	rng: () => number;
	kinds?: AmbientKind[];
	maxActive?: number;
	/** Seconds between starts, [min, max]; default 4 to 14. */
	gap?: readonly [number, number];
}): {
	/**
	 * `slept`: the caller slept until `nextAt()` on purpose, so a long gap since the last tick is
	 * expected, not a jump to start afresh from.
	 */
	tick(nowSeconds: number, slept?: boolean): AmbientEvent[];
	/** When the next spawn is due (s), so a caller can sleep until then; NaN before the first tick. */
	nextAt(): number;
} {
	const { rng, kinds = ALL_KINDS, maxActive = 2, gap = GAP } = opts;
	const total = kinds.reduce((sum, kind) => sum + WEIGHT[kind], 0);
	const between = ([min, max]: readonly [number, number]) => min + (max - min) * rng();

	function pick(): AmbientKind {
		let r = rng() * total;
		for (const kind of kinds) {
			r -= WEIGHT[kind];
			if (r < 0) return kind;
		}
		return kinds[kinds.length - 1];
	}

	let active: AmbientEvent[] = [];
	let nextId = 1;
	let next = NaN;
	let last = NaN;

	return {
		tick(now, slept = false) {
			if (Number.isNaN(last) || (!slept && now - last > MAX_JUMP)) {
				active = [];
				next = now + between(FIRST);
			}
			last = now;
			active = active.filter((e) => now < e.start + e.duration);

			if (now >= next) {
				if (active.length < maxActive) {
					const start = now - next < CATCH_UP ? next : now;
					const kind = pick();
					active.push({ id: nextId++, kind, start, duration: DURATION[kind], seed: Math.floor(rng() * 2 ** 32) });
					next = start + between(gap);
				} else {
					// Skipped: try again as soon as one of them has gone.
					next = Math.min(...active.map((e) => e.start + e.duration));
				}
			}
			return active;
		},
		nextAt: () => next,
	};
}
