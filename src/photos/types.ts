/**
 * One photo as the sync command (scripts/photos-sync.ts) writes it to src/data/photos.json.
 * Optional fields are left out when unknown. Coordinates are rounded to 2 decimal places (about
 * 1 km): precise positions are never written.
 */
export interface PhotoRecord {
	/** `YYYY-MM-DD-<slug>`, stable across runs; also its page (/photos/<id>/) and its folder in the bucket. */
	id: string;
	/** When it was taken, camera-local time, `YYYY-MM-DDTHH:mm:ss`. */
	date: string;
	title?: string;
	caption?: string;
	place?: string;
	lat?: number;
	lon?: number;
	/** Pixel size, upright (EXIF orientation applied). */
	width: number;
	height: number;
	/** AVIF variants' widths, smallest first. */
	widths: number[];
	/** The JPEG fallback's width. */
	jpeg: number;
	/** A tiny blurred WebP, as a data URI, shown until the photo loads. */
	placeholder: string;
	/** Dominant colour, `#rrggbb`. */
	color: string;
	camera?: string;
	lens?: string;
	/** Focal length in mm. */
	focalLength?: number;
	/** f-number. */
	aperture?: number;
	/** Exposure time as written, e.g. `1/250` or `2s`. */
	shutter?: string;
	iso?: number;
	/** SHA-256 of the original file (first 16 hex digits): how a source is recognised between runs. */
	hash: string;
	/** True once every variant is in the bucket. */
	uploaded: boolean;
}
