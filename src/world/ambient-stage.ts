import { type AmbientEvent, type AmbientKind, createScheduler, DURATION } from './ambient';
import { motionAllowed, onMotionChange } from './motion-pref';

/**
 * Draws the sky's passing visitors (Ambient.astro) for the events the scheduler (ambient.ts)
 * hands out: each event's drawing is added when it starts, moved with transform and opacity
 * only, and removed when it ends. Every path comes from the event's seed and is kept clear of
 * the sun, the planets and their names; the layer is behind them in any case.
 *
 * The home page (`full`) is driven by the home system's frame loop through `frames`; elsewhere
 * (`calm`, only shooting stars) a timer sleeps between events and frames run only while one is
 * showing. Nothing runs, and nothing shows, while animations are off or the tab is hidden.
 */

interface Point {
	x: number;
	y: number;
}
interface Circle extends Point {
	r: number;
}

export interface AmbientOptions {
	variant: 'full' | 'calm';
	sun: () => Point;
	/** The home system's size (R, px: its outermost orbit's reach) and tilt, when there is one. */
	plane?: () => { R: number; tilt: number } | null;
	/** Everything to keep clear of, the sun included. Planets' names hang below them. */
	bodies: () => Circle[];
	/**
	 * Subscribe `tick` to someone else's frame loop (the home system's); without it the stage runs its
	 * own. `tick(null)` says the frames have stopped (the system paused): everything showing is cleared.
	 */
	frames?: (tick: (now: number | null) => void) => () => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const SYMBOL: Record<AmbientKind, string> = {
	shootingStar: 'amb-shooting-star',
	comet: 'amb-comet',
	ufo: 'amb-ufo',
	satellite: 'amb-satellite',
	rocket: 'amb-rocket',
};

/** Inner pages: seconds between shooting stars, so they stay occasional (home uses the scheduler's default). */
const CALM_GAP: readonly [number, number] = [20, 45];
/** Clearance kept around bodies, px at scale 1. */
const PAD = 14;
/** A planet's name: centred this far below the planet's edge, and this big (half sizes), px. */
const LABEL_DROP = 14;
const LABEL_HALF_W = 48;
const LABEL_HALF_H = 12;
/** Candidate paths tried before an event is quietly skipped. */
const TRIES = 14;
/** What counts as the reading column on inner pages, and how many of them to measure. */
const COLUMN_BLOCKS = 'main :is(h1, h2, h3, p, li, pre, figure, img, article, table)';
const COLUMN_SAMPLE = 300;
/** A shooting star's tail behind its head, px at scale 1 (Ambient.astro). */
const SHOOTING_TAIL = 150;
/** On inner pages, a side margin is used only if a streak at least this long (px) fits there beside its tail. */
const MIN_STREAK = 80;
/** Inner pages' top band, as a fraction of the screen height. */
const CALM_BAND = 0.13;
/** The UFO's click target radius, px at scale 1. */
const UFO_HIT = 36;
/** A UFO visits one of this many planets, the farthest from the sun. */
const UFO_CHOICES = 3;
const FLEE_SPIN = 0.7;
const FLEE_FOR = 1.1;
/**
 * Comets' fly-bys: eccentricity (bending the path by about 90 degrees down to 40), closest approach
 * to the sun (fraction of R, the outermost orbit: from just outside the sun's glow to the middle
 * orbits) and size.
 */
const COMET_ECC: readonly [number, number] = [1.35, 2.6];
const COMET_PERI: readonly [number, number] = [0.24, 0.5];
const COMET_SIZE: readonly [number, number] = [0.55, 0.85];
/** A comet's pace across the screen, px per second at scale 1, and its shortest pass, s. */
const COMET_PACE = 240;
const COMET_MIN_TIME = 6;
const COMET_TRIES = 24;
/** No part of a comet's path comes nearer the sun's centre than this (times R; the sun's disc is 0.13). */
const COMET_SUN_CLEAR = 0.16;

const TAU = Math.PI * 2;
const DEG = 180 / Math.PI;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const easeOut = (u: number) => 1 - (1 - u) ** 3;
const easeIn = (u: number) => u ** 3;
const easeInOut = (u: number) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Fade in over the first `a` and out over the last `b` of u. */
const fade = (u: number, a: number, b: number) => Math.min(clamp01(u / a), clamp01((1 - u) / b));

/** mulberry32: an event's own random numbers, from its seed. */
function seeded(seed: number) {
	let s = seed | 0;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

interface Pose {
	x: number;
	y: number;
	/** Degrees. */
	angle: number;
	sx: number;
	sy: number;
	opacity: number;
	/** UFO only: the saucer's own wobble or spin, degrees, about its centre. */
	spin?: number;
}

interface Flight {
	pose(t: number): Pose;
	/** UFO only. */
	flee?(t: number): void;
}

interface Live {
	event: AmbientEvent;
	/** Null when no clear path was found: the event passes unseen. */
	g: SVGGElement | null;
	inner: SVGGElement | null;
	flight: Flight | null;
	last: Pose | null;
}

export function mountAmbient(layer: SVGSVGElement, opts: AmbientOptions): () => void {
	const { variant } = opts;
	const stage = layer.querySelector<SVGGElement>('[data-ambient-stage]') ?? layer;
	const full = variant === 'full';
	const kinds: AmbientKind[] | undefined = full ? undefined : ['shootingStar'];
	const maxActive = full ? 2 : 1;

	// Each symbol's box, read once: the stage places a drawing by its anchor at 0,0.
	const boxes = new Map<AmbientKind, [string, string, string, string]>();
	for (const kind of Object.keys(SYMBOL) as AmbientKind[]) {
		const vb = layer.querySelector(`#${SYMBOL[kind]}`)?.getAttribute('viewBox')?.split(/[\s,]+/);
		if (vb?.length === 4) boxes.set(kind, vb as [string, string, string, string]);
	}

	let width = window.innerWidth;
	let height = window.innerHeight;
	/** Drawings are sized for 1440 x 900 and scaled with the screen. */
	let k = 1;
	function measure() {
		width = window.innerWidth;
		height = window.innerHeight;
		k = Math.max(0.55, Math.min(1.15, Math.sqrt(width * height) / 1140));
	}
	measure();

	let scheduler: ReturnType<typeof createScheduler> | null = null;
	const lives = new Map<number, Live>();
	let motion = motionAllowed();
	let visible = document.visibilityState !== 'hidden';
	let now = 0;

	// ---- Keeping clear ----
	/** True if a drawing of radius `size` at every point stays clear of every body (except `skip`) and its name. */
	function clear(points: Point[], size: number, skip?: Circle): boolean {
		const bodies = opts.bodies();
		const pad = PAD * k;
		for (const p of points) {
			for (const b of bodies) {
				if (b === skip) continue;
				if (Math.hypot(p.x - b.x, p.y - b.y) < b.r + size + pad) return false;
				const ly = b.y + b.r + LABEL_DROP;
				if (Math.abs(p.x - b.x) < LABEL_HALF_W + size && Math.abs(p.y - ly) < LABEL_HALF_H + size) return false;
			}
		}
		return true;
	}

	function samples(at: (u: number) => Point, n = 20): Point[] {
		return Array.from({ length: n + 1 }, (_, i) => at(i / n));
	}

	// ---- Paths, one planner per kind ----
	function shootingStar(rand: () => number): Flight | null {
		for (let i = 0; i < TRIES; i++) {
			const dir = rand() < 0.5 ? -1 : 1;
			let slope = (12 + rand() * 22) / DEG;
			let length = Math.max(130, Math.min(320, width * 0.2)) * (0.8 + rand() * 0.4);
			let x0: number;
			let y0: number;
			if (full) {
				x0 = width * (0.08 + rand() * 0.84);
				y0 = height * (0.04 + rand() * 0.28);
			} else {
				// Inner pages: in a side margin if the whole streak fits there, else in the top band, away from the text.
				const tail = SHOOTING_TAIL * k;
				const room = sideMargin() - 30;
				const left = rand() < 0.5;
				if (room - tail >= MIN_STREAK) {
					length = Math.min(length, room - tail);
					// The head runs from x0 for `length`; the tail trails `tail` behind it. Both stay in [lo, lo + room].
					const lo = left ? 10 : width - room - 10;
					x0 = dir > 0 ? lo + tail : lo + length;
					y0 = height * (0.08 + rand() * 0.6);
				} else {
					slope = (6 + rand() * 8) / DEG;
					// The whole run stays on screen.
					length = Math.min(length, width * 0.6);
					const run = Math.cos(slope) * length;
					const from = width * 0.05 + (dir > 0 ? 0 : run);
					x0 = from + rand() * Math.max(0, width * 0.9 - run);
					y0 = height * CALM_BAND * (0.2 + rand() * 0.4);
				}
			}
			const dx = Math.cos(slope) * length * dir;
			const dy = Math.sin(slope) * length;
			const at = (u: number) => ({ x: x0 + dx * u, y: y0 + dy * u });
			if (!clear(samples(at, 8), 6 * k)) continue;
			const angle = Math.atan2(dy, dx) * DEG;
			return {
				pose(t) {
					const u = clamp01(t / DURATION.shootingStar);
					const p = at(easeOut(u));
					const stretch = Math.min(1, 0.25 + u * 3) * (1 - 0.35 * u);
					return { ...p, angle, sx: k * stretch, sy: k, opacity: fade(u, 0.1, 0.4) };
				},
			};
		}
		return null;
	}

	/**
	 * A comet makes one open pass through the system: a hyperbolic fly-by with the sun at its focus,
	 * coming in from beyond one edge, diving in across the orbits to swing past the sun once (between
	 * the sun's glow and the middle orbits) and leaving beyond another edge. Its own plane is tipped
	 * a little less than the planets', and rolled, so passes come from every direction. It moves
	 * along the curve as Kepler's law has it, quicker near the sun. It is drawn behind everything, so
	 * passing behind a planet or a name is fine; the swing is wide enough to clear the sun's disc.
	 */
	function comet(rand: () => number): Flight | null {
		const sun = opts.sun();
		const { R, tilt } = opts.plane?.() ?? { R: Math.min(width * 0.44, (height * 0.4) / 0.36), tilt: 0.36 };
		const off = 60 * k;
		const onScreen = (p: Point) => p.x > -off && p.x < width + off && p.y > -off && p.y < height + off;
		for (let i = 0; i < COMET_TRIES; i++) {
			const e = lerp(COMET_ECC[0], COMET_ECC[1], rand());
			const q = R * lerp(COMET_PERI[0], COMET_PERI[1], rand());
			// Direction from the sun to the closest point (in its own plane), and which way round it goes.
			const w = rand() * TAU;
			const turn = rand() < 0.5 ? -1 : 1;
			// Its plane: seen tipped between the planets' tilt and nearly face-on, then rolled a little.
			// Never flatter than 0.3, or after an edge-on drag an arm would run straight across the sun.
			const squash = lerp(Math.max(0.3, Math.min(0.9, tilt * 1.4)), 0.95, rand());
			const roll = (rand() - 0.5) * 0.7;
			const cr = Math.cos(roll);
			const sr = Math.sin(roll);
			const size = lerp(COMET_SIZE[0], COMET_SIZE[1], rand());
			const semiLatus = q * (1 + e);
			const at = (nu: number): Point => {
				const r = semiLatus / (1 + e * Math.cos(nu));
				const a = w + turn * nu;
				const px = r * Math.cos(a);
				const py = r * Math.sin(a) * squash;
				return { x: sun.x + px * cr - py * sr, y: sun.y + px * sr + py * cr };
			};
			// The swing is seen: the closest approach is well inside the screen.
			const vertex = at(0);
			if (vertex.x < width * 0.1 || vertex.x > width * 0.9 || vertex.y < height * 0.1 || vertex.y > height * 0.9) continue;
			// Seen nearly end-on, the swing would sit on the sun: keep it clear of the sun's disc and glow.
			if (Math.hypot(vertex.x - sun.x, vertex.y - sun.y) < R * COMET_PERI[0] * 0.85) continue;
			// Out along each arm until it is off screen; the arms reach to infinity just short of nuMax.
			const nuMax = Math.acos(-1 / e) - 1e-3;
			const step = nuMax / 300;
			const leave = (sign: number) => {
				let nu = 0;
				while (nu < nuMax && onScreen(at(sign * nu))) nu += step;
				return sign * Math.min(nu, nuMax);
			};
			const nu0 = leave(-1);
			const nu1 = leave(1);
			if (Math.abs(nu0) >= nuMax || Math.abs(nu1) >= nuMax) continue;
			// Mean anomaly runs evenly in time: M = e sinh F - F, with F the hyperbolic anomaly.
			const ratio = Math.sqrt((e - 1) / (e + 1));
			const meanOf = (nu: number) => {
				const F = 2 * Math.atanh(ratio * Math.tan(nu / 2));
				return e * Math.sinh(F) - F;
			};
			const trueOf = (m: number) => {
				let F = Math.asinh(m / e);
				for (let n = 0; n < 8; n++) F -= (e * Math.sinh(F) - F - m) / (e * Math.cosh(F) - 1);
				return 2 * Math.atan(Math.tanh(F / 2) / ratio);
			};
			const m0 = meanOf(nu0);
			const m1 = meanOf(nu1);
			const path = (u: number) => at(trueOf(lerp(m0, m1, u)));
			// Its pace on screen: long crossings take longer, but never dawdle through the middle.
			const seen = samples((u) => at(lerp(nu0, nu1, u)), 96);
			// Nor may an arm cut across the sun's disc (seen flat, the arms come close to it).
			if (seen.some((p) => Math.hypot(p.x - sun.x, p.y - sun.y) < R * COMET_SUN_CLEAR)) continue;
			const length = seen.reduce(
				(sum, p, n, all) => (n ? sum + Math.hypot(p.x - all[n - 1].x, p.y - all[n - 1].y) : 0),
				0,
			);
			const duration = Math.min(DURATION.comet, Math.max(COMET_MIN_TIME, length / (COMET_PACE * k)));
			// The event lasts DURATION.comet; a quicker pass is simply over (faded out) before it ends.
			return {
				pose(t) {
					const u = clamp01(t / duration);
					const p = path(u);
					const sunNow = opts.sun();
					const away = Math.atan2(p.y - sunNow.y, p.x - sunNow.x) * DEG;
					// The tail is longest at the swing past the sun, short far out.
					const near = clamp01(1 - Math.hypot(p.x - sunNow.x, p.y - sunNow.y) / (1.1 * R));
					return { ...p, angle: away, sx: k * size * (0.55 + 0.75 * near), sy: k * size, opacity: fade(u, 0.05, 0.05) };
				},
			};
		}
		return null;
	}

	function ufo(rand: () => number): Flight | null {
		const all = opts.bodies();
		const sun = opts.sun();
		// The planets farthest out: they move slowest, and the UFO stays well clear of the sun.
		const fromSun = (b: Circle) => Math.hypot(b.x - sun.x, b.y - sun.y);
		const planets = all
			.filter((b) => fromSun(b) > b.r)
			.sort((m, n) => fromSun(n) - fromSun(m))
			.slice(0, UFO_CHOICES);
		if (!planets.length) return null;
		const size = 32 * k;
		const margin = 40 * k;
		for (let i = 0; i < TRIES; i++) {
			const index = all.indexOf(planets[Math.floor(rand() * planets.length)]);
			const b = all[index];
			const side = rand() < 0.5 ? -1 : 1;
			const offset = { x: side * (b.r + size + 22 * k), y: -(b.r * 0.5 + 8 * k) };
			const hover = { x: b.x + offset.x, y: b.y + offset.y };
			if (hover.x < margin || hover.x > width - margin || hover.y < margin || hover.y > height - margin) continue;
			const entry = { x: side < 0 ? -60 * k : width + 60 * k, y: hover.y - height * (0.05 + rand() * 0.2) };
			const exit = { x: side < 0 ? -90 * k : width + 90 * k, y: -90 * k };
			const inPath = (u: number) => ({ x: lerp(entry.x, hover.x, u), y: lerp(entry.y, hover.y, u) });
			if (!clear([...samples(inPath, 12), hover], size, b)) continue;

			const ENTER = 0.3;
			const LEAVE = 0.72;
			const duration = DURATION.ufo;
			const phase = rand() * TAU;
			let fleeAt = NaN;
			let fleeFrom: Point = hover;
			let fleeTo: Point = exit;
			const target = (): Point => {
				const now = opts.bodies()[index] ?? b;
				return { x: now.x + offset.x, y: now.y + offset.y };
			};
			let lastPose: Pose = { ...entry, angle: 0, sx: k, sy: k, opacity: 1, spin: 0 };
			return {
				pose(t) {
					if (!Number.isNaN(fleeAt)) {
						// Clicked: one spin, then off in a hurry.
						const s = clamp01((t - fleeAt) / FLEE_SPIN);
						const f = clamp01((t - fleeAt) / FLEE_FOR);
						const e = easeIn(f);
						return {
							x: lerp(fleeFrom.x, fleeTo.x, e),
							y: lerp(fleeFrom.y, fleeTo.y, e) - Math.sin(s * Math.PI) * 10 * k,
							angle: side * -18 * clamp01(f * 3),
							sx: k * (1 + 0.15 * Math.sin(s * Math.PI)),
							sy: k * (1 - 0.1 * Math.sin(s * Math.PI)),
							opacity: f < 1 ? 1 : 0,
							spin: 360 * easeInOut(s),
						};
					}
					const u = clamp01(t / duration);
					const h = target();
					const bob = Math.sin(t * 2.6 + phase) * 4 * k;
					const sway = Math.sin(t * 1.7 + phase) * 6;
					let p: Point;
					let angle = 0;
					if (u < ENTER) {
						const e = easeOut(u / ENTER);
						p = { x: lerp(entry.x, h.x, e), y: lerp(entry.y, h.y, e) + bob * e };
						angle = side * 14 * (1 - e);
					} else if (u < LEAVE) {
						p = { x: h.x, y: h.y + bob };
					} else {
						const e = easeIn((u - LEAVE) / (1 - LEAVE));
						p = { x: lerp(h.x, exit.x, e), y: lerp(h.y + bob, exit.y, e) };
						angle = side * -16 * clamp01(e * 4);
					}
					lastPose = { ...p, angle, sx: k, sy: k, opacity: fade(u, 0.02, 0.02), spin: sway };
					return lastPose;
				},
				flee(t) {
					if (!Number.isNaN(fleeAt)) return;
					fleeAt = t;
					fleeFrom = { x: lastPose.x, y: lastPose.y };
					fleeTo = { x: fleeFrom.x < width / 2 ? -120 * k : width + 120 * k, y: -120 * k };
				},
			};
		}
		return null;
	}

	/** Satellite and rocket: a slow straight crossing in the upper or lower band. */
	function crossing(rand: () => number, kind: 'satellite' | 'rocket'): Flight | null {
		const duration = DURATION[kind];
		const size = (kind === 'satellite' ? 40 : 28) * k;
		for (let i = 0; i < TRIES; i++) {
			const top = rand() < 0.6;
			const y0 = height * (top ? 0.05 + rand() * 0.25 : 0.74 + rand() * 0.2);
			const y1 = y0 + height * (rand() * 0.16 - (kind === 'rocket' ? 0.12 : 0.08));
			const ltr = rand() < 0.5;
			const p0 = { x: ltr ? -60 * k : width + 60 * k, y: y0 };
			const p1 = { x: ltr ? width + 60 * k : -60 * k, y: y1 };
			const at = (u: number) => ({ x: lerp(p0.x, p1.x, u), y: lerp(p0.y, p1.y, u) });
			if (!clear(samples(at, 24), size)) continue;
			const heading = Math.atan2(p1.y - p0.y, p1.x - p0.x) * DEG;
			const turn = rand() * 360;
			const flip = kind === 'rocket' && !ltr ? -1 : 1;
			return {
				pose(t) {
					const u = clamp01(t / duration);
					const p = at(u);
					// The satellite turns slowly as it drifts; the rocket points where it goes.
					const angle = kind === 'satellite' ? turn + t * 9 : heading;
					const s = kind === 'satellite' ? k * 0.9 : k;
					// A rocket heading left is mirrored rather than upside down, so its shading stays underneath.
					return { ...p, angle, sx: s, sy: s * flip, opacity: fade(u, 0.03, 0.03) };
				},
			};
		}
		return null;
	}

	/** The narrower gap beside the page's text, px (inner pages; measured only when an event starts). */
	function sideMargin(): number {
		const blocks = document.querySelectorAll(COLUMN_BLOCKS);
		let left = width;
		let right = 0;
		for (let i = 0; i < Math.min(blocks.length, COLUMN_SAMPLE); i++) {
			const r = blocks[i].getBoundingClientRect();
			if (!r.width) continue;
			left = Math.min(left, r.left);
			right = Math.max(right, r.right);
		}
		return right > left ? Math.min(left, width - right) : 0;
	}

	function plan(event: AmbientEvent): Flight | null {
		const rand = seeded(event.seed);
		switch (event.kind) {
			case 'shootingStar':
				return shootingStar(rand);
			case 'comet':
				return comet(rand);
			case 'ufo':
				return ufo(rand);
			case 'satellite':
			case 'rocket':
				return crossing(rand, event.kind);
		}
	}

	// ---- Drawing ----
	function begin(event: AmbientEvent): Live {
		const flight = plan(event);
		const box = boxes.get(event.kind);
		if (!flight || !box) return { event, g: null, inner: null, flight: null, last: null };
		const g = document.createElementNS(SVG_NS, 'g');
		const inner = document.createElementNS(SVG_NS, 'g');
		const use = document.createElementNS(SVG_NS, 'use');
		use.setAttribute('href', `#${SYMBOL[event.kind]}`);
		const [x, y, w, h] = box;
		use.setAttribute('x', x);
		use.setAttribute('y', y);
		use.setAttribute('width', w);
		use.setAttribute('height', h);
		g.style.opacity = '0';
		inner.append(use);
		g.append(inner);
		stage.append(g);
		return { event, g, inner, flight, last: null };
	}

	function draw(live: Live) {
		if (!live.g || !live.flight || !live.inner) return;
		const p = live.flight.pose(now - live.event.start);
		live.last = p;
		live.g.style.transform = `translate(${r2(p.x)}px, ${r2(p.y)}px) rotate(${r2(p.angle)}deg) scale(${r2(p.sx * 1000) / 1000}, ${r2(p.sy * 1000) / 1000})`;
		live.g.style.opacity = String(r2(p.opacity));
		if (p.spin !== undefined) live.inner.style.transform = `rotate(${r2(p.spin)}deg)`;
	}

	function end(live: Live) {
		live.g?.remove();
	}

	function clearAll() {
		for (const live of lives.values()) end(live);
		lives.clear();
		// Start afresh when things resume: no burst of events that were due meanwhile.
		scheduler = null;
	}

	/** One step: returns whether anything is showing. `slept`: woken by `sleep`, after a gap it chose. */
	function tick(nowMs: number, slept = false): boolean {
		if (!motion || !visible) return false;
		now = nowMs / 1000;
		scheduler ??= createScheduler({ rng: Math.random, kinds, maxActive, gap: full ? undefined : CALM_GAP });
		const events = scheduler.tick(now, slept);
		for (const event of events) {
			let live = lives.get(event.id);
			if (!live) {
				live = begin(event);
				lives.set(event.id, live);
			}
			draw(live);
		}
		if (lives.size > events.length) {
			for (const [id, live] of lives) {
				if (events.some((e) => e.id === id)) continue;
				end(live);
				lives.delete(id);
			}
		}
		return events.length > 0;
	}

	// ---- Driving ----
	let unsubscribe: (() => void) | null = null;
	let raf = 0;
	let timer = 0;

	function stopOwnLoop() {
		if (raf) cancelAnimationFrame(raf);
		clearTimeout(timer);
		raf = 0;
		timer = 0;
	}
	function frame(ts: number, slept = false) {
		raf = 0;
		if (tick(ts, slept)) raf = requestAnimationFrame((next) => frame(next));
		else sleep();
	}
	/** Sleep until the next event is due (at once if there is no schedule yet), then run frames while it shows. */
	function sleep() {
		if (timer || raf || !motion || !visible) return;
		const due = scheduler ? scheduler.nextAt() * 1000 - performance.now() : 0;
		timer = window.setTimeout(
			() => {
				timer = 0;
				frame(performance.now(), true);
			},
			Math.max(0, due),
		);
	}

	if (opts.frames) {
		unsubscribe = opts.frames((ts) => {
			if (ts === null) clearAll();
			else tick(ts);
		});
	} else {
		sleep();
	}

	function update() {
		const running = motion && visible;
		if (!running) {
			stopOwnLoop();
			clearAll();
		} else if (!opts.frames) {
			sleep();
		}
	}

	const events = new AbortController();
	const offMotion = onMotionChange((allowed) => {
		motion = allowed;
		update();
	});
	document.addEventListener(
		'visibilitychange',
		() => {
			visible = document.visibilityState !== 'hidden';
			update();
		},
		{ signal: events.signal },
	);
	window.addEventListener('resize', measure, { passive: true, signal: events.signal });

	// The layer is behind the page and takes no pointer; a click that reaches the empty sky on the
	// spot where a UFO is reaches the UFO. Links and buttons keep their clicks; nothing gets focus.
	if (full) {
		window.addEventListener(
			'click',
			(e) => {
				if (!motion || (e.target as Element | null)?.closest?.('a, button, [data-body]')) return;
				for (const live of lives.values()) {
					if (live.event.kind !== 'ufo' || !live.last || !live.flight?.flee || live.last.opacity === 0) continue;
					if (Math.hypot(e.clientX - live.last.x, e.clientY - live.last.y) > UFO_HIT * k) continue;
					live.flight.flee(now - live.event.start);
					break;
				}
			},
			{ signal: events.signal },
		);
	}

	return () => {
		events.abort();
		offMotion();
		unsubscribe?.();
		stopOwnLoop();
		clearAll();
	};
}
