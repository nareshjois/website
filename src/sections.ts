import type { MoonOrbit, Orbit } from './world/orbit';

export type SectionId = 'movies' | 'code' | 'photos' | 'sketches' | 'notes' | 'archive';

export interface Section {
	id: SectionId;
	name: string;
	path: string;
	blurb: string;
	/** The planet's orbit (src/world/orbit.ts), and its diameter as a fraction of R. */
	orbit: Orbit & { size: number };
	/**
	 * Its moons, each a link to one of the section's latest posts (newest first): as many as there
	 * are posts, up to this many. Size is a fraction of R, like the planet's.
	 */
	moons: readonly Moon[];
}

export interface Moon extends MoonOrbit {
	size: number;
	look: 'craters' | 'banded';
	color: string;
}

/**
 * Orbit order, inner to outer. Unevenly spaced, each ellipse turned its own way: Movies and Code
 * a close pair, a wide gap, then Photos and Sketches (stretched) close, and Archive's long,
 * stretched path outermost, crossing Notes' as Pluto's crosses Neptune's. Speeds follow Kepler's
 * third law loosely (speed ~ a^-1.5). Bigger planets have two moons, smaller ones one.
 */
export const SECTIONS: readonly Section[] = [
	{
		id: 'movies',
		name: 'Movies',
		path: '/movies',
		blurb: 'Film, TV and game writing',
		orbit: { a: 0.29, e: 0.05, w: 1.8, speed: 0.55, phase: 4.9, size: 0.12 },
		moons: [
			{ dist: 0.95, speed: 0.9, phase: 0.5, incline: -0.3, size: 0.03, look: 'craters', color: '#f49ad6' },
			{ dist: 1.32, speed: 0.55, phase: 3.6, incline: 0.18, size: 0.025, look: 'banded', color: '#9ce5ff' },
		],
	},
	{
		id: 'code',
		name: 'Code',
		path: '/code',
		blurb: 'Dev how-tos and opinions',
		orbit: { a: 0.385, e: 0.08, w: 3.35, speed: 0.33, phase: 5.15, size: 0.13 },
		moons: [
			{ dist: 0.9, speed: 0.8, phase: 2.0, incline: 0.25, size: 0.031, look: 'craters', color: '#a9e0f7' },
			{ dist: 1.25, speed: 0.5, phase: 5.0, incline: -0.15, size: 0.025, look: 'banded', color: '#7fb6ff' },
		],
	},
	{
		id: 'photos',
		name: 'Photos',
		path: '/photos',
		blurb: 'Photography portfolio',
		orbit: { a: 0.535, e: 0.03, w: 6.2, speed: 0.23, phase: 4.1, size: 0.11 },
		moons: [{ dist: 0.9, speed: 0.75, phase: 1.0, incline: -0.2, size: 0.027, look: 'craters', color: '#a8e2f8' }],
	},
	{
		id: 'sketches',
		name: 'Sketches',
		path: '/sketches',
		blurb: 'Drawings',
		orbit: { a: 0.635, e: 0.13, w: 5.6, speed: 0.15, phase: 6.0, size: 0.08 },
		moons: [{ dist: 0.95, speed: 0.85, phase: 4.0, incline: 0.3, size: 0.025, look: 'banded', color: '#ddd0ff' }],
	},
	{
		id: 'notes',
		name: 'Notes',
		path: '/notes',
		blurb: 'Opinion and personal pieces',
		orbit: { a: 0.79, e: 0.03, w: 1.15, speed: 0.13, phase: 0.05, size: 0.09 },
		moons: [{ dist: 0.95, speed: 0.7, phase: 2.5, incline: -0.25, size: 0.027, look: 'banded', color: '#ffc48f' }],
	},
	{
		id: 'archive',
		name: 'Archive',
		path: '/archive',
		blurb: 'News reposts from 2006 to 2009',
		orbit: { a: 0.82, e: 0.22, w: 4.55, speed: 0.085, phase: 4.85, size: 0.06 },
		moons: [{ dist: 1.05, speed: 0.6, phase: 0.8, incline: 0.2, size: 0.024, look: 'craters', color: '#b9bbdc' }],
	},
];

export const SUN = { id: 'about', name: 'About', path: '/about' } as const;

/**
 * sessionStorage: id of the last section or About page visited; the home system opens with that body in front.
 * Here rather than in src/world/system.ts so pages that never show the system need not load it.
 */
export const LAST_BODY_KEY = 'world:last-body';

/** Sun diameter as a fraction of R (src/world/orbit.ts). */
export const SUN_SIZE = 0.26;

const MOVIES = ['movies', 'tv', 'videogame'];
const CODE = ['.net', 'sql', 'js', 'devops', 'development', 'mdx'];
const ARCHIVE = ['science', 'mysteries', 'history'];
const TECH_LIKE = ['tech', 'diy'];

/** Provisional tag-to-section mapping; first match wins. */
export function sectionForPost(post: { tags: string[]; pubDate: Date }): SectionId {
	const tags = post.tags.map((t) => t.toLowerCase());
	const has = (list: string[]) => tags.some((t) => list.includes(t));
	const modern = post.pubDate.getUTCFullYear() >= 2008;

	if (tags.includes('sketch')) return 'sketches';
	if (has(MOVIES)) return 'movies';
	if (has(CODE) || (has(TECH_LIKE) && modern)) return 'code';
	if (has(ARCHIVE) || (has(TECH_LIKE) && !modern)) return 'archive';
	return 'notes';
}
