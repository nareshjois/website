import { animate, cubicBezier } from 'motion';
import { LIGHT_ANGLE } from './shade';
import { LAST_BODY_KEY, type Moon, SECTIONS, SUN, SUN_SIZE } from '../sections';
import { BELT_LAYERS, beltAngle, LINK_ROCKS } from './belt';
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
	type OrbitPoint,
	planeTransform,
	project,
	ringFor,
	rotToFront,
	stepInertia,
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

/*
 * The entrance, in seconds: the logo holds, then its satellites spiral out onto their orbits and
 * turn into the planets while the orbit plane tips back, then the rings and names fade in.
 */
/** The logo, still, before anything moves. */
const ENTRANCE_HOLD = 0.3;
/** Flights leave outermost first, this far apart. */
const ENTRANCE_STAGGER = 0.06;
/** Flight time to the innermost orbit, plus this much more per unit of orbit radius. */
const ENTRANCE_FLY = 1.1;
const ENTRANCE_FLY_PER_RADIUS = 0.4;
/** The orbit plane tips from face-on (the logo) to the system's tilt. */
const ENTRANCE_TILT_AT = 0.6;
const ENTRANCE_TILT_FOR = 1.0;
/** Satellites with no planet drift out (to this times their distance), turn a little and fade. */
const ENTRANCE_SPARE_FOR = 0.7;
const ENTRANCE_SPARE_DRIFT = 1.6;
const ENTRANCE_SPARE_TURN = 0.5;
const ENTRANCE_RINGS_AT = 0.95;
const ENTRANCE_RINGS_FOR = 0.8;
/** A planet's name starts to appear this long before it arrives. */
const ENTRANCE_LABEL_LEAD = 0.3;
const ENTRANCE_LABEL_FOR = 0.5;
/** Every flight turns at least this far (radians), all the same way as the orbits. */
const ENTRANCE_MIN_SWEEP = 1.4;
/** Just under the CSS fallback delay (SolarSystem.astro): after it the settled system is already showing. */
const ENTRANCE_TOO_LATE_MS = 2800;
/** The CSS fallback's fades (SolarSystem.astro, LogoSatellites.astro), left to finish if the script is late. */
const FALLBACK_ANIMATIONS = ['entrance-fallback', 'sat-fallback'];
/** Within a flight (0 to 1): the planet fades in over the satellite, then the satellite fades out. */
const PLANET_FADE: readonly [number, number] = [0.35, 0.75];
const SAT_FADE: readonly [number, number] = [0.65, 0.9];

const easeSweep = cubicBezier(0.45, 0, 0.25, 1);
const easeReach = cubicBezier(0.4, 0, 0.2, 1);
const easeTilt = cubicBezier(0.45, 0, 0.3, 1);
const easeFade = cubicBezier(0.4, 0, 0.6, 1);

const TAU = Math.PI * 2;
const mod = (n: number, m: number) => ((n % m) + m) % m;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
/** Exactly `b` at u = 1, so the entrance ends exactly where the loop starts. */
const lerp = (a: number, b: number, u: number) => a * (1 - u) + b * u;
/** Progress of `n` through [from, to], 0 to 1. */
const within = (n: number, [from, to]: readonly [number, number]) => clamp01((n - from) / (to - from));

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

/** One of the logo's satellites (LogoSatellites.astro), during the entrance. */
interface Sat {
	el: HTMLElement;
	/** The planet it becomes; null for a spare, which fades away. */
	body: Body | null;
	/** Start: angle from the sun's centre, distance and diameter as fractions of the sun's diameter. */
	a0: number;
	r0: number;
	size: number;
	/** Its planet's place when the loop starts (before the loop's rotation): direction and distance from the sun. */
	to: OrbitPoint;
	/** Radians turned on the way out. */
	sweep: number;
	start: number;
	duration: number;
}

interface Entrance {
	sats: Sat[];
	byBody: Map<Body, Sat>;
	/** The rotation the orbit loop starts from. */
	rot: number;
	time: number;
	controls: { stop(): void } | null;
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
	// Each clip keeps the near half (below the sun's centre) or, for the belt's far half, the far half.
	const clips = Array.from(root.querySelectorAll<SVGRectElement>('[data-ring-clip]'));
	// The belt has no ring.
	const ringed = SECTIONS.filter((s) => !s.belt);
	const rings = ringed.map((s) => root.querySelector<SVGEllipseElement>(`[data-ring="${s.id}"]`));
	/** The belt's layers (SolarSystem.astro), each turned as one; and the transform each last had. */
	const beltLayers = Array.from(root.querySelectorAll<SVGGElement>('[data-belt-layer]'));
	const beltDrawn = beltLayers.map(() => '');

	const bodies: Body[] = [];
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
			hit: el.querySelector<HTMLElement>('[data-moon-hit]'),
			hitD: 0,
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
	for (const layer of beltLayers) save(layer, 'transform');
	for (const clip of clips) for (const attr of ['y', 'width', 'height']) save(clip, attr);
	save(root, 'style');
	const satEls = Array.from(root.querySelectorAll<HTMLElement>('[data-sat]'));
	for (const el of satEls) save(el, 'style');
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
	/** A press that skipped the entrance must not also follow a link. */
	let swallowClick = false;

	let hovered: Body | null = null;
	let focused: Body | null = null;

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
		if (entrance) {
			for (const sat of entrance.sats) sat.el.style.setProperty('--d', `${round2(sat.size * SUN_SIZE * R0)}px`);
		}
		for (const svg of svgs) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
		for (const clip of clips) {
			const far = clip.dataset.ringClip === 'back';
			clip.setAttribute('y', far ? '0' : String(round2(baseCy)));
			clip.setAttribute('width', String(width));
			clip.setAttribute('height', String(round2(far ? baseCy : height)));
		}
		ringTilt = NaN;
		measureLabels();
		render();
	}

	function measureLabels() {
		for (const b of bodies) {
			b.labelHalf = b.text ? b.text.offsetWidth / 2 : 0;
			b.labelH = b.text ? b.text.offsetHeight : 0;
			b.hitD = b.hit ? b.hit.offsetWidth : 0;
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

	function render() {
		if (!width || !height) return;
		// During the entrance the plane tips from face-on (1) to `tilt`, at the default size.
		const eTilt = entrance ? lerp(1, tilt, tipped()) : tilt;
		const R = entrance ? R0 : tilt === ringTilt ? ringR : layoutFor(width, height, tilt).R;
		view.cx = baseCx + ox;
		view.cy = baseCy + oy;
		view.tilt = eTilt;
		view.R = R;
		scene.R = R;
		scene.tilt = eTilt;
		const k = R / R0;

		for (const b of bodies) {
			let x = view.cx;
			let y = view.cy;
			let s = k * b.hover;
			let z = Z_SUN;
			let o = 1;
			if (b.orbit) {
				const sat = entrance?.byBody.get(b);
				const flight = sat ? fly(sat) : null;
				const p = flight ?? place(b.orbit);
				x = p.x;
				y = p.y;
				s *= p.scale;
				z = p.z;
				o = p.opacity;
				b.fDepth = k * p.scale;
				b.fOpacity = o;
				if (entrance) o *= flight ? flight.planet : ringsShown();
				// A linked rock looked at comes to the top so its name (its post's title) can be read.
				if (b.kind === 'rock' && (b === hovered || b === focused)) z = Z_SUN + Z_SPAN + 1;
			} else if (b.moon) {
				// Round its planet as the planet is drawn this frame, and at its depth; fading in after the entrance.
				const of = b.moon.of;
				// Turned as the rings and planets are (during the entrance, by the rotation it ends on).
				const m = moonDirection(b.moon, t, entrance ? entrance.rot : rot, view.tilt);
				const planetD = of.d0 * of.fScale;
				const reach = moonReach(b.moon.dist, planetD);
				x = of.fx + m.ux * reach;
				y = of.fy + m.uy * reach;
				s = b.hover * of.fDepth;
				if (b.hit) {
					// Trim the hit area so it never reaches over the planet's disc.
					const hs = round2(moonHitScale(Math.hypot(m.ux, m.uy) * reach, planetD / 2, (b.d0 * s) / 2, (b.hitD * s) / 2));
					if (hs !== b.hs) {
						b.hit.style.transform = `translate(-50%, -50%) scale(${hs})`;
						b.hs = hs;
					}
				}
				// Looked at, it comes to the top so its name (its post's title) can be read.
				z = b === hovered || b === focused ? Z_SUN + Z_SPAN + 1 : moonZ(of.z, m.front);
				o = of.fOpacity * (entrance ? ringsShown() : 1);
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
				const sat = entrance.byBody.get(b);
				const at = sat ? sat.start + sat.duration - ENTRANCE_LABEL_LEAD : ENTRANCE_RINGS_AT;
				b.label.style.opacity = String(round2(easeFade(clamp01((entrance.time - at) / ENTRANCE_LABEL_FOR))));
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
		const ringTurn = entrance ? entrance.rot : rot;
		if (eTilt !== ringTilt || R !== ringR || ringTurn !== ringRot) {
			const ringView = { cx: baseCx, cy: baseCy, tilt: eTilt, R };
			for (let i = 0; i < rings.length; i++) {
				const ring = ringFor(ringed[i].orbit, ringView, ringTurn);
				rings[i]?.setAttribute('rx', String(ring.rx));
				rings[i]?.setAttribute('ry', String(ring.ry));
				rings[i]?.setAttribute('transform', ring.transform);
			}
			ringTilt = eTilt;
			ringR = R;
			ringRot = ringTurn;
		}
		// The belt goes round slowly, each layer at its own pace, turned and tipped as the rings are.
		const beltView = { cx: baseCx, cy: baseCy, tilt: eTilt, R };
		for (let i = 0; i < beltLayers.length; i++) {
			const transform = planeTransform(beltView, beltAngle(i, t, ringTurn));
			if (transform !== beltDrawn[i]) {
				beltLayers[i].setAttribute('transform', transform);
				beltDrawn[i] = transform;
			}
		}

		if (entrance) {
			const shown = String(round2(ringsShown()));
			for (const svg of svgs) svg.style.opacity = shown;
			for (const sat of entrance.sats) renderSat(sat);
		}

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


	// ---- Entrance ----
	/** How far the orbit plane has tipped back during the entrance, 0 (face-on) to 1 (the system's tilt). */
	function tipped(): number {
		return entrance ? easeTilt(clamp01((entrance.time - ENTRANCE_TILT_AT) / ENTRANCE_TILT_FOR)) : 1;
	}

	function ringsShown(): number {
		return entrance ? easeFade(clamp01((entrance.time - ENTRANCE_RINGS_AT) / ENTRANCE_RINGS_FOR)) : 1;
	}

	/**
	 * Where a satellite, and the planet it becomes, is now: a spiral in the orbit plane from its
	 * place in the logo to the planet's starting place, while the plane tips back. At the end this
	 * equals `project` for the loop's first frame. `scale` is the planet's; `size` is the diameter
	 * both are drawn at, px; `planet` is how far the planet has faded in over the satellite.
	 */
	function fly(sat: Sat) {
		const sunD = SUN_SIZE * R0;
		const u = clamp01(((entrance?.time ?? Infinity) - sat.start) / sat.duration);
		const reach = easeReach(u);
		const a = sat.a0 + sat.sweep * (sat.body ? easeSweep(u) : reach);
		const r0 = sat.r0 * sunD;
		const r = lerp(r0, sat.body ? sat.to.r * view.R : r0 * ENTRANCE_SPARE_DRIFT, reach);
		const sin = Math.sin(a);
		// Depth (scale, dimming) grows as the plane tips; stacking follows the side from the start, as in the logo.
		const depth = sin * tipped();
		const satD = sat.size * sunD;
		const size = lerp(satD, sat.body ? sat.body.d0 * (1 + 0.35 * depth) : satD * 0.5, reach);
		return {
			x: view.cx + r * Math.cos(a),
			y: view.cy + r * sin * view.tilt,
			scale: sat.body ? size / sat.body.d0 : 1,
			size,
			z: Math.round(Z_SUN + Z_SPAN * (r / view.R) * sin),
			opacity: depth < 0 ? 0.7 + 0.3 * (1 + depth) : 1,
			planet: easeFade(within(u, PLANET_FADE)),
			u,
		};
	}

	function renderSat(sat: Sat) {
		const p = fly(sat);
		const satD = sat.size * SUN_SIZE * R0;
		const fade = sat.body ? within(p.u, SAT_FADE) : easeFade(p.u);
		sat.el.style.transform = `translate(${round2(p.x - satD / 2)}px, ${round2(p.y - satD / 2)}px) scale(${round4(p.size / satD)})`;
		sat.el.style.opacity = String(round2(p.opacity * (1 - fade)));
		sat.el.style.zIndex = String(p.z);
	}

	/** Plan the entrance from the satellites in the page; null if none of them becomes a planet. */
	function planEntrance(): Entrance | null {
		const sats: Sat[] = [];
		for (const el of satEls) {
			const dx = parseFloat(el.style.getPropertyValue('--sx'));
			const dy = parseFloat(el.style.getPropertyValue('--sy'));
			const size = parseFloat(el.style.getPropertyValue('--sd'));
			if (![dx, dy, size].every(Number.isFinite)) continue;
			const body = bodies.find((b) => b.orbit && b.el.dataset.body === el.dataset.sat) ?? null;
			const to = body?.orbit ? orbitAt(body.orbit, 0, 0) : { angle: 0, r: 0 };
			sats.push({ el, body, a0: Math.atan2(dy, dx), r0: Math.hypot(dx, dy), size, to, sweep: 0, start: 0, duration: 0 });
		}
		const flights = sats.filter((s) => s.body);
		if (!flights.length) return null;

		// Every planet turns the way the orbits do. The loop's starting rotation is chosen to make the
		// turns as even as can be: the largest gap between the raw turns (mod one turn) is left out.
		const raw = flights.map((s) => mod(s.to.angle - s.a0, TAU)).sort((m, n) => m - n);
		let from = raw[0];
		let gap = raw[0] + TAU - raw[raw.length - 1];
		for (let i = 1; i < raw.length; i++) {
			if (raw[i] - raw[i - 1] > gap) {
				gap = raw[i] - raw[i - 1];
				from = raw[i];
			}
		}
		const startRot = ENTRANCE_MIN_SWEEP - from;

		// The outermost leaves first and flies longest, so they all arrive together.
		flights.sort((m, n) => n.to.r - m.to.r);
		flights.forEach((s, i) => {
			s.sweep = mod(s.to.angle + startRot - s.a0, TAU);
			s.start = ENTRANCE_HOLD + i * ENTRANCE_STAGGER;
			s.duration = ENTRANCE_FLY + ENTRANCE_FLY_PER_RADIUS * s.to.r;
		});
		for (const s of sats) {
			if (s.body) continue;
			s.sweep = ENTRANCE_SPARE_TURN;
			s.start = ENTRANCE_HOLD;
			s.duration = ENTRANCE_SPARE_FOR;
		}
		return { sats, byBody: new Map(flights.map((s) => [s.body!, s])), rot: startRot, time: 0, controls: null };
	}

	function entranceLength(e: Entrance): number {
		let end = ENTRANCE_RINGS_AT + ENTRANCE_RINGS_FOR;
		for (const s of e.sats) {
			end = Math.max(end, s.start + s.duration + (s.body ? ENTRANCE_LABEL_FOR - ENTRANCE_LABEL_LEAD : 0));
		}
		return end;
	}

	/** Finish or skip the entrance: the loop takes over from exactly where it ends. */
	function endEntrance() {
		if (!entrance) return;
		const { controls, sats } = entrance;
		rot = entrance.rot;
		entrance = null;
		controls?.stop();
		t = 0;
		// The orbits gather speed from rest.
		speedFactor = 0;
		last = null;
		root.removeAttribute('data-entering');
		for (const sat of sats) {
			for (const prop of ['transform', 'opacity', 'z-index', '--d']) sat.el.style.removeProperty(prop);
		}
		for (const svg of svgs) svg.style.removeProperty('opacity');
		for (const b of bodies) {
			b.label?.style.removeProperty('opacity');
			b.tx = b.o = b.z = NaN;
		}
		render();
		schedule();
	}

	// Any press skips the entrance. Captured on window, so the press itself reaches nothing else,
	// except on the animations switch, which also does its job.
	const onSwitch = (e: Event) => !!(e.target as Element | null)?.closest?.('[data-motion-switch]');
	window.addEventListener(
		'pointerdown',
		(e) => {
			swallowClick = false;
			if (!entrance) return;
			if (onSwitch(e)) {
				endEntrance();
				return;
			}
			e.stopPropagation();
			swallowClick = true;
			endEntrance();
		},
		{ capture: true, signal: events.signal },
	);
	window.addEventListener(
		'click',
		(e) => {
			if (!swallowClick) return;
			swallowClick = false;
			e.preventDefault();
			e.stopPropagation();
		},
		{ capture: true, signal: events.signal },
	);
	window.addEventListener(
		'keydown',
		(e) => {
			swallowClick = false;
			if (!entrance) return;
			// Enter or Space on a focused link would follow it.
			if ((e.key === 'Enter' || e.key === ' ') && !onSwitch(e)) e.preventDefault();
			endEntrance();
		},
		{ capture: true, signal: events.signal },
	);

	// ---- Frame loop ----
	function active(): boolean {
		return hovered !== null || focused !== null;
	}

	function hoverSettled(): boolean {
		for (const b of bodies) {
			const target = b === hovered || b === focused ? HOVER_SCALE : 1;
			if (b.hover !== target) return false;
		}
		return true;
	}

	function frame(now: number) {
		raf = 0;
		const dt = last === null ? 0 : clampDt((now - last) / 1000);
		last = now;

		if (motion) {
			speedFactor = approach(speedFactor, active() ? HOVER_SPEED : 1, active() ? EASE_SLOW_DOWN : EASE_SPEED_UP, dt);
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
			const target = b === hovered || b === focused ? HOVER_SCALE : 1;
			const next = approach(b.hover, target, EASE_HOVER, dt);
			b.hover = Math.abs(target - next) < 1e-3 ? target : next;
		}

		render();
		if (motion) onFrame?.(now, scene);
		if (motion || !hoverSettled()) schedule();
		else last = null;
	}

	function schedule() {
		if (raf || entrance || !pageVisible || !onScreen) return;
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
	 * The script came too late for the entrance and the CSS fallback (SolarSystem.astro,
	 * LogoSatellites.astro) is showing the settled system: let its fade finish rather than snap.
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
		if (entrance) root.setAttribute('data-entering', '');
	}
	// In the same task as the above, so nothing is painted in between. Only a late script leaves the
	// fallback to finish; otherwise (no entrance planned) the settled system shows at once.
	if (entranceWanted && !entrance && performance.now() >= ENTRANCE_TOO_LATE_MS) settleFallback();
	else html.removeAttribute(ENTRANCE_ATTR);
	layout();
	if (entrance) {
		const e = entrance;
		const length = entranceLength(e);
		e.controls = animate(0, length, {
			duration: length,
			ease: 'linear',
			onUpdate: (time) => {
				if (entrance !== e) return;
				e.time = time;
				render();
			},
			onComplete: () => {
				if (entrance === e) endEntrance();
			},
		});
	}
	schedule();

	return () => {
		entrance?.controls?.stop();
		entrance = null;
		root.removeAttribute('data-entering');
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
		for (let i = saved.length - 1; i >= 0; i--) {
			const [el, attr, value] = saved[i];
			if (value === null) el.removeAttribute(attr);
			else el.setAttribute(attr, value);
		}
	};
}
