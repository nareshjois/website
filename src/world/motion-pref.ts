export const STORAGE_KEY = 'animations-off';
export const EVENT_NAME = 'animations-off-change';

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

function prefersReducedMotion(): boolean {
	try {
		return typeof window !== 'undefined' && !!window.matchMedia?.(REDUCED_QUERY).matches;
	} catch {
		return false;
	}
}

/** The switch's last setting, for when storage is unavailable (private mode): it lasts as long as the page. */
let remembered: boolean | null = null;

export function getAnimationsOff(): boolean {
	if (typeof window === 'undefined') return false;
	try {
		return window.localStorage.getItem(STORAGE_KEY) === 'true';
	} catch {
		return remembered ?? false;
	}
}

export function applyMotionAttribute(): void {
	if (typeof document === 'undefined') return;
	document.documentElement.setAttribute('data-motion', motionAllowed() ? 'on' : 'off');
}

export function setAnimationsOff(off: boolean): void {
	if (typeof window === 'undefined') return;
	remembered = off;
	try {
		window.localStorage.setItem(STORAGE_KEY, String(off));
	} catch {
		// storage unavailable; the preference just won't persist
	}
	applyMotionAttribute();
	window.dispatchEvent(new CustomEvent<boolean>(EVENT_NAME, { detail: off }));
}

export function motionAllowed(): boolean {
	return !getAnimationsOff() && !prefersReducedMotion();
}

export function onMotionChange(cb: (allowed: boolean) => void): () => void {
	if (typeof window === 'undefined') return () => {};
	const handler = () => cb(motionAllowed());
	window.addEventListener(EVENT_NAME, handler);
	let mq: MediaQueryList | undefined;
	try {
		mq = window.matchMedia?.(REDUCED_QUERY);
	} catch {
		mq = undefined;
	}
	mq?.addEventListener?.('change', handler);
	return () => {
		window.removeEventListener(EVENT_NAME, handler);
		mq?.removeEventListener?.('change', handler);
	};
}
