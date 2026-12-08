/**
 * Where the photos' web variants live, and how they are named. Shared by the site and by the
 * sync command (scripts/photos-sync.ts), so the two always agree on the keys.
 *
 * The bucket's objects are `p/<id>/<width>.avif` for every available width, plus one JPEG,
 * `p/<id>/<width>.jpg`, for browsers without AVIF and for social previews.
 */

/** Widths the sync command makes, smallest first (never upscaled: a width wider than the original is skipped). */
export const WIDTHS = [480, 1200, 2400] as const;
/** The JPEG fallback's width (or the original's, if narrower). */
export const JPEG_WIDTH = 1200;

/** The bucket's public address in production. Override with the PUBLIC_PHOTOS_BASE environment variable. */
export const DEFAULT_PHOTOS_BASE = 'https://photos.nareshjois.com';

/**
 * In development the site asks for `/_photos/...`: a dev-only middleware (astro.config.mjs) serves
 * it from `.photos-cache/` when the variant is there, and otherwise redirects to the bucket.
 */
export const DEV_PHOTOS_PATH = '/_photos';

export const objectKey = (id: string, width: number, ext: 'avif' | 'jpg') => `p/${id}/${width}.${ext}`;
