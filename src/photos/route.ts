/**
 * Small pieces of the Photos pages' addresses, shared by the page travel (World.astro, on every
 * page, so kept tiny), the wall (src/photos/wall.ts) and the photo viewer (src/photos/viewer.ts).
 */

/**
 * A photo opened from the wall: a one-off note in sessionStorage left by the wall, which the
 * photo's page turns into a mark on its own history entry, so its close button can go back.
 */
export const WALL_KEY = 'photos:wall';

/** A photo's id from its page's URL (/photos/<YYYY-MM-DD-…>/), or undefined. */
export const photoAt = (url: URL) => /^\/photos\/(\d{4}-\d{2}-\d{2}-[^/]+)\/?$/.exec(url.pathname)?.[1];

/** The wall: /photos/, or one place's page (/photos/place/<slug>/). */
export const isWallAt = (url: URL) => /^\/photos(\/|\/place\/[^/]+\/?)?$/.test(url.pathname);

/** The places in a URL's ?place= (comma-separated), in order, without repeats. */
export function placesIn(url: URL): string[] {
	const raw = url.searchParams.get('place') ?? '';
	return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
}

/**
 * Called as soon as a wall is swapped in (World.astro, astro:after-swap), before it is shown: a
 * wall opened at /photos/?place=… is filtered from its first frame, so a photo coming back from
 * its page shrinks into the right spot. src/photos/wall.ts then takes over.
 */
export function prefilterWall(): void {
	const root = document.querySelector<HTMLElement>('[data-photos-page]');
	if (!root || root.dataset.place) return;
	const on = new Set(placesIn(new URL(location.href)));
	if (!on.size) return;
	const known = new Set([...root.querySelectorAll<HTMLElement>('[data-place-chip]')].map((c) => c.dataset.placeChip));
	if (![...on].some((s) => known.has(s))) return;
	for (const t of root.querySelectorAll<HTMLElement>('[data-photo-thumb]')) t.hidden = !on.has(t.dataset.place ?? '');
	for (const year of root.querySelectorAll<HTMLElement>('[data-photo-year]'))
		year.hidden = !year.querySelector('[data-photo-thumb]:not([hidden])');
}
