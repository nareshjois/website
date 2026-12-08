import records from 'virtual:photos-data';
import type { PhotoRecord } from './types';

/**
 * The photos (src/data/photos.json, written by `bun run photos:sync`; PHOTOS_DATA points the site
 * at another file), newest first, and the places they were taken: photos within about 150 km of
 * each other make one place. Build time only.
 */

export interface Photo extends PhotoRecord {
	/** The place it belongs to (Place.slug), if it has coordinates or a place name. */
	placeSlug?: string;
	year: number;
	/** "February 2026". */
	monthYear: string;
}

export interface Place {
	/** For the URL: /photos/?place=<slug> and /photos/place/<slug>/. */
	slug: string;
	/** Its name in the chips: the place name its photos give, else "Near <named place>" or "Elsewhere". */
	label: string;
	/** The place name its photos give, if any. */
	name?: string;
	/** Where its pin goes, if any of its photos has coordinates. */
	lat?: number;
	lon?: number;
	/** Newest first. */
	photos: Photo[];
}

/** Photos closer than this join one place. */
const MERGE_KM = 150;
/** An unnamed place this close to a named one is "Near <name>". */
const NEAR_KM = 600;
const EARTH_KM = 6371;
const RAD = Math.PI / 180;

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
	const dLat = (bLat - aLat) * RAD;
	const dLon = (bLon - aLon) * RAD;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * RAD) * Math.cos(bLat * RAD) * Math.sin(dLon / 2) ** 2;
	return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function slugify(text: string): string {
	return (
		text
			.normalize('NFKD')
			.replace(/[̀-ͯ]/g, '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '') || 'place'
	);
}

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** The photo's date (camera-local, no zone) as a UTC instant with the same wall-clock reading. */
export const photoDate = (p: Pick<PhotoRecord, 'date'>) => new Date(`${p.date.slice(0, 19)}Z`);
export const formatDay = (p: Pick<PhotoRecord, 'date'>) => DAY.format(photoDate(p));

/**
 * In the build, only photos whose pictures are in the bucket: a photo the sync has not uploaded
 * yet (`uploaded: false`) is left out, so the site never links to a missing picture. The dev
 * server shows them all, as it serves the pictures from .photos-cache/.
 */
const live = (records as PhotoRecord[]).filter((r) => import.meta.env.DEV || r.uploaded !== false);

export const PHOTOS: Photo[] = [...live]
	.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1))
	.map((r) => ({ ...r, year: Number(r.date.slice(0, 4)), monthYear: MONTH.format(photoDate(r)) }));

function buildPlaces(photos: Photo[]): Place[] {
	interface Group {
		seed?: [number, number];
		photos: Photo[];
		names: Map<string, number>;
	}
	const groups: Group[] = [];
	const addName = (g: Group, name?: string) => name && g.names.set(name, (g.names.get(name) ?? 0) + 1);

	// Photos with coordinates, newest first: each joins the first place whose first photo is within reach.
	for (const p of photos) {
		if (p.lat === undefined || p.lon === undefined) continue;
		let g = groups.find((g) => g.seed && distanceKm(g.seed[0], g.seed[1], p.lat!, p.lon!) <= MERGE_KM);
		if (!g) groups.push((g = { seed: [p.lat, p.lon], photos: [], names: new Map() }));
		g.photos.push(p);
		addName(g, p.place);
	}
	// The most common place name among its photos (ties: the newest photo's) names a place.
	const nameOf = (g: Group) => {
		let best: string | undefined;
		for (const p of g.photos) if (p.place && (!best || g.names.get(p.place)! > g.names.get(best)!)) best = p.place;
		return best;
	};
	// Photos with only a place name join the place of that name, or make one without a pin.
	for (const p of photos) {
		if (p.lat !== undefined && p.lon !== undefined) continue;
		if (!p.place) continue;
		const key = p.place.toLowerCase();
		let g = groups.find((g) => [...g.names.keys()].some((n) => n.toLowerCase() === key));
		if (!g) groups.push((g = { photos: [], names: new Map() }));
		g.photos.push(p);
		addName(g, p.place);
	}

	const places = groups.map((g) => {
		g.photos.sort((a, b) => photos.indexOf(a) - photos.indexOf(b));
		const located = g.photos.filter((p) => p.lat !== undefined && p.lon !== undefined);
		// The pin sits at the middle of the place's photos (averaged on the sphere).
		let lat: number | undefined;
		let lon: number | undefined;
		if (located.length) {
			let x = 0;
			let y = 0;
			let z = 0;
			for (const p of located) {
				x += Math.cos(p.lat! * RAD) * Math.cos(p.lon! * RAD);
				y += Math.cos(p.lat! * RAD) * Math.sin(p.lon! * RAD);
				z += Math.sin(p.lat! * RAD);
			}
			lat = Math.round((Math.atan2(z, Math.hypot(x, y)) / RAD) * 100) / 100;
			lon = Math.round((Math.atan2(y, x) / RAD) * 100) / 100;
		}
		return { name: nameOf(g), lat, lon, photos: g.photos };
	});

	// Unnamed places take the nearest named one's name ("Near Hampi"), or "Elsewhere".
	const named = places.filter((p) => p.name && p.lat !== undefined);
	const withLabels = places.map((p) => {
		if (p.name) return { ...p, label: p.name };
		let near: (typeof named)[number] | undefined;
		let best = NEAR_KM;
		for (const n of named) {
			const d = distanceKm(p.lat!, p.lon!, n.lat!, n.lon!);
			if (d < best) [near, best] = [n, d];
		}
		return { ...p, label: near ? `Near ${near.name}` : 'Elsewhere' };
	});

	// Most photos first, then by name; "Elsewhere" last. Slugs follow that order, so they are stable for the same photos.
	withLabels.sort(
		(a, b) =>
			Number(a.label === 'Elsewhere') - Number(b.label === 'Elsewhere') ||
			b.photos.length - a.photos.length ||
			a.label.localeCompare(b.label),
	);
	const used = new Set<string>();
	return withLabels.map((p) => {
		const base = slugify(p.label);
		let slug = base;
		for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
		used.add(slug);
		for (const photo of p.photos) photo.placeSlug = slug;
		return { slug, ...p };
	});
}

export const PLACES: Place[] = buildPlaces(PHOTOS);

/** Alt text: its title or caption, else where and when it was taken. */
export function altText(p: Photo): string {
	if (p.title) return p.title;
	if (p.caption) return p.caption;
	return p.place ? `Photo taken in ${p.place}, ${p.monthYear}` : `Photo, ${p.monthYear}`;
}

/** A name for a photo with no title: where and when. */
export const nameOf = (p: Photo) => p.title ?? (p.place ? `${p.place}, ${p.monthYear}` : `Photo, ${p.monthYear}`);

/** Camera, lens and exposure, only what is known. */
export function exposureParts(p: Photo): string[] {
	return [
		p.camera,
		p.lens,
		p.focalLength !== undefined ? `${p.focalLength} mm` : undefined,
		p.aperture !== undefined ? `f/${p.aperture}` : undefined,
		p.shutter !== undefined ? (p.shutter.endsWith('s') ? p.shutter : `${p.shutter} s`) : undefined,
		p.iso !== undefined ? `ISO ${p.iso}` : undefined,
	].filter((s): s is string => !!s);
}

export const photoPath = (id: string) => `/photos/${id}/`;
export const placePath = (slug: string) => `/photos/place/${slug}/`;
