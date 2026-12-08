/** src/data/photos.json, or the file PHOTOS_DATA names (astro.config.mjs aliases it). */
declare module 'virtual:photos-data' {
	const records: import('./types').PhotoRecord[];
	export default records;
}
