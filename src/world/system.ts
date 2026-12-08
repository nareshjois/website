import { LIGHT_ANGLE } from './shade';
import { LAST_BODY_KEY, type Moon, SECTIONS, SUN, SUN_SIZE } from '../sections';
import { BELT_LAYERS, beltAngle, LINK_ROCKS } from './belt';
import * as F from './formation';
import {
	clampDt,
	clampTilt,
	isClick,
	layoutFor,
	moonDirection,
	moonHitScale,
	moonReach,
	moonZ,
	type Orbit,
	orbitAt,
	planeTransform,
	project,
	ringFor,
	rotToFront,
	stepInertia,
	trueAnomaly,
	type View,
	Z_SPAN,
	Z_SUN,
} from './orbit';
import { motionAllowed, onMotionChange } from './motion-pref';

/**
 * sessionStorage: set once the visitor has seen the system this session, so the entrance plays
 * only on the first arrival. World.astro's inline script reads it (and LAST_BODY_KEY) by name.
 */
export const ENTERED_KEY = 'world:entered';
/** Set on <html> before first paint by World.astro's inline script when the entrance should play. */
const ENTRANCE_ATTR = 'data-entrance';

/** Just under the CSS fallback delay (SolarSystem.astro): after it the settled system is already showing. */
const ENTRANCE_TOO_LATE_MS = 2800;
/** With no frame moving the entrance on for this long, it ends (system.ts guardEntrance). */
const ENTRANCE_STALL_MS = 2500;
/** The CSS fallback's fade (SolarSystem.astro), left to finish if the script is late. */
const FALLBACK_ANIMATIONS = ['entrance-fallback'];
/** The entrance's dust, gathering specks and the sun's flash: their colours (from the sky's palette). */
const SPECK_COLORS = ['#ece8ff', '#c9bfff', '#9ce5ff', '#ffc4ec', '#ffe6a8'];

const TAU = Math.PI * 2;
const mod = (n: number, m: number) => ((n % m) + m) % m;
const { clamp01 } = F;
const lerp = (a: number, b: number, u: number) => a * (1 - u) + b * u;

/** Radians of spin per px of horizontal drag. */
const DRAG_SPIN = 0.006;
/** Tilt change per px of vertical drag. */
const DRAG_TILT = 0.002;
/** Speed factor while a body is hovered or focused. */
const HOVER_SPEED = 0.08;
const HOVER_SCALE = 1.2;
/** Largest view-centre offset from the pointer, px. */
const PARALLAX_X = 8;
const PARALLAX_Y = 5;
/** stepInertia decays velocity once per 60 Hz step; velocity is in radians per step. */
const STEP = 1 / 60;
/** Cap on release velocity so even a hard flick coasts under two radians: the system feels heavy. */
const MAX_VELOCITY = 0.1;
/** A release this long after the last movement does not coast. */
const RELEASE_HOLD_MS = 90;
/** Labels keep this far inside the system's edges, px. */
const LABEL_PAD = 6;
/** A name's gap below its body (SolarSystem.astro), px; and how far apart two names must be before a hidden one shows again. */
const LABEL_DROP = 6.4;
const LABEL_SPARE = 6;
/** Smallest moon drawn, px across (SolarSystem.astro). */
const MOON_MIN = 8;
/** The Latest panel (Latest.astro) rises this far (px) into place over the entrance's last LATEST_IN seconds. */
const LATEST_RISE = 8;
const LATEST_IN = 0.6;
/** Smallest linked belt rock drawn, px across (SolarSystem.astro). */
const ROCK_MIN = 9;

/* Easing rates, per second: higher is snappier. */
const EASE_SLOW_DOWN = 3.2;
const EASE_SPEED_UP = 1.4;
const EASE_HOVER = 11;
const EASE_DRAG = 20;
const EASE_TILT = 14;
const EASE_PARALLAX = 3;

function markEntered() {
	try {
		sessionStorage.setItem(ENTERED_KEY, '1');
	} catch {
		// storage unavailable: the entrance can play once per page load, never more
	}
}

function takeLastBody(): string | null {
	try {
		const id = sessionStorage.getItem(LAST_BODY_KEY);
		sessionStorage.removeItem(LAST_BODY_KEY);
		return id;
	} catch {
		return null;
	}
}

/** Frame-rate independent exponential approach. */
function approach(current: number, target: number, rate: number, dt: number): number {
	return current + (target - current) * (1 - Math.exp(-rate * dt));
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Where the sun and planets are drawn this frame, in viewport px, with their drawn radius:
 * what the ambient stage (ambient-stage.ts) needs to keep its visitors clear of them.
 */
export interface SystemScene {
	sun: { x: number; y: number };
	/** The sun and every planet (the belt's named asteroid among them). */
	bodies: { x: number; y: number; r: number }[];
	/** R, px (the outermost orbit's reach), and the orbit plane's tilt, this frame. */
	R: number;
	tilt: number;
}

interface Box {
	x0: number;
	x1: number;
	y0: number;
	y1: number;
}

/** Do the boxes overlap, or come within `spare` px? */
function overlaps(m: Box, n: Box, spare: number): boolean {
	return m.x0 - spare < n.x1 && n.x0 - spare < m.x1 && m.y0 - spare < n.y1 && n.y0 - spare < m.y1;
}

interface Body {
	el: HTMLElement;
	/** This body in the scene, updated by render. */
	at: { x: number; y: number; r: number };
	label: HTMLElement | null;
	text: HTMLElement | null;
	/** Planet shading, turned so the lit side faces the sun. */
	shades: SVGElement[];
	/** A rock is one of the belt's few linked rocks: it goes round like a planet, named like a moon. */
	kind: 'sun' | 'planet' | 'moon' | 'rock';
	/** Planets (and the belt's named asteroid) and rocks only. */
	orbit: Orbit | null;
	/** Moons only: the moon's orbit and the planet it circles; its hit area, full diameter px (unscaled) and last scale. */
	moon: (Moon & { of: Body }) | null;
	hit: HTMLElement | null;
	hitD: number;
	hs: number;
	size: number;
	/** Base diameter in px at the default layout. */
	d0: number;
	/** A planet's or the sun's hit pad across (its ::before), px before scaling. */
	padD: number;
	/** This frame: centre (px in the system), scale from depth alone and from depth and hover, and opacity from depth. */
	fx: number;
	fy: number;
	fDepth: number;
	fScale: number;
	fOpacity: number;
	labelHalf: number;
	labelH: number;
	/** This frame's name and disc boxes, px in the system, for keeping names clear; and whether the name is hidden. */
	name: Box;
	disc: Box;
	nameHidden: boolean;
	hover: number;
	// Last written values, so styles are only touched when they change.
	tx: number;
	ty: number;
	s: number;
	z: number;
	o: number;
	ls: number;
	lx: number;
	ly: number;
	/** Shade rotation, whole degrees. */
	sr: number;
}

/**
 * A speck of the entrance: dust spiralling in to the centre (in the orbit plane, from `r0` at
 * angle `a0`, turning `sweep`), or one of a few gathering on a planet as it forms (from `dx`,
 * `dy` px off it). Times in seconds from the start of the entrance.
 */
interface Speck {
	el: HTMLElement;
	body: Body | null;
	r0: number;
	a0: number;
	sweep: number;
	dx: number;
	dy: number;
	start: number;
	span: number;
	size: number;
	/** Last written transform, opacity and stacking. */
	tf: string;
	o: number;
	z: number;
}

/** The entrance (src/world/formation.ts): factors on the running system, all 1 by its end. */
interface Entrance {
	time: number;
	length: number;
	/** When each body pops in (the sun: when it ignites). */
	at: Map<Body, number>;
	/** Each ring's start, and where on its path (0 to 1) its planet is when the ring closes. */
	ringAt: number[];
	ringFrom: number[];
	beltAt: number;
	specks: Speck[];
	flare: HTMLElement | null;
	/** Bodies that cannot be pressed yet: not shown. */
	hidden: Set<Body>;
}

/**
 * `onFrame` runs after each frame of the orbit loop has been drawn (never during the entrance), and
 * with `null` when the loop pauses (tab hidden, system off-screen, animations off, cleanup).
 */
export function mountSystem(root: HTMLElement, onFrame?: (now: number | null, scene: SystemScene) => void): () => void {
	const events = new AbortController();
	const on = { signal: events.signal } as const;

	// Everything this function writes, so cleanup can hand back the no-JavaScript arrangement.
	const saved: Array<[Element, string, string | null]> = [];
	const save = (el: Element, attr: string) => saved.push([el, attr, el.getAttribute(attr)]);

	const svgs = Array.from(root.querySelectorAll<SVGSVGElement>('[data-rings]'));
	const beltSvgs = svgs.filter((svg) => svg.hasAttribute('data-belt'));
	// Each clip keeps the near half (below the sun's centre) or, for the belt's far half, the far half.
	const clips = Array.from(root.querySelectorAll<SVGRectElement>('[data-ring-clip]'));
	// The belt has no ring.
	const ringed = SECTIONS.filter((s) => !s.belt);
	const rings = ringed.map((s) => root.querySelector<SVGEllipseElement>(`[data-ring="${s.id}"]`));
	/** The belt's layers (SolarSystem.astro), each turned as one; and the transform each last had. */
	const beltLayers = Array.from(root.querySelectorAll<SVGGElement>('[data-belt-layer]'));
	const beltDrawn = beltLayers.map(() => '');

	const bodies: Body[] = [];
	/** Each linked rock's belt layer. */
	const rockLayer = new Map<Body, number>();
	const byElement = new Map<Element, Body>();
	function addBody(el: HTMLElement, kind: Body['kind'], orbit: Orbit | null, moon: Body['moon'], size: number) {
		const label = el.querySelector<HTMLElement>('[data-label]');
		const body: Body = {
			el,
			at: { x: 0, y: 0, r: 0 },
			label,
			text: label?.firstElementChild instanceof HTMLElement ? label.firstElementChild : null,
			shades: Array.from(el.querySelectorAll<SVGElement>('[data-shade]')),
			kind,
			orbit,
			moon,
			hit: el.querySelector<HTMLElement>('[data-moon-hit], [data-rock-hit]'),
			hitD: 0,
			padD: 0,
			hs: NaN,
			size,
			d0: 0,
			fx: 0,
			fy: 0,
			fDepth: 1,
			fScale: 1,
			fOpacity: 1,
			labelHalf: 0,
			labelH: 0,
			name: { x0: 0, x1: 0, y0: 0, y1: 0 },
			disc: { x0: 0, x1: 0, y0: 0, y1: 0 },
			nameHidden: false,
			hover: 1,
			tx: NaN,
			ty: NaN,
			s: NaN,
			z: NaN,
			o: NaN,
			ls: NaN,
			lx: NaN,
			ly: NaN,
			sr: NaN,
		};
		bodies.push(body);
		byElement.set(el, body);
	}
	root.querySelectorAll<HTMLElement>('[data-body]').forEach((el) => {
		const id = el.dataset.body;
		const section = SECTIONS.find((s) => s.id === id);
		if (section) addBody(el, 'planet', section.orbit, null, section.orbit.size);
		else if (id === SUN.id) addBody(el, 'sun', null, null, SUN_SIZE);
	});
	// Moons come after every planet, so each frame places a moon after its planet.
	const moonCount = new Map<string, number>();
	root.querySelectorAll<HTMLElement>('[data-moon]').forEach((el) => {
		const id = el.dataset.moon ?? '';
		const i = moonCount.get(id) ?? 0;
		moonCount.set(id, i + 1);
		const spec = SECTIONS.find((s) => s.id === id)?.moons[i];
		const of = bodies.find((b) => b.kind === 'planet' && b.el.dataset.body === id);
		if (spec && of) addBody(el, 'moon', null, { ...spec, of }, spec.size);
	});
	// The belt's linked rocks: each goes round with its layer, on a circle in the orbit plane.
	root.querySelectorAll<HTMLElement>('[data-rock]').forEach((el) => {
		const spec = LINK_ROCKS[Number(el.dataset.rock)];
		if (!spec) return;
		const orbit: Orbit = { a: spec.r, e: 0, w: spec.angle, speed: BELT_LAYERS[spec.layer].speed, phase: 0 };
		addBody(el, 'rock', orbit, null, spec.size);
		rockLayer.set(bodies[bodies.length - 1], spec.layer);
	});

	for (const b of bodies) {
		save(b.el, 'style');
		if (b.label) save(b.label, 'style');
		if (b.text) save(b.text, 'style');
		if (b.hit) save(b.hit, 'style');
		for (const shade of b.shades) save(shade, 'style');
	}
	for (const svg of svgs) {
		save(svg, 'viewBox');
		save(svg, 'style');
	}
	for (const ring of rings) {
		if (!ring) continue;
		for (const attr of ['rx', 'ry', 'transform']) save(ring, attr);
	}
	for (const layer of beltLayers) for (const attr of ['transform', 'style']) save(layer, attr);
	for (const ring of rings) if (ring) for (const attr of ['style', 'pathLength']) save(ring, attr);
	for (const clip of clips) for (const attr of ['y', 'width', 'height']) save(clip, attr);
	save(root, 'style');
	const scene: SystemScene = {
		sun: bodies.find((b) => b.kind === 'sun')?.at ?? { x: 0, y: 0 },
		bodies: bodies.filter((b) => b.kind === 'sun' || b.kind === 'planet').map((b) => b.at),
		R: 0,
		tilt: 0,
	};
	// The system's place in the viewport, for the scene: measured with the layout, not per frame.
	let rootX = 0;
	let rootY = 0;
	function measureOffset() {
		const r = root.getBoundingClientRect();
		rootX = r.left;
		rootY = r.top;
	}

	// The sky is a sibling of the system, so its pointer offsets (px) are set on its layers directly.
	const skyLayers = Array.from(document.querySelectorAll<HTMLElement>('[data-sky] .sky-layer'));

	// ---- State ----
	let width = 0;
	let height = 0;
	let baseCx = 0;
	let baseCy = 0;
	/** Diameter reference: R at the default tilt. Bodies are sized to it and scaled by R / R0. */
	let R0 = 1;
	const view: View = { cx: 0, cy: 0, tilt: 0, R: 0 };
	let tilt = 0;
	let tiltTarget = 0;
	let userTilted = false;
	let ringTilt = NaN;
	let ringR = NaN;
	let ringRot = NaN;
	let ox = 0;
	let oy = 0;
	let svgOx = NaN;
	let svgOy = NaN;
	let pxTarget = 0;
	let pyTarget = 0;

	let t = 0;
	let rot = 0;
	const lastId = takeLastBody();
	const front = bodies.find((b) => b.orbit && b.el.dataset.body === lastId);
	if (front?.orbit) rot = rotToFront(front.orbit, t);
	let rotTarget = 0;
	let velocity = 0;
	let inertiaAcc = 0;
	let speedFactor = 1;

	// Entrance
	const html = document.documentElement;
	const entranceWanted = html.hasAttribute(ENTRANCE_ATTR);
	let entrance: Entrance | null = null;

	let hovered: Body | null = null;
	let focused: Body | null = null;
	/** Lit from the Latest panel (Latest.astro): a looked-at row's planet, and its moon (or belt rock) if one links to the post. */
	let lit: Body[] = [];
	const isLit = (b: Body) => lit.includes(b);
	/** Grown as when looked at: hovered, focused, or lit from the panel (lit bodies only while things may move). */
	const grows = (b: Body) => b === hovered || b === focused || (motion && isLit(b));

	let motion = motionAllowed();
	// Only a visit with motion on counts as having seen the entrance: with it off, it still plays on a later visit.
	if (motion) markEntered();
	let pageVisible = document.visibilityState !== 'hidden';
	let onScreen = true;
	let raf = 0;
	let last: number | null = null;

	// Pointer drag
	let pointerId: number | null = null;
	let dragging = false;
	let startX = 0;
	let startY = 0;
	let lastX = 0;
	let lastY = 0;
	let lastMoveTime = 0;
	let moved = 0;
	let velEstimate = 0;
	let suppressClick = false;
	let clearSuppress = 0;

	// ---- Layout ----
	function layout() {
		width = root.clientWidth;
		height = root.clientHeight;
		if (!width || !height) return;
		measureOffset();
		const base = layoutFor(width, height);
		baseCx = base.cx;
		baseCy = base.cy;
		R0 = base.R;
		if (!userTilted) tilt = tiltTarget = base.tilt;
		for (const b of bodies) {
			b.d0 = b.kind === 'moon' ? Math.max(MOON_MIN, b.size * R0) : b.kind === 'rock' ? Math.max(ROCK_MIN, b.size * R0) : b.size * R0;
			b.el.style.setProperty('--d', `${round2(b.d0)}px`);
			b.tx = NaN;
		}
		for (const svg of svgs) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
		for (const clip of clips) {
			const far = clip.dataset.ringClip === 'back';
			clip.setAttribute('y', far ? '0' : String(round2(baseCy)));
			clip.setAttribute('width', String(width));
			clip.setAttribute('height', String(round2(far ? baseCy : height)));
		}
		ringTilt = NaN;
		sizeFlare(entrance?.flare);
		measureLabels();
		render();
	}

	function measureLabels() {
		for (const b of bodies) {
			b.labelHalf = b.text ? b.text.offsetWidth / 2 : 0;
			b.labelH = b.text ? b.text.offsetHeight : 0;
			b.hitD = b.hit ? b.hit.offsetWidth : 0;
			b.padD = b.kind === 'planet' || b.kind === 'sun' ? parseFloat(getComputedStyle(b.el, '::before').width) || b.d0 : 0;
			b.hs = NaN;
			b.lx = NaN;
		}
	}

	// ---- Rendering: transform and opacity only, written when they change ----
	/** Where a planet on this orbit is drawn now. */
	function place(orbit: Orbit) {
		const at = orbitAt(orbit, t, rot);
		return project(at.angle, at.r, view);
	}

	/**
	 * A linked rock inside a planet's (or the sun's) big hit pad would lose every press to it: it
	 * comes above that body, its own hit area trimmed to stop at the body's drawn disc (as a moon's
	 * is), so the rock takes presses on itself and just round it, and the body still on its disc.
	 * Planets and the sun are placed before the rocks each frame. Returns the rock's stacking.
	 */
	function rockOverPads(rock: Body, x: number, y: number, s: number, z: number): number {
		let hs = 1;
		const rockR = (rock.d0 * s) / 2;
		const rockPad = (rock.hitD * s) / 2;
		for (const big of bodies) {
			if (big.kind !== 'planet' && big.kind !== 'sun') continue;
			const dist = Math.hypot(x - big.fx, y - big.fy);
			if (dist >= (big.padD * big.fScale) / 2 + rockPad) continue;
			z = Math.max(z, (big.z || Z_SUN) + 1);
			hs = Math.min(hs, moonHitScale(dist, (big.d0 * big.fScale) / 2, rockR, rockPad));
		}
		hs = round2(hs);
		if (rock.hit && hs !== rock.hs) {
			rock.hit.style.transform = `translate(-50%, -50%) scale(${hs})`;
			rock.hs = hs;
		}
		return z;
	}

	function render() {
		if (!width || !height) return;
		const R = tilt === ringTilt ? ringR : layoutFor(width, height, tilt).R;
		view.cx = baseCx + ox;
		view.cy = baseCy + oy;
		view.tilt = tilt;
		view.R = R;
		scene.R = R;
		scene.tilt = tilt;
		const k = R / R0;

		for (const b of bodies) {
			let x = view.cx;
			let y = view.cy;
			let s = k * b.hover;
			let z = Z_SUN;
			let o = 1;
			if (b.orbit) {
				let p: ReturnType<typeof project>;
				if (entrance && b.kind === 'rock') {
					// Riding its layer's sweep in.
					const at = orbitAt(b.orbit, t, rot);
					p = project(at.angle - F.BELT_SWEEP * (1 - F.easeOutCubic(beltShown(rockLayer.get(b) ?? 0))), at.r, view);
				} else p = place(b.orbit);
				x = p.x;
				y = p.y;
				s *= p.scale;
				z = p.z;
				o = p.opacity;
				b.fDepth = k * p.scale;
				b.fOpacity = o;
				if (entrance) {
					// Popping in, with a little overshoot, once its ring has closed (or the belt has come).
					const shown = F.pop(entrance.time, entrance.at.get(b) ?? 0);
					s *= shown.scale;
					o *= shown.opacity;
				}
				// A linked rock looked at comes to the top so its name (its post's title) can be read.
				if (b.kind === 'rock' && (b === hovered || b === focused || isLit(b))) z = Z_SUN + Z_SPAN + 1;
				// Lit from the Latest panel, a planet comes out from behind the sun (its moon above it).
				else if (b.kind === 'planet' && isLit(b)) z = Z_SUN + Z_SPAN;
				else if (b.kind === 'rock') z = rockOverPads(b, x, y, k * b.hover * p.scale * (entrance ? F.pop(entrance.time, entrance.at.get(b) ?? 0).scale : 1), z);
			} else if (b.moon) {
				// Round its planet as the planet is drawn this frame, and at its depth; fading in after the entrance.
				const of = b.moon.of;
				// Turned as the rings and planets are. In the entrance it spins out from its planet a beat after it forms.
				const out = entrance ? F.progress(entrance.time, (entrance.at.get(of) ?? 0) + F.MOON_DELAY, F.MOON_FOR) : 1;
				const m = moonDirection(b.moon, t, rot - F.MOON_SPIN * (1 - F.easeOutCubic(out)), view.tilt);
				const planetD = of.d0 * of.fScale;
				const reach = moonReach(b.moon.dist, planetD) * F.easeOutCubic(out);
				x = of.fx + m.ux * reach;
				y = of.fy + m.uy * reach;
				s = b.hover * of.fDepth * (entrance ? Math.max(0, F.easeOutBack(out)) : 1);
				if (b.hit) {
					// Trim the hit area so it never reaches over the planet's disc.
					const hs = round2(moonHitScale(Math.hypot(m.ux, m.uy) * reach, planetD / 2, (b.d0 * s) / 2, (b.hitD * s) / 2));
					if (hs !== b.hs) {
						b.hit.style.transform = `translate(-50%, -50%) scale(${hs})`;
						b.hs = hs;
					}
				}
				// Looked at, it comes to the top so its name (its post's title) can be read.
				z = b === hovered || b === focused || isLit(b) ? Z_SUN + Z_SPAN + 1 : moonZ(of.z, m.front);
				o = of.fOpacity * clamp01(out / 0.3);
			} else if (entrance) {
				// The sun ignites: it swells past its size and settles.
				const u = F.progress(entrance.time, F.SUN_AT, F.SUN_FOR);
				s *= lerp(0.15, 1, Math.max(0, F.easeOutBack(u, 2.4)));
				o = clamp01(u / 0.2);
			}
			b.fx = x;
			b.fy = y;
			b.fScale = s;
			if (b.kind !== 'sun') {
				// Turn the shading so the lit side faces the sun.
				const toSun = (Math.atan2(view.cy - y, view.cx - x) * 180) / Math.PI;
				const sr = Math.round(toSun - LIGHT_ANGLE);
				if (sr !== b.sr) {
					for (const shade of b.shades) shade.style.transform = `rotate(${sr}deg)`;
					b.sr = sr;
				}
			}
			b.at.x = rootX + x;
			b.at.y = rootY + y;
			b.at.r = (b.d0 * s) / 2;
			const half = b.d0 / 2;
			const tx = round2(x - half);
			const ty = round2(y - half);
			const sc = round4(s);
			if (tx !== b.tx || ty !== b.ty || sc !== b.s) {
				b.el.style.transform = `translate(${tx}px, ${ty}px) scale(${sc})`;
				b.tx = tx;
				b.ty = ty;
				b.s = sc;
			}
			if (z !== b.z) {
				b.el.style.zIndex = String(z);
				b.z = z;
			}
			const op = Math.round(o * 100) / 100;
			if (op !== b.o) {
				b.el.style.opacity = String(op);
				b.o = op;
			}
			const drawn = (b.d0 * sc) / 2;
			b.disc.x0 = x - drawn;
			b.disc.x1 = x + drawn;
			b.disc.y0 = y - drawn;
			b.disc.y1 = y + drawn;
			if (b.label && entrance && b.kind === 'planet') {
				const at = (entrance.at.get(b) ?? 0) + F.LABEL_DELAY;
				b.label.style.opacity = String(round2(F.progress(entrance.time, at, F.LABEL_FOR)));
			}
			if (b.label) {
				// Keep the name its normal size and inside the system's edges.
				const min = LABEL_PAD + b.labelHalf;
				const max = width - LABEL_PAD - b.labelHalf;
				const lx = round2(min > max ? width / 2 - x : Math.min(max, Math.max(min, x)) - x);
				// A moon's name that would run off the bottom goes above it instead.
				const below = b.disc.y1 + LABEL_DROP;
				const ly = (b.kind === 'moon' || b.kind === 'rock') && below + b.labelH > height - LABEL_PAD ? round2(b.disc.y0 - LABEL_DROP - b.labelH - below) : 0;
				if (sc !== b.ls || lx !== b.lx || ly !== b.ly) {
					b.label.style.transform = `scale(${round4(1 / sc)}) translate(${lx}px, ${ly}px)`;
					b.ls = sc;
					b.lx = lx;
					b.ly = ly;
				}
				const cx = x + lx;
				b.name.x0 = cx - b.labelHalf;
				b.name.x1 = cx + b.labelHalf;
				b.name.y0 = below + ly;
				b.name.y1 = below + ly + b.labelH;
			}
		}
		separateNames();

		// The rings turn with the system, round the sun's resting place: the SVGs carry the parallax.
		const ringTurn = rot;
		if (tilt !== ringTilt || R !== ringR || ringTurn !== ringRot) {
			const ringView = { cx: baseCx, cy: baseCy, tilt: tilt, R };
			for (let i = 0; i < rings.length; i++) {
				const ring = ringFor(ringed[i].orbit, ringView, ringTurn);
				rings[i]?.setAttribute('rx', String(ring.rx));
				rings[i]?.setAttribute('ry', String(ring.ry));
				rings[i]?.setAttribute('transform', ring.transform);
			}
			// The belt's rock strokes (SolarSystem.astro) grow and shrink with the drawn R, as the planets do.
			if (R !== ringR) for (const svg of beltSvgs) svg.style.setProperty('--belt-k', String(round4(R / R0)));
			ringTilt = tilt;
			ringR = R;
			ringRot = ringTurn;
		}
		// The belt goes round slowly, each layer at its own pace, turned and tipped as the rings are.
		const beltView = { cx: baseCx, cy: baseCy, tilt: tilt, R };
		for (let i = 0; i < beltLayers.length; i++) {
			// In the entrance each layer sweeps in from behind its place.
			const sweep = entrance ? F.BELT_SWEEP * (1 - F.easeOutCubic(beltShown(i))) : 0;
			const transform = planeTransform(beltView, beltAngle(i, t, ringTurn) - sweep);
			if (transform !== beltDrawn[i]) {
				beltLayers[i].setAttribute('transform', transform);
				beltDrawn[i] = transform;
			}
		}

		if (entrance) renderEntrance(entrance);

		const sx = round2(ox);
		const sy = round2(oy);
		if (sx !== svgOx || sy !== svgOy) {
			for (const svg of svgs) svg.style.transform = `translate(${sx}px, ${sy}px)`;
			// The sky behind shifts the same way, less for each farther layer (Sky.astro).
			for (const layer of skyLayers) {
				layer.style.setProperty('--px', String(sx));
				layer.style.setProperty('--py', String(sy));
			}
			svgOx = sx;
			svgOy = sy;
		}
	}

	/**
	 * A planet's name that a nearer planet or name (or a looked-at moon's name) would cover fades
	 * out (CSS) until it is clear again, unless its planet is hovered or focused. Only the names'
	 * opacity changes.
	 */
	function separateNames() {
		if (entrance) return;
		const lookedAt = (b: Body) => b === hovered || b === focused;
		for (let i = 0; i < bodies.length; i++) {
			const b = bodies[i];
			// A moon's or rock's name shows only while it is looked at, and then nothing hides it.
			if (!b.text || b.kind === 'moon' || b.kind === 'rock') continue;
			const spare = b.nameHidden ? LABEL_SPARE : 0;
			let hide = false;
			if (!lookedAt(b)) {
				for (let j = 0; j < bodies.length && !hide; j++) {
					const o = bodies[j];
					// Only what is drawn over this name: nearer (on a tie, later in the page), or looked at.
					const small = o.kind === 'moon' || o.kind === 'rock';
					if (o === b || (!lookedAt(o) && (small || o.z < b.z || (o.z === b.z && j < i)))) continue;
					// A moon or rock is too small to hide a name behind; only its own shown name can.
					hide = (!small && overlaps(b.name, o.disc, spare)) || (!!o.text && !o.nameHidden && overlaps(b.name, o.name, spare));
				}
			}
			if (hide !== b.nameHidden) {
				b.nameHidden = hide;
				b.text.style.opacity = hide ? '0' : '';
			}
		}
	}


	// ---- Entrance (src/world/formation.ts) ----
	/** The sun's flash across, before its own scale. */
	const flareD = () => SUN_SIZE * R0 * 1.6;
	function sizeFlare(flare: HTMLElement | null | undefined) {
		if (flare) flare.style.width = flare.style.height = `${round2(flareD())}px`;
	}
	/** How far belt layer `i` has come in, 0 to 1. */
	function beltShown(i: number): number {
		return entrance ? F.progress(entrance.time, entrance.beltAt + i * F.BELT_STAGGER, F.BELT_FOR) : 1;
	}

	function makeSpeck(body: Body | null, rand: () => number, fields: Omit<Speck, 'el' | 'body' | 'size' | 'tf' | 'o' | 'z'>): Speck {
		const el = document.createElement('span');
		el.setAttribute('aria-hidden', 'true');
		const size = (body ? 3 : 3.5) + rand() * 3;
		const color = SPECK_COLORS[Math.floor(rand() * SPECK_COLORS.length)];
		el.style.cssText = `position:absolute;left:0;top:0;width:${round2(size)}px;height:${round2(size)}px;border-radius:50%;background:${color};box-shadow:0 0 ${round2(size * 1.4)}px ${round2(size * 0.3)}px ${color};pointer-events:none;opacity:0;will-change:transform,opacity`;
		root.append(el);
		return { el, body, size, tf: '', o: 0, z: NaN, ...fields };
	}

	/** Plan the entrance: when each body appears, where each ring starts drawing, and the specks. */
	function planEntrance(): Entrance {
		const rand = Math.random;
		const at = new Map<Body, number>();
		const sun = bodies.find((b) => b.kind === 'sun');
		if (sun) at.set(sun, F.SUN_AT);
		// The rings, inner to outer; each planet pops in as its ring closes.
		const order = ringed.map((_, i) => i).sort((m, n) => ringed[m].orbit.a - ringed[n].orbit.a);
		const ringAt: number[] = [];
		const ringFrom: number[] = [];
		order.forEach((ringIndex, n) => {
			const section = ringed[ringIndex];
			const when = F.planetAt(n);
			ringAt[ringIndex] = F.ringStart(n);
			// Where its planet will be when the ring closes, as a fraction of the ring's path, which
			// starts at the orbit's nearest point and runs the way the planets go (by eccentric anomaly).
			const { e, phase, speed } = section.orbit;
			const nu = trueAnomaly(phase + speed * when, e);
			const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2));
			ringFrom[ringIndex] = mod(E / TAU, 1);
			const body = bodies.find((b) => b.kind === 'planet' && b.el.dataset.body === section.id);
			if (body) at.set(body, when);
		});
		const beltAt = F.beltAt(ringed.length);
		for (const b of bodies) {
			if (b.kind === 'planet' && !at.has(b)) at.set(b, beltAt + F.ASTEROID_AFTER);
			// A rock pops in once its layer has mostly come in (and it rides the rest of the layer's sweep).
			if (b.kind === 'rock') {
				const layerIn = beltAt + (rockLayer.get(b) ?? 0) * F.BELT_STAGGER + F.BELT_FOR * F.ROCK_LAYER_IN;
				at.set(b, Math.max(layerIn, beltAt + F.ROCK_AFTER) + Number(b.el.dataset.rock) * F.ROCK_STAGGER);
			}
		}
		const hidden = new Set(bodies);

		const specks: Speck[] = [];
		for (let i = 0; i < F.DUST_COUNT; i++) {
			const start = lerp(F.DUST_START[0], F.DUST_START[1], rand());
			specks.push(
				makeSpeck(null, rand, {
					r0: 0.5 + rand() * 0.55,
					a0: rand() * TAU,
					sweep: 2.2 + rand() * 1.6,
					dx: 0,
					dy: 0,
					start,
					span: lerp(F.DUST_FALL[0], F.DUST_FALL[1], rand()),
				}),
			);
		}
		for (const b of bodies) {
			if (b.kind !== 'planet') continue;
			const when = at.get(b) ?? 0;
			for (let q = 0; q < F.GATHER_SPECKS; q++) {
				const a = (q / F.GATHER_SPECKS) * TAU + rand() * 1.2;
				const dist = 1.5 + rand() * 0.9;
				specks.push(
					makeSpeck(b, rand, { r0: 0, a0: 0, sweep: 0, dx: Math.cos(a) * dist, dy: Math.sin(a) * dist * 0.8, start: when - F.GATHER_FOR, span: F.GATHER_FOR + 0.06 }),
				);
			}
		}

		// The sun's flash: a soft round light that spreads and fades as it ignites.
		const flare = document.createElement('span');
		flare.setAttribute('aria-hidden', 'true');
		flare.style.cssText = `position:absolute;left:0;top:0;border-radius:50%;pointer-events:none;opacity:0;z-index:${Z_SUN + 1};background:radial-gradient(circle, rgb(255 255 255 / 0.95) 0%, rgb(220 205 255 / 0.55) 30%, rgb(156 229 255 / 0.18) 55%, rgb(156 229 255 / 0) 70%);will-change:transform,opacity`;
		root.append(flare);
		sizeFlare(flare);

		// Not there to see yet: nothing to press, nor for a screen reader to follow.
		for (const b of bodies) {
			b.el.style.pointerEvents = 'none';
			b.el.inert = true;
		}
		for (const ring of rings) ring?.setAttribute('pathLength', '1');
		// The Latest panel waits for the end of the build-up.
		if (latest) {
			latest.style.opacity = '0';
			latest.inert = true;
		}
		const length = F.formationLength(ringed.length, beltLayers.length, root.querySelectorAll('[data-rock]').length);
		let end = length;
		for (const when of at.values()) end = Math.max(end, when + F.POP_FOR);
		return { time: 0, length: end, at, ringAt, ringFrom, beltAt, specks, flare, hidden };
	}

	/** The entrance's own drawing, after the bodies: specks, the flash, rings drawing, the belt. */
	function renderEntrance(e: Entrance) {
		const time = e.time;
		const k = view.R / R0;
		for (const sp of e.specks) {
			const u = F.progress(time, sp.start, sp.span);
			// Not started yet, or done: hidden, and nothing to write once it is.
			if ((u <= 0 || u >= 1) && sp.o === 0) continue;
			let x: number;
			let y: number;
			let z: number;
			if (!sp.body) {
				// Falling in faster and faster, and turning faster as it nears the centre.
				const r = lerp(sp.r0, 0.03, F.easeInQuad(u));
				const a = sp.a0 + sp.sweep * u ** 1.6;
				const p = project(a, r, view);
				x = p.x;
				y = p.y;
				z = p.z;
			} else {
				// Gathering on a forming planet, from about its own size away.
				const reach = sp.body.d0 * k * (1 - F.easeInQuad(u));
				x = sp.body.fx + sp.dx * reach;
				y = sp.body.fy + sp.dy * reach;
				z = (sp.body.z || Z_SUN) + 1;
			}
			const o = u <= 0 || u >= 1 ? 0 : round2(Math.min(1, u / 0.18, (1 - u) / 0.22) * 0.95);
			const tf = `translate(${round2(x - sp.size / 2)}px, ${round2(y - sp.size / 2)}px)`;
			if (tf !== sp.tf) sp.el.style.transform = sp.tf = tf;
			if (o !== sp.o) sp.el.style.opacity = String((sp.o = o));
			if (z !== sp.z) sp.el.style.zIndex = String((sp.z = z));
		}
		if (e.flare) {
			// A haze gathers where the dust falls, then flashes as the sun ignites and fades out.
			const gather = F.progress(time, 0.15, F.SUN_AT - 0.15);
			const u = F.progress(time, F.SUN_AT, F.FLARE_FOR);
			const d = flareD();
			const scale = u > 0 ? lerp(0.45, 2.1, F.easeOutCubic(u)) : lerp(0.9, 0.45, F.easeInQuad(gather));
			const o = u > 0 ? Math.max(0.3 * (1 - u / 0.08), Math.min(1, u / 0.08)) * (1 - u) ** 1.4 : 0.3 * gather;
			// Once it has faded, nothing more to write.
			if (o > 0 || e.flare.style.opacity !== '0') {
				e.flare.style.transform = `translate(${round2(view.cx - d / 2)}px, ${round2(view.cy - d / 2)}px) scale(${round4(scale)})`;
				e.flare.style.opacity = String(round2(o));
			}
		}
		// Each ring draws itself from its planet's place right round to it again (its path is 1 long).
		for (let i = 0; i < rings.length; i++) {
			const ring = rings[i];
			if (!ring) continue;
			const p = round4(F.easeInOutCubic(F.progress(time, e.ringAt[i] ?? 0, F.RING_FOR)));
			ring.style.strokeDasharray = `${p} ${round4(1 - p)}`;
			ring.style.strokeDashoffset = String(round4(-(e.ringFrom[i] ?? 0)));
		}
		for (let i = 0; i < beltLayers.length; i++) {
			beltLayers[i].style.opacity = String(round2(F.easeOutCubic(beltShown(i))));
		}
		// The Latest panel rises into place as the build-up ends.
		if (latest) {
			const u = F.easeOutCubic(F.progress(time, e.length - LATEST_IN, LATEST_IN));
			const o = String(round2(u));
			if (latest.style.opacity !== o) {
				latest.style.opacity = o;
				latest.style.transform = `translateY(${round2(LATEST_RISE * (1 - u))}px)`;
			}
			if (latest.inert && u > 0.5) latest.inert = false;
		}
		// A body can be pressed once it is there to see.
		for (const b of e.hidden) {
			if (time >= (e.at.get(b) ?? 0) + F.POP_FOR * 0.25 && (b.kind !== 'moon' || time >= (e.at.get(b.moon!.of) ?? 0) + F.MOON_DELAY)) {
				b.el.style.removeProperty('pointer-events');
				b.el.inert = false;
				e.hidden.delete(b);
			}
		}
	}

	/** Finish or skip the entrance: everything it changed is put back, and the loop simply runs on. */
	function endEntrance() {
		if (!entrance) return;
		const e = entrance;
		entrance = null;
		clearTimeout(entranceGuard);
		for (const sp of e.specks) sp.el.remove();
		e.flare?.remove();
		for (const ring of rings) {
			if (!ring) continue;
			ring.removeAttribute('pathLength');
			ring.style.removeProperty('stroke-dasharray');
			ring.style.removeProperty('stroke-dashoffset');
		}
		for (const layer of beltLayers) layer.style.removeProperty('opacity');
		if (latest) {
			latest.style.removeProperty('opacity');
			latest.style.removeProperty('transform');
			latest.inert = false;
		}
		for (const b of bodies) {
			b.el.style.removeProperty('pointer-events');
			b.el.inert = false;
			b.label?.style.removeProperty('opacity');
		}
		render();
		schedule();
	}

	/**
	 * A safety net: should the loop stall mid-entrance (a frame throws, or frames never come while
	 * the page says it is visible) for ENTRANCE_STALL_MS, the system still ends up shown and
	 * pressable. Frames that move the entrance on keep putting it off (frame()), so a slow device
	 * still sees the whole entrance; armed afresh whenever the page becomes visible again.
	 */
	let entranceGuard = 0;
	let guardArmedAt = 0;
	function guardEntrance() {
		clearTimeout(entranceGuard);
		if (!entrance || !pageVisible) return;
		guardArmedAt = performance.now();
		entranceGuard = window.setTimeout(endEntrance, ENTRANCE_STALL_MS);
	}

	// Any press or key skips the entrance to the settled, running system; the press itself goes on
	// to do its job (a planet already showing follows its link; one not shown yet takes no presses).
	window.addEventListener('pointerdown', () => endEntrance(), { capture: true, signal: events.signal });
	window.addEventListener('keydown', () => endEntrance(), { capture: true, signal: events.signal });

	// ---- Frame loop ----
	function active(): boolean {
		return hovered !== null || focused !== null || lit.length > 0;
	}

	function hoverSettled(): boolean {
		for (const b of bodies) {
			const target = grows(b) ? HOVER_SCALE : 1;
			if (b.hover !== target) return false;
		}
		return true;
	}

	function frame(now: number) {
		raf = 0;
		const dt = last === null ? 0 : clampDt((now - last) / 1000);
		last = now;

		if (entrance) {
			entrance.time += dt;
			// The safety net only catches a stalled loop: each frame that moves the entrance on (re-armed
			// at most every half second) puts it off again, however slow the device.
			if (dt > 0 && performance.now() - guardArmedAt > 500) guardEntrance();
			if (entrance.time >= entrance.length) endEntrance();
		}
		if (motion) {
			// Not slowed during the entrance: the rings drawing in are timed to meet their planets.
			const slow = active() && !entrance;
			speedFactor = approach(speedFactor, slow ? HOVER_SPEED : 1, slow ? EASE_SLOW_DOWN : EASE_SPEED_UP, dt);
			t += dt * speedFactor;

			if (dragging) {
				rot = approach(rot, rotTarget, EASE_DRAG, dt);
			} else if (velocity !== 0) {
				rot += velocity * dt * 60;
				inertiaAcc += dt;
				while (inertiaAcc >= STEP && velocity !== 0) {
					velocity = stepInertia(velocity);
					inertiaAcc -= STEP;
				}
			}

			tilt = Math.abs(tiltTarget - tilt) < 1e-4 ? tiltTarget : approach(tilt, tiltTarget, EASE_TILT, dt);
			ox = approach(ox, pxTarget * PARALLAX_X, EASE_PARALLAX, dt);
			oy = approach(oy, pyTarget * PARALLAX_Y, EASE_PARALLAX, dt);
		}

		for (const b of bodies) {
			const target = grows(b) ? HOVER_SCALE : 1;
			const next = approach(b.hover, target, EASE_HOVER, dt);
			b.hover = Math.abs(target - next) < 1e-3 ? target : next;
		}

		render();
		// The sky's visitors wait for the entrance to finish.
		if (motion && !entrance) onFrame?.(now, scene);
		if (motion || !hoverSettled()) schedule();
		else last = null;
	}

	function schedule() {
		if (raf || !pageVisible || !onScreen) return;
		raf = requestAnimationFrame(frame);
	}

	function pause() {
		if (raf) cancelAnimationFrame(raf);
		raf = 0;
		last = null;
		onFrame?.(null, scene);
	}

	// ---- Motion preference ----
	const offMotion = onMotionChange((allowed) => {
		motion = allowed;
		if (!allowed) endEntrance();
		if (allowed) {
			// Turned on while looking at the system: that is the arrival, so no entrance later.
			markEntered();
			schedule();
		} else {
			// Freeze where things are.
			endDrag(false);
			velocity = 0;
			pause();
			if (!hoverSettled()) schedule();
		}
	});

	// ---- Visibility ----
	document.addEventListener(
		'visibilitychange',
		() => {
			pageVisible = document.visibilityState !== 'hidden';
			if (pageVisible) schedule();
			else pause();
			guardEntrance();
		},
		on,
	);

	const io = new IntersectionObserver((entries) => {
		onScreen = entries[entries.length - 1].isIntersecting;
		if (onScreen) {
			if (motion || !hoverSettled()) schedule();
		} else {
			pause();
		}
	});
	io.observe(root);

	const ro = new ResizeObserver(() => layout());
	ro.observe(root);
	window.addEventListener('orientationchange', layout, on);
	window.addEventListener('scroll', measureOffset, { passive: true, signal: events.signal });
	document.fonts?.ready.then(() => {
		if (events.signal.aborted) return;
		measureLabels();
		render();
	});

	// ---- Hover and focus ----
	function setHover(next: Body | null) {
		if (hovered === next) return;
		hovered = next;
		schedule();
	}

	root.addEventListener(
		'pointerover',
		(e) => {
			if (e.pointerType === 'touch' || pointerId !== null) return;
			const el = (e.target as Element).closest('[data-body], [data-moon], [data-rock]');
			setHover(el ? (byElement.get(el) ?? null) : null);
		},
		on,
	);
	root.addEventListener(
		'pointerout',
		(e) => {
			if (e.pointerType === 'touch' || !hovered) return;
			const to = e.relatedTarget as Node | null;
			if (!to || !hovered.el.contains(to)) setHover(null);
		},
		on,
	);
	root.addEventListener(
		'focusin',
		(e) => {
			const el = (e.target as Element).closest('[data-body], [data-moon], [data-rock]');
			// Only keyboard focus: a mouse press also focuses a link, and that must not slow the system.
			focused = el && el.matches(':focus-visible') ? (byElement.get(el) ?? null) : null;
			schedule();
		},
		on,
	);
	root.addEventListener(
		'focusout',
		() => {
			focused = null;
			schedule();
		},
		on,
	);

	// ---- The Latest panel (Latest.astro) ----
	// A row hovered or keyboard-focused lights its post's planet and moon (or belt rock): the ring is
	// CSS (SolarSystem.astro, [data-lit]); the growing and slowing are this loop's, as for a hovered body.
	const latest = document.querySelector<HTMLElement>('[data-latest]');
	let latestHover: HTMLElement | null = null;
	let latestFocus: HTMLElement | null = null;
	function lightRow() {
		const row = latestHover ?? latestFocus;
		const next: Body[] = [];
		if (row) {
			const href = row.getAttribute('href');
			for (const b of bodies) {
				const own = b.kind === 'planet' ? b.el.dataset.body === row.dataset.section : (b.kind === 'moon' || b.kind === 'rock') && b.el.getAttribute('href') === href;
				if (own) next.push(b);
			}
		}
		if (next.length === lit.length && next.every(isLit)) return;
		for (const b of lit) {
			b.el.removeAttribute('data-lit');
			b.el.style.removeProperty('--lit');
		}
		for (const b of next) {
			b.el.setAttribute('data-lit', '');
			if (row?.dataset.color) b.el.style.setProperty('--lit', row.dataset.color);
		}
		lit = next;
		schedule();
	}
	const rowOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-latest-post]') : null);
	if (latest) {
		save(latest, 'style');
		latest.addEventListener(
			'pointerover',
			(e) => {
				if (e.pointerType === 'touch') return;
				latestHover = rowOf(e.target);
				lightRow();
			},
			on,
		);
		latest.addEventListener(
			'pointerout',
			(e) => {
				if (e.pointerType === 'touch' || !latestHover || latestHover.contains(e.relatedTarget as Node | null)) return;
				latestHover = null;
				lightRow();
			},
			on,
		);
		latest.addEventListener(
			'focusin',
			(e) => {
				// Only keyboard focus, as for the system's own bodies.
				const row = rowOf(e.target);
				latestFocus = row?.matches(':focus-visible') ? row : null;
				lightRow();
			},
			on,
		);
		latest.addEventListener(
			'focusout',
			() => {
				latestFocus = null;
				lightRow();
			},
			on,
		);
	}

	// ---- Parallax ----
	window.addEventListener(
		'pointermove',
		(e) => {
			if (e.pointerType === 'touch' || !width) return;
			pxTarget = Math.max(-1, Math.min(1, (e.clientX / window.innerWidth) * 2 - 1));
			pyTarget = Math.max(-1, Math.min(1, (e.clientY / window.innerHeight) * 2 - 1));
		},
		on,
	);
	document.documentElement.addEventListener(
		'pointerleave',
		() => {
			pxTarget = 0;
			pyTarget = 0;
		},
		on,
	);

	// ---- Drag ----
	root.addEventListener(
		'pointerdown',
		(e) => {
			if (!e.isPrimary || e.button !== 0) return;
			// A press that never saw its release (lost outside the window) must not wedge the drag.
			endDrag(false);
			// Touching the system stops a coast.
			velocity = 0;
			pointerId = e.pointerId;
			dragging = false;
			startX = lastX = e.clientX;
			startY = lastY = e.clientY;
			lastMoveTime = e.timeStamp;
			moved = 0;
			velEstimate = 0;
			suppressClick = false;
		},
		on,
	);

	root.addEventListener(
		'pointermove',
		(e) => {
			if (e.pointerId !== pointerId) return;
			const dx = e.clientX - lastX;
			const dy = e.clientY - lastY;
			lastX = e.clientX;
			lastY = e.clientY;
			moved += Math.hypot(dx, dy);
			if (!motion) return;

			if (!dragging) {
				if (isClick(moved)) return;
				dragging = true;
				root.setAttribute('data-dragging', '');
				try {
					root.setPointerCapture(e.pointerId);
				} catch {
					// pointer already gone
				}
				setHover(null);
				velocity = 0;
				rotTarget = rot;
				// Count the movement that crossed the click threshold.
				rotTarget += (e.clientX - startX - dx) * DRAG_SPIN;
				tiltTarget = clampTilt(tiltTarget + (e.clientY - startY - dy) * DRAG_TILT);
				userTilted = true;
				schedule();
			}

			const spin = dx * DRAG_SPIN;
			rotTarget += spin;
			if (dy) {
				tiltTarget = clampTilt(tiltTarget + dy * DRAG_TILT);
				userTilted = true;
			}
			const elapsed = e.timeStamp - lastMoveTime;
			lastMoveTime = e.timeStamp;
			if (elapsed > 0) {
				const instant = (spin / Math.max(elapsed, 4)) * (1000 / 60);
				velEstimate = velEstimate * 0.35 + instant * 0.65;
			}
		},
		on,
	);

	function endDrag(coast: boolean, timeStamp = 0) {
		if (pointerId === null) return;
		const id = pointerId;
		// Cleared first so the lostpointercapture from releasing below is ignored.
		pointerId = null;
		if (dragging) {
			const held = timeStamp - lastMoveTime > RELEASE_HOLD_MS;
			velocity = coast && !held ? Math.max(-MAX_VELOCITY, Math.min(MAX_VELOCITY, velEstimate)) : 0;
			inertiaAcc = 0;
			if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
			root.removeAttribute('data-dragging');
		}
		if (!isClick(moved) && dragging) {
			suppressClick = true;
			// The click (if any) follows pointerup in the same task; drop the flag after it.
			clearTimeout(clearSuppress);
			clearSuppress = window.setTimeout(() => (suppressClick = false), 0);
		}
		dragging = false;
	}

	// On window: before capture starts, the release can happen outside the system.
	window.addEventListener('pointerup', (e) => e.pointerId === pointerId && endDrag(true, e.timeStamp), on);
	window.addEventListener('pointercancel', (e) => e.pointerId === pointerId && endDrag(false), on);
	root.addEventListener('lostpointercapture', (e) => e.pointerId === pointerId && endDrag(false), on);
	root.addEventListener(
		'click',
		(e) => {
			if (suppressClick) {
				e.preventDefault();
				e.stopPropagation();
			}
			suppressClick = false;
		},
		{ capture: true, signal: events.signal },
	);
	root.addEventListener('dragstart', (e) => e.preventDefault(), on);

	/**
	 * The script came too late for the entrance and the CSS fallback (SolarSystem.astro) is showing
	 * the settled system: let its fade finish rather than snap.
	 * The fallback only sets opacity, and holds the loop's own values once it ends.
	 */
	function settleFallback() {
		const fading = root
			.getAnimations({ subtree: true })
			.filter((a) => 'animationName' in a && FALLBACK_ANIMATIONS.includes(String(a.animationName)));
		if (!fading.length) {
			html.removeAttribute(ENTRANCE_ATTR);
			return;
		}
		Promise.all(fading.map((a) => a.finished))
			.catch(() => {})
			.then(() => {
				if (!events.signal.aborted) html.removeAttribute(ENTRANCE_ATTR);
			});
	}

	// ---- Start ----
	root.setAttribute('data-live', '');
	// A script that arrives after the CSS fallback finds the settled system already showing.
	if (entranceWanted && motion && !front && performance.now() < ENTRANCE_TOO_LATE_MS) {
		entrance = planEntrance();
		guardEntrance();
	}
	// In the same task as the above, so nothing is painted in between. Only a late script leaves the
	// fallback to finish; otherwise (no entrance planned) the settled system shows at once.
	if (entranceWanted && !entrance && performance.now() >= ENTRANCE_TOO_LATE_MS) settleFallback();
	else html.removeAttribute(ENTRANCE_ATTR);
	layout();
	schedule();

	return () => {
		if (entrance) {
			for (const sp of entrance.specks) sp.el.remove();
			entrance.flare?.remove();
			// `inert` is a property, not a saved attribute: clear it on any body still hidden.
			for (const b of bodies) b.el.inert = false;
			if (latest) latest.inert = false;
		}
		entrance = null;
		clearTimeout(entranceGuard);
		html.removeAttribute(ENTRANCE_ATTR);
		events.abort();
		pause();
		offMotion();
		io.disconnect();
		ro.disconnect();
		clearTimeout(clearSuppress);
		if (pointerId !== null && root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
		for (const layer of skyLayers) {
			layer.style.removeProperty('--px');
			layer.style.removeProperty('--py');
		}
		root.removeAttribute('data-live');
		root.removeAttribute('data-dragging');
		for (const b of lit) b.el.removeAttribute('data-lit');
		lit = [];
		for (let i = saved.length - 1; i >= 0; i--) {
			const [el, attr, value] = saved[i];
			if (value === null) el.removeAttribute(attr);
			else el.setAttribute(attr, value);
		}
	};
}
