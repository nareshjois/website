export type SectionId = 'movies' | 'code' | 'photos' | 'sketches' | 'notes' | 'archive';

export interface Section {
	id: SectionId;
	name: string;
	path: string;
	blurb: string;
	/** Placeholder colour until the illustrated planets arrive. */
	colour: string;
	/** radius: fraction of largest orbit; speed: rad/s; phase: start angle; size: diameter as fraction of largest orbit radius */
	orbit: { radius: number; speed: number; phase: number; size: number };
}

/** Orbit order, inner to outer. */
export const SECTIONS: readonly Section[] = [
	{ id: 'movies', name: 'Movies', path: '/movies', blurb: 'Film, TV and game writing', colour: '#d6307a', orbit: { radius: 0.31, speed: 0.5, phase: 0.4, size: 0.12 } },
	{ id: 'code', name: 'Code', path: '/code', blurb: 'Dev how-tos and opinions', colour: '#3b8fe0', orbit: { radius: 0.46, speed: 0.38, phase: 2.2, size: 0.13 } },
	{ id: 'photos', name: 'Photos', path: '/photos', blurb: 'Photography portfolio', colour: '#58c7ee', orbit: { radius: 0.61, speed: 0.3, phase: 4.0, size: 0.11 } },
	{ id: 'sketches', name: 'Sketches', path: '/sketches', blurb: 'Drawings', colour: '#9b5de5', orbit: { radius: 0.74, speed: 0.24, phase: 5.3, size: 0.08 } },
	{ id: 'notes', name: 'Notes', path: '/notes', blurb: 'Opinion and personal pieces', colour: '#f08ad0', orbit: { radius: 0.87, speed: 0.19, phase: 1.2, size: 0.09 } },
	{ id: 'archive', name: 'Archive', path: '/archive', blurb: 'News reposts from 2006 to 2009', colour: '#6a6fb5', orbit: { radius: 1.0, speed: 0.12, phase: 3.1, size: 0.06 } },
];

export const SUN = { id: 'about', name: 'About', path: '/about' } as const;

/** Sun diameter as a fraction of the largest orbit radius. */
export const SUN_SIZE = 0.26;

export function getSection(id: SectionId): Section {
	const section = SECTIONS.find((s) => s.id === id);
	if (!section) throw new Error(`Unknown section: ${id}`);
	return section;
}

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
