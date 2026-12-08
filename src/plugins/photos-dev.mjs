// @ts-check
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_PHOTOS_BASE } from '../photos/config';

const PREFIX = '/_photos/';
const TYPES = { '.avif': 'image/avif', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

/**
 * Development only (`apply: 'serve'`, so nothing of it reaches the build): the site asks for
 * photos at /_photos/p/<id>/<file> (src/photos/config.ts). They are served from .photos-cache/
 * when `bun run photos:sync` has made them there, and otherwise redirected to the bucket.
 * @returns {import('vite').Plugin}
 */
export function photosDev() {
	const remote = (process.env.PUBLIC_PHOTOS_BASE || DEFAULT_PHOTOS_BASE).replace(/\/+$/, '');
	return {
		name: 'photos-dev',
		apply: 'serve',
		configureServer(server) {
			// The project's own .photos-cache/, wherever the dev server was started from (--root).
			const CACHE = path.resolve(server.config.root, '.photos-cache');
			server.middlewares.use((req, res, next) => {
				const url = req.url ?? '';
				if (!url.startsWith(PREFIX)) return next();
				const rel = decodeURIComponent(url.slice(PREFIX.length).split('?')[0]);
				const file = path.resolve(CACHE, rel);
				if (!file.startsWith(CACHE + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
					res.statusCode = 302;
					res.setHeader('Location', `${remote}/${rel}`);
					res.end();
					return;
				}
				res.setHeader('Content-Type', TYPES[/** @type {keyof typeof TYPES} */ (path.extname(file))] ?? 'application/octet-stream');
				res.setHeader('Cache-Control', 'no-cache');
				createReadStream(file).pipe(res);
			});
		},
	};
}
