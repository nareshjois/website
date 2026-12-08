import type { APIRoute } from 'astro';
import { PHOTOS } from '../../photos/data';

/**
 * Every photo in wall order with its place, size and variants: a photo page opened with a place
 * filter (/photos/<id>/?place=…) fetches this once to find its previous and next within the place
 * (src/photos/viewer.ts). Entries are [id, place slug or "", width, height, AVIF widths, JPEG width].
 */
export const GET: APIRoute = () =>
	new Response(
		JSON.stringify(PHOTOS.map((p) => [p.id, p.placeSlug ?? '', p.width, p.height, p.widths, p.jpeg])),
		{ headers: { 'Content-Type': 'application/json' } },
	);
