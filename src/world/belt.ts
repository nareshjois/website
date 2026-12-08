/**
 * The asteroid belt (the Archive section): a band of small rocks round the sun, outermost, beyond
 * every planet (as the Kuiper belt is). Pure data and maths, no DOM: SolarSystem.astro draws the rocks once
 * at build time, in a few layers that system.ts turns as wholes (transform only), and system.ts
 * moves the few rocks that are links like the planets.
 *
 * Distances are fractions of R and rock sizes fractions of R too (see src/world/orbit.ts).
 */

/** Where the belt lies: most rocks between `inner` and `outer`, a few strays just beyond. */
export const BELT_INNER = 0.85;
export const BELT_OUTER = 0.98;

/**
 * The belt's layers, drawn and turned each as one: the inner band a little quicker than the outer,
 * as Kepler has it, so the belt shears slowly as it goes round. Radians per second, same sense as
 * the planets; `rocks` is how many each holds; `phase` turns each layer's pattern its own way.
 */
export const BELT_LAYERS = [
	{ from: 0.85, to: 0.92, speed: 0.1, rocks: 110, phase: 0 },
	{ from: 0.875, to: 0.955, speed: 0.085, rocks: 130, phase: 2.1 },
	{ from: 0.91, to: 0.98, speed: 0.072, rocks: 100, phase: 4.3 },
] as const;

/** Where a belt rock is at time t, with the system turned by `rot`: angle in the orbit plane. */
export function beltAngle(layer: number, t: number, rot: number): number {
	const l = BELT_LAYERS[layer];
	return l.phase + l.speed * t + rot;
}

/**
 * The few rocks that are links to Archive posts: where each is in the belt (distance, angle in
 * the orbit plane at t = 0 and the layer whose pace it keeps) and its size. Spread round the belt, away from the
 * named asteroid's starting place.
 */
export const LINK_ROCKS = [
	{ r: 0.885, angle: 0.55, layer: 0, size: 0.024 },
	{ r: 0.95, angle: 2.15, layer: 2, size: 0.022 },
	{ r: 0.9, angle: 3.45, layer: 1, size: 0.026 },
	{ r: 0.935, angle: 5.75, layer: 1, size: 0.021 },
] as const;

/** mulberry32: reproducible random numbers from a seed. */
export function seeded(seed: number): () => number {
	let s = seed | 0;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** A string's FNV-1a hash, for seeding. */
export function hash(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/**
 * `count` of `items` picked at random, the same ones for the same items: seeded from their ids,
 * so a build is reproducible and changes only when the posts do.
 */
export function pickSeeded<T extends { id: string }>(items: readonly T[], count: number): T[] {
	const rand = seeded(hash(items.map((item) => item.id).sort().join('|')));
	const pool = [...items].sort((m, n) => (m.id < n.id ? -1 : 1));
	const picked: T[] = [];
	while (picked.length < count && pool.length) picked.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
	return picked;
}

/** One rock of the belt: its place in the orbit plane (fractions of R), size, look and the way it lies. */
export interface BeltRock {
	x: number;
	y: number;
	/** Diameter, fraction of R. */
	size: number;
	/** round: a pebble; lump: a longer, rounded rock; chip: a squarish shard. */
	shape: 'round' | 'lump' | 'chip';
	/** Index into BELT_COLORS. */
	color: number;
	/** Direction the rock lies in, radians (lumps and chips). */
	dir: number;
}

/** Greys and muted purples from the sky's palette, darkest first. */
export const BELT_COLORS = ['#5d5783', '#6f6994', '#827ca6', '#968fb7'] as const;
/** The lit side of a rock, facing the sun. */
export const BELT_LIGHT = '#bdb4dc';

/** Rock sizes, fractions of R, smallest (most of them) first. */
const SIZES = [0.005, 0.0075, 0.0105, 0.0145] as const;
const SIZE_WEIGHTS = [0.4, 0.32, 0.2, 0.08] as const;

/** A layer's rocks, the same every build: thicker in the middle of its band, with a few strays. */
export function beltRocks(layer: number): BeltRock[] {
	const { from, to, rocks } = BELT_LAYERS[layer];
	const rand = seeded(0xbe17 + layer * 7919);
	const out: BeltRock[] = [];
	for (let i = 0; i < rocks; i++) {
		// Spread evenly round, then jittered, so there are no bare stretches.
		const angle = ((i + rand() * 0.9) / rocks) * Math.PI * 2;
		// Two draws averaged: more rocks in the middle of the band than at its edges.
		const across = (rand() + rand()) / 2;
		const stray = rand() < 0.06 ? (rand() - 0.5) * 0.05 : 0;
		const r = Math.min(BELT_OUTER + 0.01, from + (to - from) * across + stray);
		let pick = rand();
		let s = 0;
		while (s < SIZES.length - 1 && pick > SIZE_WEIGHTS[s]) pick -= SIZE_WEIGHTS[s++];
		const shapeRoll = rand();
		out.push({
			x: r * Math.cos(angle),
			y: r * Math.sin(angle),
			size: SIZES[s] * (0.85 + rand() * 0.3),
			shape: shapeRoll < 0.45 ? 'round' : shapeRoll < 0.88 ? 'lump' : 'chip',
			// Bigger rocks a little darker, as they are more solid; small ones catch more light.
			color: Math.min(BELT_COLORS.length - 1, Math.floor(rand() * 3) + (s < 2 ? 1 : 0)),
			dir: rand() * Math.PI,
		});
	}
	return out;
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * SVG path data drawing rocks as strokes with `vector-effect: non-scaling-stroke`: each rock is a
 * tiny segment whose caps make its shape, so however the layer is turned and tipped, rocks keep
 * their size and roundness on screen and only their places move. Grouped by look so a layer is a
 * handful of paths. Each group: its stroke width (fraction of R), cap, colour and path data.
 */
export function beltPaths(rocks: BeltRock[]): { width: number; cap: 'round' | 'square'; color: string; d: string }[] {
	const groups = new Map<string, { width: number; cap: 'round' | 'square'; color: string; d: string[] }>();
	const add = (width: number, cap: 'round' | 'square', color: string, segment: string) => {
		const key = `${width}|${cap}|${color}`;
		let g = groups.get(key);
		if (!g) groups.set(key, (g = { width, cap, color, d: [] }));
		g.d.push(segment);
	};
	for (const rock of rocks) {
		// Rock widths are bucketed (to a quarter of the smallest size) so similar rocks share a path.
		const width = r4(Math.round(rock.size / 0.001) * 0.001);
		const reach = rock.shape === 'lump' ? rock.size * 0.55 : rock.shape === 'chip' ? rock.size * 0.25 : 0;
		const dx = (Math.cos(rock.dir) * reach) / 2;
		const dy = (Math.sin(rock.dir) * reach) / 2;
		const seg = (x: number, y: number) => `M${r4(x - dx)} ${r4(y - dy)}l${r4(2 * dx)} ${r4(2 * dy)}`;
		const cap = rock.shape === 'chip' ? 'square' : 'round';
		const w = rock.shape === 'chip' ? r4(width * 0.8) : width;
		add(w, cap, BELT_COLORS[rock.color], seg(rock.x, rock.y));
		// The sunlit side: a smaller, lighter cap nudged towards the sun (at the plane's centre).
		if (rock.size > SIZES[1] * 0.95) {
			const r = Math.hypot(rock.x, rock.y);
			const nudge = rock.size * 0.34;
			add(r4(width * 0.4), 'round', BELT_LIGHT, seg(rock.x - (rock.x / r) * nudge, rock.y - (rock.y / r) * nudge));
		}
	}
	return [...groups.values()]
		.sort((m, n) => (m.color === BELT_LIGHT ? 1 : 0) - (n.color === BELT_LIGHT ? 1 : 0))
		.map((g) => ({ ...g, d: g.d.join('') }));
}
