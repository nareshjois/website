import { geoCircle, geoDistance, geoOrthographic, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import land110m from 'world-atlas/land-110m.json';
import { SHADE_FILL, SHADE_OPACITY } from '../world/shade';
import { motionAllowed, onMotionChange } from '../world/motion-pref';

/**
 * The Photos page's globe: a flat, illustrated Earth (ocean, land, ice, the planets' shading)
 * drawn on a canvas in orthographic projection (d3-geo, which clips the land cleanly at the
 * horizon), with the places as pins over it. Each pin is a button: a round preview of the newest
 * photo from there, with a count. Places closer on screen than a pin is wide share one pin.
 *
 * It turns slowly on its own until touched; drag to spin it (it carries on a little), arrow keys
 * turn it while it has focus. It only draws when something changes, and idles at about 30 frames
 * a second at most; it stops while off-screen, in a hidden tab, or with animations off.
 */

export interface PinPlace {
	slug: string;
	/** Its place name, if its photos give one. */
	name?: string;
	lat: number;
	lon: number;
	count: number;
	/** The newest photo's date, for picking a gathered pin's picture. */
	date: string;
	/** The newest photo's smallest AVIF, and its JPEG fallback. */
	avif: string;
	jpeg: string;
}

export interface GlobeHandle {
	/** Mark the chosen places' pin. */
	setSelected(slugs: string[]): void;
	/** Turn the globe to face the chosen places. */
	turnTo(slugs: string[]): void;
	destroy(): void;
}

interface Options {
	selected: string[];
	onPick: (slugs: string[]) => void;
}

/** One pin on screen: one place, or several close enough to overlap at this size. */
interface Pin {
	places: PinPlace[];
	lon: number;
	lat: number;
	el: HTMLButtonElement;
	shown: boolean;
}

const OCEAN = '#2a7cc7';
const OCEAN_DEEP = '#2366b0';
const LAND = '#5fd49a';
const LAND_EDGE = '#3fae7c';
const ICE = '#e6f4ff';
const RIM = '#16286e';
const RAD = Math.PI / 180;
/** Idle spin, degrees a second, and its frame budget. */
const IDLE_SPEED = 5;
const IDLE_FRAME_MS = 33;
/** Pins hide a little before the horizon, where they would be squashed against the edge. */
const PIN_HORIZON = 82 * RAD;
const MAX_TILT = 70;

const land = feature(
	land110m as unknown as Topology,
	(land110m as unknown as Topology).objects.land as GeometryCollection,
) as GeoPermissibleObjects;
const southIce = geoCircle().center([0, -90]).radius(26)();
const northIce = geoCircle().center([0, 90]).radius(14)();

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** The middle of some points on the sphere. */
function centreOf(places: PinPlace[]): [number, number] {
	let x = 0;
	let y = 0;
	let z = 0;
	for (const p of places) {
		x += Math.cos(p.lat * RAD) * Math.cos(p.lon * RAD);
		y += Math.cos(p.lat * RAD) * Math.sin(p.lon * RAD);
		z += Math.sin(p.lat * RAD);
	}
	return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
}

const pinName = (places: PinPlace[]) => {
	const names = places.map((p) => p.name ?? 'Unnamed place');
	const unique = [...new Set(names)];
	return unique.length <= 1 ? unique[0] : `${unique.slice(0, -1).join(', ')} and ${unique.at(-1)}`;
};

export function mountGlobe(stage: HTMLElement, places: PinPlace[], opts: Options): GlobeHandle {
	const canvas = stage.querySelector<HTMLCanvasElement>('[data-globe-canvas]')!;
	const layer = stage.querySelector<HTMLElement>('[data-globe-pins]')!;
	const ctx = canvas.getContext('2d')!;
	const projection = geoOrthographic().clipAngle(90).precision(0.6);
	const path = geoPath(projection, ctx);
	const ac = new AbortController();
	const { signal } = ac;

	const first = places.reduce<PinPlace | undefined>((a, p) => (!a || p.date > a.date ? p : a), undefined);
	// Facing just west of the newest place, so the idle spin brings it round to the front.
	let lon = first ? wrap(first.lon - 30) : 60;
	let lat = first ? clamp(first.lat, -40, 40) : 18;
	let size = 0;
	let radius = 0;
	let dpr = 1;
	let selected = new Set(opts.selected);
	let pins: Pin[] = [];

	let idle = true;
	let visible = true;
	let motion = motionAllowed();
	let raf = 0;
	let lastIdle = 0;
	let dirty = true;
	/** A turn under way (to a place, or the throw after a drag). */
	let tween: { from: [number, number]; to: [number, number]; start: number; ms: number } | null = null;
	let spin: { vLon: number; vLat: number; last: number } | null = null;

	function project(pLon: number, pLat: number): [number, number] | null {
		if (geoDistance([pLon, pLat], [lon, lat]) > PIN_HORIZON) return null;
		return projection([pLon, pLat]);
	}

	/** Gather places whose pins would overlap at the current size, most photos first. */
	function buildPins() {
		for (const pin of pins) pin.el.remove();
		const pinD = pinDiameter();
		// The angle a pin covers at the middle of the globe; pins nearer than most of that are gathered.
		const reach = radius > 0 ? (pinD * 0.8) / radius : 0;
		const groups: { seed: [number, number]; places: PinPlace[] }[] = [];
		for (const p of [...places].sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug))) {
			const g = groups.find((g) => geoDistance(g.seed, [p.lon, p.lat]) < reach);
			if (g) g.places.push(p);
			else groups.push({ seed: [p.lon, p.lat], places: [p] });
		}
		pins = groups.map((g) => {
			const [cLon, cLat] = centreOf(g.places);
			const newest = g.places.reduce((a, p) => (p.date > a.date ? p : a));
			const total = g.places.reduce((n, p) => n + p.count, 0);
			const el = document.createElement('button');
			el.type = 'button';
			el.className = 'globe-pin';
			el.hidden = true;
			el.dataset.slugs = g.places.map((p) => p.slug).join(',');
			el.setAttribute('aria-label', `${pinName(g.places)}, ${total} ${total === 1 ? 'photo' : 'photos'}`);
			const picture = document.createElement('picture');
			const source = document.createElement('source');
			source.type = 'image/avif';
			source.srcset = newest.avif;
			const img = document.createElement('img');
			img.src = newest.jpeg;
			img.alt = '';
			img.decoding = 'async';
			img.draggable = false;
			picture.append(source, img);
			el.append(picture);
			if (total > 1) {
				const badge = document.createElement('span');
				badge.className = 'globe-pin-count';
				badge.setAttribute('aria-hidden', 'true');
				badge.textContent = String(total);
				el.append(badge);
			}
			layer.append(el);
			return { places: g.places, lon: cLon, lat: cLat, el, shown: false };
		});
		markSelected();
	}

	function pinDiameter() {
		return size < 360 ? 38 : 46;
	}

	function markSelected() {
		for (const pin of pins) {
			const on = pin.places.some((p) => selected.has(p.slug));
			pin.el.classList.toggle('is-selected', on);
			pin.el.setAttribute('aria-pressed', String(on));
		}
	}

	function resize() {
		const box = stage.getBoundingClientRect();
		const next = Math.round(box.width);
		if (!next) return;
		dpr = Math.min(2, window.devicePixelRatio || 1);
		const grouped = pins.length ? pinDiameter() / radius : -1;
		size = next;
		radius = size / 2;
		stage.style.setProperty('--pin', `${pinDiameter()}px`);
		canvas.width = Math.round(size * dpr);
		canvas.height = Math.round(size * dpr);
		if (Math.abs(grouped - pinDiameter() / radius) > 1e-6) buildPins();
		dirty = true;
		draw();
	}

	function draw() {
		dirty = false;
		if (!size) return;
		const r = radius;
		projection
			.rotate([-lon, -lat])
			.translate([r, r])
			.scale(r - 1);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, size, size);

		ctx.save();
		ctx.beginPath();
		ctx.arc(r, r, r - 1, 0, Math.PI * 2);
		ctx.clip();
		// Ocean, a little deeper towards the far edge.
		ctx.fillStyle = OCEAN;
		ctx.fillRect(0, 0, size, size);
		ctx.beginPath();
		ctx.arc(r + r * 0.22, r + r * 0.22, r * 1.02, 0, Math.PI * 2);
		ctx.arc(r - r * 0.06, r - r * 0.06, r * 0.98, 0, Math.PI * 2, true);
		ctx.fillStyle = OCEAN_DEEP;
		ctx.fill('evenodd');

		// Land, with a darker rim; the ice caps over it.
		ctx.beginPath();
		path(land);
		ctx.fillStyle = LAND;
		ctx.fill();
		ctx.lineWidth = 1.25;
		ctx.lineJoin = 'round';
		ctx.strokeStyle = LAND_EDGE;
		ctx.stroke();
		ctx.save();
		ctx.beginPath();
		path(land);
		ctx.clip();
		ctx.beginPath();
		path(southIce);
		path(northIce);
		ctx.fillStyle = ICE;
		ctx.fill();
		ctx.restore();

		// The planets' shading (src/world/shade.ts): lit from the upper left, a crescent of shadow on the far side.
		ctx.beginPath();
		ctx.rect(0, 0, size, size);
		ctx.arc(r - r * 0.311, r - r * 0.311, r * 1.16, 0, Math.PI * 2, true);
		ctx.globalAlpha = SHADE_OPACITY;
		ctx.fillStyle = SHADE_FILL;
		ctx.fill('evenodd');
		ctx.globalAlpha = 1;
		ctx.restore();

		ctx.beginPath();
		ctx.arc(r, r, r - 1.5, 0, Math.PI * 2);
		ctx.lineWidth = 3;
		ctx.strokeStyle = RIM;
		ctx.stroke();

		placePins();
	}

	function placePins() {
		const half = pinDiameter() / 2;
		for (const pin of pins) {
			const at = project(pin.lon, pin.lat);
			const show = !!at;
			if (show !== pin.shown) {
				pin.shown = show;
				// A focused pin turning out of sight hands focus to the globe, rather than losing it.
				if (!show && document.activeElement === pin.el) stage.focus({ preventScroll: true });
				pin.el.hidden = !show;
			}
			if (at) pin.el.style.transform = `translate(${(at[0] - half).toFixed(1)}px, ${(at[1] - half).toFixed(1)}px)`;
		}
	}

	// ---------- the loop: runs only while something moves ----------

	function wantsFrames() {
		return visible && !document.hidden && (!!tween || !!spin || (idle && motion));
	}

	function frame(now: number) {
		raf = 0;
		if (tween) {
			const t = clamp((now - tween.start) / tween.ms, 0, 1);
			const k = easeInOut(t);
			lon = tween.from[0] + (tween.to[0] - tween.from[0]) * k;
			lat = tween.from[1] + (tween.to[1] - tween.from[1]) * k;
			if (t >= 1) tween = null;
			dirty = true;
		} else if (spin) {
			const dt = Math.min(48, now - spin.last);
			spin.last = now;
			lon = wrap(lon + spin.vLon * dt);
			lat = clamp(lat + spin.vLat * dt, -MAX_TILT, MAX_TILT);
			const decay = 0.94 ** (dt / 16);
			spin.vLon *= decay;
			spin.vLat *= decay;
			if (Math.hypot(spin.vLon, spin.vLat) < 0.002) spin = null;
			dirty = true;
		} else if (idle && motion) {
			if (lastIdle && now - lastIdle < IDLE_FRAME_MS) {
				schedule();
				return;
			}
			const dt = lastIdle ? Math.min(100, now - lastIdle) : 0;
			lastIdle = now;
			lon = wrap(lon + (IDLE_SPEED * dt) / 1000);
			dirty = true;
		}
		if (dirty) draw();
		schedule();
	}

	function schedule() {
		if (raf) return;
		if (wantsFrames()) raf = requestAnimationFrame(frame);
		else lastIdle = 0;
	}

	/** Draw once, at the next frame, after a change while nothing is moving. */
	function redraw() {
		dirty = true;
		if (raf) return;
		raf = requestAnimationFrame((now) => {
			raf = 0;
			if (dirty) draw();
			schedule();
			void now;
		});
	}

	function stopIdle() {
		idle = false;
		lastIdle = 0;
	}

	function turnTo(slugs: string[]) {
		const chosen = places.filter((p) => slugs.includes(p.slug));
		if (!chosen.length) return;
		stopIdle();
		spin = null;
		const [tLon, tLat] = centreOf(chosen);
		const to: [number, number] = [lon + wrap(tLon - lon), clamp(tLat, -MAX_TILT, MAX_TILT)];
		if (!motion) {
			tween = null;
			lon = wrap(to[0]);
			lat = to[1];
			redraw();
			return;
		}
		const dist = Math.hypot(to[0] - lon, to[1] - lat);
		tween = { from: [lon, lat], to, start: performance.now(), ms: clamp(400 + dist * 6, 500, 1100) };
		schedule();
	}

	// ---------- dragging ----------

	let drag: { id: number; x: number; y: number; moved: number; samples: { t: number; lon: number; lat: number }[] } | null = null;
	/** A drag that moved swallows the click that ends it, so it does not choose a pin. */
	let swallowClick = false;
	const degPerPx = () => 1 / RAD / Math.max(1, radius - 1);

	stage.addEventListener(
		'pointerdown',
		(e) => {
			if (e.button !== 0 || drag) return;
			stopIdle();
			tween = null;
			spin = null;
			drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, samples: [{ t: e.timeStamp, lon, lat }] };
			swallowClick = false;
		},
		{ signal },
	);
	stage.addEventListener(
		'pointermove',
		(e) => {
			if (!drag || e.pointerId !== drag.id) return;
			const dx = e.clientX - drag.x;
			const dy = e.clientY - drag.y;
			drag.x = e.clientX;
			drag.y = e.clientY;
			drag.moved += Math.abs(dx) + Math.abs(dy);
			if (drag.moved > 6 && !stage.hasAttribute('data-dragging')) {
				stage.setAttribute('data-dragging', '');
				try {
					stage.setPointerCapture(e.pointerId);
				} catch {
					// the pointer is already gone
				}
			}
			if (drag.moved <= 6) return;
			const k = degPerPx();
			lon = wrap(lon - dx * k);
			lat = clamp(lat + dy * k, -MAX_TILT, MAX_TILT);
			drag.samples.push({ t: e.timeStamp, lon, lat });
			if (drag.samples.length > 6) drag.samples.shift();
			redraw();
		},
		{ signal },
	);
	const endDrag = (e: PointerEvent) => {
		if (!drag || e.pointerId !== drag.id) return;
		const moved = drag.moved > 6;
		swallowClick = moved;
		stage.removeAttribute('data-dragging');
		// Thrown: it carries on, slowing down (not with animations off).
		const s = drag.samples;
		const a = s[0];
		const b = s[s.length - 1];
		const dt = b.t - a.t;
		if (moved && motion && e.type === 'pointerup' && dt > 0 && e.timeStamp - b.t < 80) {
			const vLon = wrap(b.lon - a.lon) / dt;
			const vLat = (b.lat - a.lat) / dt;
			if (Math.hypot(vLon, vLat) > 0.01) {
				spin = { vLon: clamp(vLon, -1, 1), vLat: clamp(vLat, -0.5, 0.5), last: performance.now() };
				schedule();
			}
		}
		drag = null;
	};
	stage.addEventListener('pointerup', endDrag, { signal });
	stage.addEventListener('pointercancel', endDrag, { signal });

	stage.addEventListener(
		'click',
		(e) => {
			if (swallowClick) {
				swallowClick = false;
				e.stopPropagation();
				e.preventDefault();
				return;
			}
			const pin = (e.target as Element).closest<HTMLButtonElement>('.globe-pin');
			if (!pin) return;
			stopIdle();
			opts.onPick(pin.dataset.slugs!.split(','));
		},
		{ signal },
	);

	stage.addEventListener(
		'keydown',
		(e) => {
			const step = e.shiftKey ? 30 : 10;
			let dLon = 0;
			let dLat = 0;
			if (e.key === 'ArrowLeft') dLon = -step;
			else if (e.key === 'ArrowRight') dLon = step;
			else if (e.key === 'ArrowUp') dLat = step;
			else if (e.key === 'ArrowDown') dLat = -step;
			else return;
			e.preventDefault();
			stopIdle();
			spin = null;
			const to: [number, number] = [lon + dLon, clamp(lat + dLat, -MAX_TILT, MAX_TILT)];
			if (motion) {
				tween = { from: [lon, lat], to, start: performance.now(), ms: 220 };
				schedule();
			} else {
				lon = wrap(to[0]);
				lat = to[1];
				redraw();
			}
		},
		{ signal },
	);
	// Focus is a touch too: the visitor is about to turn it.
	stage.addEventListener('focusin', stopIdle, { signal });

	// ---------- when to run ----------

	const io = new IntersectionObserver(([entry]) => {
		visible = entry.isIntersecting;
		schedule();
	});
	io.observe(stage);
	const ro = new ResizeObserver(() => resize());
	ro.observe(stage);
	document.addEventListener('visibilitychange', schedule, { signal });
	const offMotion = onMotionChange((allowed) => {
		motion = allowed;
		if (!motion) {
			spin = null;
			if (tween) {
				[lon, lat] = tween.to;
				tween = null;
			}
			redraw();
		}
		schedule();
	});

	resize();
	if (selected.size) turnTo([...selected]);
	schedule();

	return {
		setSelected(slugs) {
			selected = new Set(slugs);
			markSelected();
		},
		turnTo,
		destroy() {
			ac.abort();
			io.disconnect();
			ro.disconnect();
			offMotion();
			if (raf) cancelAnimationFrame(raf);
			raf = 0;
			for (const pin of pins) pin.el.remove();
			pins = [];
		},
	};
}
