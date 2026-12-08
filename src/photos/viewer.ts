import { navigate } from 'astro:transitions/client';
import { placesIn, WALL_KEY } from './route';
import { avifUrl, viewerSizes } from './urls';

/**
 * A photo's page in the browser, behaving like a viewer: ← and → (and the on-screen buttons, and
 * a sideways swipe) step to the newer and older photo, replacing this entry in the history so
 * the wall stays one step back; Escape and the close button return to the wall (back through the
 * history when the wall is the previous entry, otherwise by going there). The neighbours' pictures
 * and pages are fetched ahead, so a step is instant.
 *
 * With a place filter (/photos/<id>/?place=hampi), the neighbours are the place's: found in
 * /photos/order.json, fetched once.
 */

type Entry = [id: string, place: string, width: number, height: number, widths: number[], jpeg: number];
let order: Promise<Entry[]> | null = null;
const loadOrder = () =>
	(order ??= fetch('/photos/order.json')
		// On failure the list is empty, and the viewer keeps the page's unfiltered neighbours.
		.then((r) => (r.ok ? (r.json() as Promise<Entry[]>) : []))
		.catch(() => {
			order = null;
			return [];
		}));

const SWIPE_PX = 50;

const fromWall = () => history.state?.[WALL_KEY] === true;
function markPending() {
	try {
		sessionStorage.setItem(WALL_KEY, '1');
	} catch {
		// storage unavailable: the close button navigates to the wall instead of going back
	}
}

export function mountViewer(root: HTMLElement): () => void {
	const id = root.dataset.photoPage!;
	const url = new URL(location.href);
	const filter = placesIn(url);
	const query = filter.length ? `?place=${filter.join(',')}` : '';
	const wallHref = `/photos/${query}`;
	const ac = new AbortController();
	const { signal } = ac;
	let gone = false;

	// Opened from the wall (it left a note in sessionStorage): this history entry remembers it.
	let pending: string | null = null;
	try {
		pending = sessionStorage.getItem(WALL_KEY);
		sessionStorage.removeItem(WALL_KEY);
	} catch {
		pending = null;
	}
	if (pending && history.state) history.replaceState({ ...history.state, [WALL_KEY]: true }, '');

	const step = (dir: 'prev' | 'next') => root.querySelector<HTMLElement>(`[data-photo-step="${dir}"]`);
	const closers = [...root.querySelectorAll<HTMLAnchorElement>('[data-photo-close]')];
	for (const a of closers) a.href = wallHref;

	function preload(link: HTMLElement | null) {
		if (!link || !(link instanceof HTMLAnchorElement)) return;
		const { srcset, sizes } = link.dataset;
		if (srcset && sizes) {
			const img = new Image();
			img.decoding = 'async';
			img.sizes = sizes;
			img.srcset = srcset;
		}
		// The page too (the site does not turn on Astro's prefetching): a hint the browser fetches when idle.
		const href = link.href;
		if (!document.head.querySelector(`link[rel="prefetch"][href="${CSS.escape(href)}"]`)) {
			const hint = document.createElement('link');
			hint.rel = 'prefetch';
			hint.href = href;
			document.head.append(hint);
		}
	}

	/** Point a step button at a neighbour within the filter, or hide it at the end. */
	function aim(dir: 'prev' | 'next', entry: Entry | undefined) {
		const el = step(dir);
		if (!el) return;
		if (!entry) {
			el.hidden = true;
			return;
		}
		const [nid, , w, h, widths, jpeg] = entry;
		let link = el;
		if (!(el instanceof HTMLAnchorElement)) {
			link = document.createElement('a');
			link.className = el.className;
			link.dataset.photoStep = dir;
			link.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${dir === 'prev' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'}" /></svg>`;
			for (const attr of el.getAttributeNames()) if (attr.startsWith('data-astro-cid')) link.setAttribute(attr, '');
			el.replaceWith(link);
		}
		const a = link as HTMLAnchorElement;
		a.hidden = false;
		a.href = `/photos/${nid}/${query}`;
		a.rel = dir;
		a.setAttribute('aria-label', dir === 'prev' ? 'Previous photo (newer)' : 'Next photo (older)');
		const source = { id: nid, widths, jpeg };
		a.dataset.srcset = widths.map((x) => `${avifUrl(source, x)} ${x}w`).join(', ');
		a.dataset.sizes = viewerSizes(w / h, widths.at(-1)!);
	}

	const ready = filter.length
		? loadOrder().then((all) => {
				if (gone) return;
				const on = new Set(filter);
				const list = all.filter((e) => on.has(e[1]));
				const i = list.findIndex((e) => e[0] === id);
				// Not in the filter (or order.json failed to load, giving an empty list): the page's own unfiltered neighbours stay.
				if (i < 0) return;
				aim('prev', list[i - 1]);
				aim('next', list[i + 1]);
			})
		: Promise.resolve();
	ready.then(() => {
		if (gone) return;
		preload(step('next'));
		preload(step('prev'));
	});

	async function go(dir: 'prev' | 'next') {
		await ready;
		const link = step(dir);
		if (gone || !(link instanceof HTMLAnchorElement) || link.hidden) return;
		// The entry this step replaces was opened from the wall: so is the next one.
		if (fromWall()) markPending();
		navigate(link.href, { history: 'replace', sourceElement: link });
	}

	function close() {
		// Opened from the wall, and only stepped since (each step replaced this entry): the wall is one back.
		if (fromWall()) history.back();
		else navigate(wallHref);
	}

	root.addEventListener(
		'click',
		(e) => {
			const me = e as MouseEvent;
			if (me.metaKey || me.ctrlKey || me.shiftKey || me.altKey || me.button !== 0) return;
			const target = e.target as Element;
			const stepper = target.closest<HTMLAnchorElement>('a[data-photo-step]');
			if (stepper) {
				e.preventDefault();
				go(stepper.dataset.photoStep as 'prev' | 'next');
				return;
			}
			if (target.closest('[data-photo-close]')) {
				e.preventDefault();
				close();
			}
		},
		{ signal },
	);

	document.addEventListener(
		'keydown',
		(e) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
			const t = e.target;
			if (t instanceof Element && t.closest('input, textarea, select, [contenteditable]')) return;
			if (e.key === 'ArrowLeft') {
				e.preventDefault();
				go('prev');
			} else if (e.key === 'ArrowRight') {
				e.preventDefault();
				go('next');
			} else if (e.key === 'Escape') {
				e.preventDefault();
				close();
			}
		},
		{ signal },
	);

	// A sideways swipe on the photo: left for the next (older), right for the previous.
	const stage = root.querySelector<HTMLElement>('[data-photo-stage]');
	let swipe: { id: number; x: number; y: number } | null = null;
	stage?.addEventListener(
		'pointerdown',
		(e) => {
			if (e.pointerType === 'mouse' || !e.isPrimary) return;
			swipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
		},
		{ signal },
	);
	stage?.addEventListener(
		'pointerup',
		(e) => {
			if (!swipe || e.pointerId !== swipe.id) return;
			const dx = e.clientX - swipe.x;
			const dy = e.clientY - swipe.y;
			swipe = null;
			if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
			go(dx < 0 ? 'next' : 'prev');
		},
		{ signal },
	);
	stage?.addEventListener('pointercancel', () => (swipe = null), { signal });

	return () => {
		gone = true;
		ac.abort();
	};
}
