import type { Palette } from '../sections';

/**
 * The illustrated cover a post gets when it has no hero image: a small flat composition (a
 * cratered planet, a ringed one, a horizon, orbits, a crescent or a few rocks) in the page's
 * palette, with stars. Everything is chosen from a generator seeded with the post's id, so a
 * post always gets the same cover, every build, and neighbouring cards rarely look alike.
 *
 * Returns the inside of an SVG drawn in a 200 x 100 box (the cards' 2:1 cover); its container
 * slices it to fill other shapes, so the main shapes keep near the middle.
 */

/** FNV-1a: the post id as a 32-bit seed. */
function hash(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** mulberry32, as the sky uses (Sky.astro). */
function seeded(seed: number) {
	let s = seed;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const r1 = (n: number) => Math.round(n * 10) / 10;

interface Scheme {
	bg: string;
	body: string;
	detail: string;
	hi: string;
}

function schemes(p: Palette): Scheme[] {
	return [
		{ bg: p.deep, body: p.base, detail: p.mid, hi: p.pop },
		{ bg: p.mid, body: p.deep, detail: p.panel, hi: p.accent },
		{ bg: p.panel, body: p.mid, detail: p.deep, hi: p.accent },
		{ bg: p.base, body: p.deep, detail: p.mid, hi: p.pop },
	];
}

type Rand = () => number;
const between = (rand: Rand, a: number, b: number) => a + (b - a) * rand();
const pick = <T>(rand: Rand, list: readonly T[]): T => list[Math.floor(rand() * list.length)];

function stars(rand: Rand, s: Scheme, count: number): string {
	let out = '';
	for (let i = 0; i < count; i++) {
		const x = r1(between(rand, 6, 194));
		const y = r1(between(rand, 6, 94));
		if (rand() < 0.25) {
			const k = r1(between(rand, 2.5, 4));
			const w = r1(k / 4);
			out += `<path d="M${x},${r1(y - k)}L${r1(x + w)},${r1(y - w)}L${r1(x + k)},${y}L${r1(x + w)},${r1(y + w)}L${x},${r1(y + k)}L${r1(x - w)},${r1(y + w)}L${r1(x - k)},${y}L${r1(x - w)},${r1(y - w)}Z" fill="${s.hi}"/>`;
		} else {
			out += `<circle cx="${x}" cy="${y}" r="${r1(between(rand, 0.7, 1.6))}" fill="${s.hi}" opacity="${r1(between(rand, 0.45, 0.95))}"/>`;
		}
	}
	return out;
}

/** Craters scattered over a disc, flattened by `squash` (1 for a face-on disc). */
function craters(rand: Rand, s: Scheme, cx: number, cy: number, r: number, count: number, squash = 1): string {
	let out = '';
	for (let i = 0; i < count; i++) {
		const a = rand() * Math.PI * 2;
		const d = Math.sqrt(rand()) * r * 0.62;
		const cr = between(rand, r * 0.1, r * 0.22);
		out += `<ellipse cx="${r1(cx + Math.cos(a) * d)}" cy="${r1(cy + Math.sin(a) * d * squash)}" rx="${r1(cr)}" ry="${r1(cr * 0.85 * squash)}" fill="${s.detail}"/>`;
	}
	return out;
}

/** A thin bright rim on a body's lit side, up and to the left like the planets'. */
function rim(s: Scheme, cx: number, cy: number, r: number): string {
	const a0 = Math.PI * 1.05;
	const a1 = Math.PI * 1.45;
	const rr = r * 0.82;
	return `<path d="M${r1(cx + Math.cos(a0) * rr)},${r1(cy + Math.sin(a0) * rr)}A${r1(rr)},${r1(rr)} 0 0 1 ${r1(cx + Math.cos(a1) * rr)},${r1(cy + Math.sin(a1) * rr)}" fill="none" stroke="${s.hi}" stroke-width="${r1(Math.max(1.5, r * 0.08))}" stroke-linecap="round" opacity="0.7"/>`;
}

const MOTIFS = {
	planet(rand: Rand, s: Scheme) {
		const r = between(rand, 26, 36);
		const cx = between(rand, 60, 140);
		const cy = between(rand, 40, 60);
		return `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(r)}" fill="${s.body}"/>${craters(rand, s, cx, cy, r, 3 + Math.floor(rand() * 3))}${rim(s, cx, cy, r)}`;
	},
	ringed(rand: Rand, s: Scheme) {
		const r = between(rand, 20, 27);
		const cx = between(rand, 70, 130);
		const cy = between(rand, 42, 58);
		const rx = r * between(rand, 1.7, 2.1);
		const ry = r * between(rand, 0.32, 0.45);
		const tilt = r1(between(rand, -22, 22));
		const w = r1(between(rand, 3, 5.5));
		const ring = (sweep: 0 | 1) =>
			`<path d="M${r1(-rx)},0A${r1(rx)},${r1(ry)} 0 0 ${sweep} ${r1(rx)},0" fill="none" stroke="${s.hi}" stroke-width="${w}"/>`;
		return (
			`<g transform="translate(${r1(cx)} ${r1(cy)}) rotate(${tilt})">${ring(1)}<circle r="${r1(r)}" fill="${s.body}"/>` +
			`<path d="M${r1(-r)},${r1(-r * 0.25)}Q0,${r1(-r * 0.4)} ${r1(r)},${r1(-r * 0.25)}" fill="none" stroke="${s.detail}" stroke-width="${r1(r * 0.22)}"/>` +
			`<path d="M${r1(-r)},${r1(r * 0.35)}Q0,${r1(r * 0.5)} ${r1(r)},${r1(r * 0.35)}" fill="none" stroke="${s.detail}" stroke-width="${r1(r * 0.16)}"/>` +
			`${ring(0)}</g>`
		);
	},
	horizon(rand: Rand, s: Scheme) {
		const R = between(rand, 110, 150);
		const cx = between(rand, 70, 130);
		const top = between(rand, 58, 72);
		const cy = top + R;
		let out = `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(R + 5)}" fill="none" stroke="${s.hi}" stroke-width="2.5" opacity="0.35"/>`;
		out += `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(R)}" fill="${s.body}"/>`;
		for (let i = 0; i < 4; i++) {
			const x = between(rand, 20, 180);
			const dy = R - Math.sqrt(Math.max(0, R * R - (x - cx) * (x - cx)));
			const y = top + dy + between(rand, 7, 22);
			const w = between(rand, 6, 14);
			out += `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="${r1(w)}" ry="${r1(w * 0.32)}" fill="${s.detail}"/>`;
		}
		const mx = between(rand, 30, 170);
		const mr = between(rand, 6, 10);
		out += `<circle cx="${r1(mx)}" cy="${r1(between(rand, 18, 34))}" r="${r1(mr)}" fill="${s.hi}"/>`;
		return out;
	},
	orbits(rand: Rand, s: Scheme) {
		const cx = between(rand, 80, 120);
		const cy = between(rand, 44, 56);
		const tilt = r1(between(rand, -15, 15));
		let out = `<g transform="translate(${r1(cx)} ${r1(cy)}) rotate(${tilt})">`;
		const count = 2 + Math.floor(rand() * 2);
		for (let i = 0; i < count; i++) {
			const rx = 34 + i * between(rand, 18, 24);
			const ry = rx * 0.38;
			const a = rand() * Math.PI * 2;
			out += `<ellipse rx="${r1(rx)}" ry="${r1(ry)}" fill="none" stroke="${s.hi}" stroke-width="1.4" opacity="0.45"/>`;
			out += `<circle cx="${r1(Math.cos(a) * rx)}" cy="${r1(Math.sin(a) * ry)}" r="${r1(between(rand, 3, 6))}" fill="${i % 2 ? s.hi : s.body}"/>`;
		}
		const r = between(rand, 11, 15);
		out += `<circle r="${r1(r)}" fill="${s.body}"/>${rim(s, 0, 0, r)}</g>`;
		return out;
	},
	crescent(rand: Rand, s: Scheme) {
		const r = between(rand, 26, 34);
		const cx = between(rand, 70, 130);
		const cy = between(rand, 42, 58);
		const a = between(rand, -0.6, 0.6);
		const off = r * between(rand, 0.35, 0.5);
		let out = `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(r)}" fill="${s.hi}"/>`;
		out += `<circle cx="${r1(cx + Math.cos(a) * off)}" cy="${r1(cy + Math.sin(a) * off)}" r="${r1(r * 0.96)}" fill="${s.bg}"/>`;
		const side = rand() < 0.5 ? -1 : 1;
		out += `<circle cx="${r1(Math.min(185, Math.max(15, cx + side * between(rand, 50, 70))))}" cy="${r1(cy + between(rand, -20, 20))}" r="${r1(between(rand, 7, 11))}" fill="${s.body}"/>`;
		return out;
	},
	rocks(rand: Rand, s: Scheme) {
		let out = '';
		const count = 3 + Math.floor(rand() * 3);
		for (let i = 0; i < count; i++) {
			const cx = 30 + (140 * (i + between(rand, 0.2, 0.8))) / count;
			const cy = between(rand, 30, 70);
			const r = between(rand, 7, i === 1 ? 22 : 15);
			const n = 6 + Math.floor(rand() * 2);
			const turn = rand() * Math.PI;
			const pts = Array.from({ length: n }, (_, k) => {
				const a = turn + (k / n) * Math.PI * 2;
				const d = r * between(rand, 0.75, 1.1);
				return `${r1(cx + Math.cos(a) * d)},${r1(cy + Math.sin(a) * d * 0.85)}`;
			});
			out += `<path d="M${pts.join('L')}Z" fill="${s.body}"/>`;
			out += `<path d="M${pts[Math.floor(n / 2)]}L${pts[Math.floor(n / 2) + 1]}L${pts[Math.floor(n / 2) + 2]}L${r1(cx)},${r1(cy)}Z" fill="${s.hi}" opacity="0.45"/>`;
		}
		return out;
	},
} as const;

const MOTIF_NAMES = Object.keys(MOTIFS) as (keyof typeof MOTIFS)[];

export function coverArt(id: string, palette: Palette): { bg: string; art: string } {
	const rand = seeded(hash(id));
	const s = pick(rand, schemes(palette));
	const motif = MOTIFS[pick(rand, MOTIF_NAMES)];
	const sky = stars(rand, s, 5 + Math.floor(rand() * 5));
	return { bg: s.bg, art: sky + motif(rand, s) };
}
