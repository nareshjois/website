export const TILT_MIN = 0.15;
export const TILT_MAX = 0.95;
export const TILT_DEFAULT = 0.36;
/** Angle nearest the viewer. */
export const FRONT = Math.PI / 2;
/**
 * Stacking: the sun (and the near half of the rings) sits at Z_SUN; a body at depth d (-1 back to
 * 1 front) at Z_SUN + Z_SPAN * d. Fine-grained, so the nearer of two close bodies is on top and
 * takes the press where their hit areas overlap.
 */
export const Z_SUN = 1000;
export const Z_SPAN = 500;

/** R is the largest orbit radius in px. */
export interface View {
	cx: number;
	cy: number;
	tilt: number;
	R: number;
}

export interface Projected {
	x: number;
	y: number;
	depth: number;
	scale: number;
	z: number;
	opacity: number;
}

export function clampTilt(tilt: number): number {
	return Math.min(TILT_MAX, Math.max(TILT_MIN, tilt));
}

/** Pass `tiltOverride` to size the system for a tilt the visitor has dragged to. */
export function layoutFor(width: number, height: number, tiltOverride?: number): View {
	const tilt = clampTilt(tiltOverride ?? (height > width ? (TILT_DEFAULT * height) / width : TILT_DEFAULT));
	const R = Math.min(width * 0.44, (height * 0.4) / tilt);
	return { cx: width / 2, cy: height / 2, tilt, R };
}

export function project(angle: number, radiusFraction: number, view: View): Projected {
	const depth = Math.sin(angle);
	return {
		x: view.cx + view.R * radiusFraction * Math.cos(angle),
		y: view.cy + view.R * radiusFraction * depth * view.tilt,
		depth,
		scale: 1 + 0.35 * depth,
		z: Math.round(Z_SUN + Z_SPAN * depth),
		opacity: depth < 0 ? 0.7 + 0.3 * (1 + depth) : 1,
	};
}

export function angleAt(phase: number, speed: number, t: number, rot: number): number {
	return phase + speed * t + rot;
}

/** The rot value that puts this body at FRONT at time t. */
export function rotToFront(phase: number, speed: number, t: number): number {
	return FRONT - phase - speed * t;
}

export function stepInertia(velocity: number): number {
	const next = velocity * 0.94;
	return Math.abs(next) < 1e-4 ? 0 : next;
}

export function clampDt(dtSeconds: number): number {
	return Math.max(0, Math.min(dtSeconds, 0.05));
}

export function isClick(movedPx: number): boolean {
	return movedPx <= 6;
}
