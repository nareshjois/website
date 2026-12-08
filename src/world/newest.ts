import { getCollection } from 'astro:content';
import { PHOTOS, photoPath } from '../photos/data';
import { sectionForPost, type SectionId } from '../sections';

/**
 * The newest posts, at build time only (it reads the content collection): the home system's moons
 * link to each section's newest (SolarSystem.astro) and the Latest panel lists the newest of all
 * (Latest.astro), from this one list, so the two always agree.
 */
export interface NewestPost {
	/** The collection id (year/slug). */
	id: string;
	href: string;
	title: string;
	date: Date;
	section: SectionId;
}

/** Every post, newest first. */
export async function newestPosts(): Promise<NewestPost[]> {
	return (await getCollection('blog'))
		.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf())
		.map((post) => ({ id: post.id, href: `/blog/${post.id}/`, title: post.data.title, date: post.data.pubDate, section: sectionForPost(post.data) }));
}

/** A section's latest items, newest first, for its moons: its posts, or for Photos its newest photos. */
export function latestOf(posts: readonly NewestPost[], id: SectionId): { href: string; title: string }[] {
	return id === 'photos'
		? PHOTOS.map((p) => ({ href: photoPath(p.id), title: p.title ?? `Photo, ${p.monthYear}` }))
		: posts.filter((post) => post.section === id);
}
