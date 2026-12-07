import { LIGHT_ANGLE } from '../components/world/art/shade';
import { SECTIONS, SUN, SUN_SIZE } from '../sections';
import { angleAt, clampDt, clampTilt, isClick, layoutFor, project, rotToFront, stepInertia, type View } from './orbit';
import { motionAllowed, onMotionChange } from './motion-pref';

/** sessionStorage: id of the last section or About page visited; the system opens with that body in front. */
export const LAST_BODY_KEY = 'world:last-body';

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

/* Easing rates, per second: higher is snappier. */
const EASE_SLOW_DOWN = 3.2;
const EASE_SPEED_UP = 1.4;
const EASE_HOVER = 11;
const EASE_DRAG = 20;
const EASE_TILT = 14;
const EASE_PARALLAX = 3;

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

interface Body {
	el: HTMLElement;
	label: HTMLElement | null;
	text: HTMLElement | null;
	/** Planet shading, turned so the lit side faces the sun. */
	shades: SVGElement[];
	sun: boolean;
	radius: number;
	speed: number;
	phase: number;
	size: number;
	/** Base diameter in px at the default layout. */
	d0: number;
	labelHalf: number;
	hover: number;
	// Last written values, so styles are only touched when they change.
	tx: number;
	ty: number;
	s: number;
	z: number;
	o: number;
	ls: number;
	lx: number;
	/** Shade rotation, whole degrees. */
	sr: number;
}

export function mountSystem(root: HTMLElement): () => void {
	const events = new AbortController();
	const on = { signal: events.signal } as const;

	// Everything this function writes, so cleanup can hand back the no-JavaScript arrangement.
	const saved: Array<[Element, string, string | null]> = [];
	const save = (el: Element, attr: string) => saved.push([el, attr, el.getAttribute(attr)]);

	const svgs = Array.from(root.querySelectorAll<SVGSVGElement>('[data-rings]'));
	const clip = root.querySelector<SVGRectElement>('[data-ring-clip]');
	const rings = SECTIONS.map((s) => root.querySelector<SVGEllipseElement>(`[data-ring="${s.id}"]`));

	const bodies: Body[] = [];
	const byElement = new Map<Element, Body>();
	root.querySelectorAll<HTMLElement>('[data-body]').forEach((el) => {
		const id = el.dataset.body;
		const section = SECTIONS.find((s) => s.id === id);
		if (!section && id !== SUN.id) return;
		const label = el.querySelector<HTMLElement>('[data-label]');
		const body: Body = {
			el,
			label,
			text: label?.firstElementChild instanceof HTMLElement ? label.firstElementChild : null,
			shades: Array.from(el.querySelectorAll<SVGElement>('[data-shade]')),
			sun: !section,
			radius: section?.orbit.radius ?? 0,
			speed: section?.orbit.speed ?? 0,
			phase: section?.orbit.phase ?? 0,
			size: section?.orbit.size ?? SUN_SIZE,
			d0: 0,
			labelHalf: 0,
			hover: 1,
			tx: NaN,
			ty: NaN,
			s: NaN,
			z: NaN,
			o: NaN,
			ls: NaN,
			lx: NaN,
			sr: NaN,
		};
		bodies.push(body);
		byElement.set(el, body);
	});

	for (const b of bodies) {
		save(b.el, 'style');
		if (b.label) save(b.label, 'style');
		for (const shade of b.shades) save(shade, 'style');
	}
	for (const svg of svgs) {
		save(svg, 'viewBox');
		save(svg, 'style');
	}
	for (const ring of rings) {
		if (!ring) continue;
		for (const attr of ['cx', 'cy', 'rx', 'ry']) save(ring, attr);
	}
	if (clip) for (const attr of ['y', 'width', 'height']) save(clip, attr);
	save(root, 'style');
	// The sky is a sibling of the system, so its pointer offsets (px) are set on it directly.
	const sky = document.querySelector<HTMLElement>('[data-sky]');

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
	let ox = 0;
	let oy = 0;
	let svgOx = NaN;
	let svgOy = NaN;
	let pxTarget = 0;
	let pyTarget = 0;

	let t = 0;
	let rot = 0;
	const lastId = takeLastBody();
	const front = bodies.find((b) => !b.sun && b.el.dataset.body === lastId);
	if (front) rot = rotToFront(front.phase, front.speed, t);
	let rotTarget = 0;
	let velocity = 0;
	let inertiaAcc = 0;
	let speedFactor = 1;

	let hovered: Body | null = null;
	let focused: Body | null = null;

	let motion = motionAllowed();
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
		const base = layoutFor(width, height);
		baseCx = base.cx;
		baseCy = base.cy;
		R0 = base.R;
		if (!userTilted) tilt = tiltTarget = base.tilt;
		for (const b of bodies) {
			b.d0 = b.size * R0;
			b.el.style.setProperty('--d', `${round2(b.d0)}px`);
			b.tx = NaN;
		}
		for (const svg of svgs) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
		for (const ring of rings) {
			ring?.setAttribute('cx', String(round2(baseCx)));
			ring?.setAttribute('cy', String(round2(baseCy)));
		}
		if (clip) {
			clip.setAttribute('y', String(round2(baseCy)));
			clip.setAttribute('width', String(width));
			clip.setAttribute('height', String(height));
		}
		ringTilt = NaN;
		measureLabels();
		render();
	}

	function measureLabels() {
		for (const b of bodies) {
			b.labelHalf = b.text ? b.text.offsetWidth / 2 : 0;
			b.lx = NaN;
		}
	}

	// ---- Rendering: transform and opacity only, written when they change ----
	function render() {
		if (!width || !height) return;
		const R = tilt === ringTilt ? ringR : layoutFor(width, height, tilt).R;
		view.cx = baseCx + ox;
		view.cy = baseCy + oy;
		view.tilt = tilt;
		view.R = R;
		const k = R / R0;

		for (const b of bodies) {
			let x = view.cx;
			let y = view.cy;
			let s = k * b.hover;
			let z = 100;
			let o = 1;
			if (!b.sun) {
				const p = project(angleAt(b.phase, b.speed, t, rot), b.radius, view);
				x = p.x;
				y = p.y;
				s *= p.scale;
				z = p.z;
				o = p.opacity;
				// Turn the shading so the lit side faces the sun.
				const toSun = (Math.atan2(view.cy - y, view.cx - x) * 180) / Math.PI;
				const sr = Math.round(toSun - LIGHT_ANGLE);
				if (sr !== b.sr) {
					for (const shade of b.shades) shade.style.transform = `rotate(${sr}deg)`;
					b.sr = sr;
				}
			}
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
			if (b.label) {
				// Keep the name its normal size and inside the system's edges.
				const min = LABEL_PAD + b.labelHalf;
				const max = width - LABEL_PAD - b.labelHalf;
				const lx = round2(min > max ? width / 2 - x : Math.min(max, Math.max(min, x)) - x);
				if (sc !== b.ls || lx !== b.lx) {
					b.label.style.transform = `scale(${round4(1 / sc)}) translateX(${lx}px)`;
					b.ls = sc;
					b.lx = lx;
				}
			}
		}

		if (tilt !== ringTilt) {
			for (let i = 0; i < rings.length; i++) {
				const r = SECTIONS[i].orbit.radius * R;
				rings[i]?.setAttribute('rx', String(round2(r)));
				rings[i]?.setAttribute('ry', String(round2(r * tilt)));
			}
			ringTilt = tilt;
			ringR = R;
		}

		const sx = round2(ox);
		const sy = round2(oy);
		if (sx !== svgOx || sy !== svgOy) {
			for (const svg of svgs) svg.style.transform = `translate(${sx}px, ${sy}px)`;
			// The sky behind shifts the same way, less for each farther layer (Sky.astro).
			sky?.style.setProperty('--px', String(sx));
			sky?.style.setProperty('--py', String(sy));
			svgOx = sx;
			svgOy = sy;
		}
	}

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
	}

	// ---- Motion preference ----
	const offMotion = onMotionChange((allowed) => {
		motion = allowed;
		if (allowed) {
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
			const el = (e.target as Element).closest('[data-body]');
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
			const el = (e.target as Element).closest('[data-body]');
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

	// ---- Start ----
	root.setAttribute('data-live', '');
	layout();
	schedule();

	return () => {
		events.abort();
		pause();
		offMotion();
		io.disconnect();
		ro.disconnect();
		clearTimeout(clearSuppress);
		if (pointerId !== null && root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
		sky?.style.removeProperty('--px');
		sky?.style.removeProperty('--py');
		root.removeAttribute('data-live');
		root.removeAttribute('data-dragging');
		for (let i = saved.length - 1; i >= 0; i--) {
			const [el, attr, value] = saved[i];
			if (value === null) el.removeAttribute(attr);
			else el.setAttribute(attr, value);
		}
	};
}
