import { DEFAULT_PHOTOS_BASE, DEV_PHOTOS_PATH, objectKey } from './config';

/**
 * A photo's picture addresses, for the server and the browser alike. In development they go
 * through /_photos (served from .photos-cache/ by src/plugins/photos-dev.mjs); in the build,
 * to the bucket's public address (PUBLIC_PHOTOS_BASE, or photos.nareshjois.com).
 */
const BASE = import.meta.env.DEV
	? DEV_PHOTOS_PATH
	: ((import.meta.env.PUBLIC_PHOTOS_BASE as string | undefined) || DEFAULT_PHOTOS_BASE).replace(/\/+$/, '');

/** What is needed to address a photo's variants. */
export interface PhotoSource {
	id: string;
	widths: number[];
	jpeg: number;
}

export const avifUrl = (p: PhotoSource, width: number) => `${BASE}/${objectKey(p.id, width, 'avif')}`;
export const jpegUrl = (p: PhotoSource) => `${BASE}/${objectKey(p.id, p.jpeg, 'jpg')}`;
export const avifSrcset = (p: PhotoSource) => p.widths.map((w) => `${avifUrl(p, w)} ${w}w`).join(', ');
/** The smallest variant, for small previews (a globe pin). */
export const smallestAvif = (p: PhotoSource) => avifUrl(p, p.widths[0]);

/**
 * The large photo's `sizes` on its own page: it fills the width, up to the height the page leaves
 * it (src/pages/photos/[id].astro, --fit-h), and never past its largest variant.
 */
export const viewerSizes = (aspect: number, largest: number) =>
	`min(100vw, ${largest}px, calc((100vh - 13rem) * ${aspect.toFixed(4)}))`;
