import type { GlobeHandle, PinPlace } from './globe';
import { placesIn, WALL_KEY } from './route';

/**
 * The Photos page in the browser: choosing a place (a chip, or a pin on the globe) filters the
 * wall in place, without reloading; choosing it again shows everything. The choice is kept in the
 * URL (/photos/?place=hampi, or several: ?place=hampi,coorg for a pin that gathers nearby places),
 * so it can be shared and comes back with the back and forward buttons (PhotosPage.astro keeps
 * the client router from reloading the page for those). Photo links carry it, so
 * a photo's previous and next stay within the place.
 *
 * The globe (src/photos/globe.ts, with its map) is loaded separately, only here.
 */

const WALL_PATH = '/photos/';
const count = (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`;

function listLabels(labels: string[]): string {
	if (labels.length <= 1) return labels[0] ?? '';
	return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

export interface WallHandle {
	/** Take the choice from the URL again (back or forward between two choices on this page). */
	sync(): void;
	destroy(): void;
}

export function mountWall(root: HTMLElement): WallHandle {
	const chips = [...root.querySelectorAll<HTMLAnchorElement>('[data-place-chip]')];
	const thumbs = [...root.querySelectorAll<HTMLAnchorElement>('[data-photo-thumb]')];
	const years = [...root.querySelectorAll<HTMLElement>('[data-photo-year]')];
	const status = root.querySelector<HTMLElement>('[data-photos-status]');
	const total = Number(root.dataset.total ?? thumbs.length);
	const labelOf = new Map(chips.map((c) => [c.dataset.placeChip!, c.dataset.label ?? c.dataset.placeChip!]));
	const known = (slug: string) => labelOf.has(slug);
	const ac = new AbortController();
	const { signal } = ac;

	let selected: string[] = [];
	let globe: GlobeHandle | null = null;
	let destroyed = false;
	/** The choice the status line describes: at first, the one the page was built with. */
	let statusKey = root.dataset.place ?? '';

	function render() {
		const on = new Set(selected);
		const query = selected.length ? `?place=${selected.join(',')}` : '';
		let shown = 0;
		for (const t of thumbs) {
			const visible = !on.size || on.has(t.dataset.place ?? '');
			t.hidden = !visible;
			if (visible) {
				shown++;
				t.href = `/photos/${t.dataset.photoThumb}/${query}`;
			}
		}
		for (const year of years) {
			const n = year.querySelectorAll('[data-photo-thumb]:not([hidden])').length;
			year.hidden = n === 0;
			const c = year.querySelector('[data-year-count]');
			if (c) c.textContent = count(n);
		}
		for (const chip of chips) {
			if (on.has(chip.dataset.placeChip!)) chip.setAttribute('aria-current', 'true');
			else chip.removeAttribute('aria-current');
		}
		// The live region is only rewritten when the choice really changed (not when the page's own markup already says it).
		const key = selected.join(',');
		if (status && key !== statusKey) {
			statusKey = key;
			status.textContent = '';
			const text = document.createElement('span');
			if (!on.size) text.textContent = `All ${count(total)}`;
			else {
				text.textContent = `${count(shown)} from ${listLabels(selected.map((s) => labelOf.get(s)!))}`;
			}
			status.append(text);
			if (on.size) {
				const clear = document.createElement('button');
				clear.type = 'button';
				clear.textContent = 'clear';
				clear.dataset.statusClear = '';
				status.append(' · ', clear);
			}
		}
		globe?.setSelected(selected);
	}

	/** Choose places (an empty list shows everything) and keep the choice in the URL. */
	function choose(next: string[], opts: { push: boolean; turn: boolean }) {
		selected = next.filter(known);
		render();
		if (opts.turn) globe?.turnTo(selected);
		if (opts.push) {
			const url = new URL(WALL_PATH, location.href);
			if (selected.length) url.searchParams.set('place', selected.join(','));
			const href = url.pathname + url.search.replace(/%2C/gi, ',');
			if (href !== location.pathname + location.search) {
				// Shaped like the client router's own entries, so it can come back to them.
				const state = history.state ?? {};
				history.pushState({ ...state, index: (state.index ?? 0) + 1, scrollX, scrollY }, '', href);
			}
		}
	}

	/** Toggle: a place already chosen on its own is cleared. */
	function pick(slugs: string[]) {
		const same = slugs.length === selected.length && slugs.every((s) => selected.includes(s));
		choose(same ? [] : slugs, { push: true, turn: !same });
	}

	root.addEventListener(
		'click',
		(e) => {
			const target = e.target as Element;
			if (target.closest('[data-status-clear]')) {
				e.preventDefault();
				choose([], { push: true, turn: false });
				return;
			}
			const chip = target.closest<HTMLAnchorElement>('[data-place-chip]');
			if (chip) {
				if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e as MouseEvent).button !== 0) return;
				e.preventDefault();
				pick([chip.dataset.placeChip!]);
				return;
			}
			const thumb = target.closest<HTMLAnchorElement>('[data-photo-thumb]');
			const me = e as MouseEvent;
			if (thumb && !me.metaKey && !me.ctrlKey && !me.shiftKey && !me.altKey && me.button === 0) {
				// A note for the photo's page: its close button can go back here (src/photos/viewer.ts).
				try {
					sessionStorage.setItem(WALL_KEY, '1');
				} catch {
					// storage unavailable: the photo's close button navigates instead of going back
				}
			}
		},
		{ signal },
	);

	try {
		sessionStorage.removeItem(WALL_KEY);
	} catch {
		// nothing to clear
	}

	// The place to start with: this place's own page, or the URL's ?place=.
	selected = (root.dataset.place ? [root.dataset.place] : placesIn(new URL(location.href))).filter(known);
	render();

	// The globe: drawn once its script and map have loaded, and only if the page is still here.
	const stage = root.querySelector<HTMLElement>('[data-globe-stage]');
	const data = root.querySelector<HTMLScriptElement>('[data-globe-places]');
	if (stage && data) {
		const places = JSON.parse(data.textContent || '[]') as PinPlace[];
		import('./globe').then(({ mountGlobe }) => {
			if (destroyed) return;
			globe = mountGlobe(stage, places, {
				selected,
				onPick: (slugs) => pick(slugs),
			});
		}).catch(() => {
			// the globe's script did not load (offline): the chips still filter the wall
		});
	}

	return {
		sync() {
			const next = placesIn(new URL(location.href)).filter(known);
			const same = next.length === selected.length && next.every((s) => selected.includes(s));
			if (!same) choose(next, { push: false, turn: true });
		},
		destroy() {
			destroyed = true;
			ac.abort();
			globe?.destroy();
			globe = null;
		},
	};
}
