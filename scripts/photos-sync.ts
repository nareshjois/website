/**
 * bun run photos:sync — turn the originals in photos/ into the site's photo data and web variants.
 *
 * For every image in the folder: read its EXIF (date, camera, lens, exposure, GPS, size), apply
 * photos/photos.yml, make AVIF variants (480, 1200 and 2400 px wide, never upscaled), a 1200 px
 * JPEG fallback, a tiny blurred placeholder and a dominant colour, upload the variants to R2 with
 * wrangler, and write src/data/photos.json. Run with --help for the options; the README has the
 * sidecar format.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import exifr from 'exifr';
import { load as loadYaml } from 'js-yaml';
import sharp from 'sharp';
import { JPEG_WIDTH, objectKey, WIDTHS } from '../src/photos/config';
import type { PhotoRecord } from '../src/photos/types';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUCKET = 'nareshjois-photos';
const CACHE_CONTROL = 'public, max-age=31536000, immutable';
const WRANGLER = path.join(ROOT, 'node_modules/.bin/wrangler');
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif']);
const SIDECAR = 'photos.yml';
const PLACEHOLDER_WIDTH = 20;
const UPLOAD_CONCURRENCY = 4;

const HELP = `Usage: bun run photos:sync [options]

Reads the originals in photos/ (and photos/photos.yml, if present), makes web variants,
uploads them to the R2 bucket "${BUCKET}" and writes src/data/photos.json.

Options
  --dry-run        Do everything except upload: variants are made in .photos-cache/ and the
                   data is written to .photos-cache/photos.json (or --data), never to
                   src/data/photos.json.
  --prune          Delete bucket objects left behind by photos that were removed or replaced.
                   Without it they are only listed.
  --src <dir>      Folder of originals (default: photos).
  --data <file>    Data file to write (default: src/data/photos.json).
  --cache <dir>    Local variants folder (default: .photos-cache).
  -h, --help       Show this help.

Re-running is safe: photos already processed and uploaded are skipped (recognised by content).
A photo that fails to read or process keeps its previous entry; the run then exits with an error.`;

// ---------- arguments ----------

interface Options {
	dryRun: boolean;
	prune: boolean;
	src: string;
	data: string;
	/** --data was given (a dry run otherwise writes into the cache folder). */
	dataGiven: boolean;
	cache: string;
}

function parseArgs(argv: string[]): Options {
	const opts: Options = {
		dryRun: false,
		prune: false,
		src: path.join(ROOT, 'photos'),
		data: path.join(ROOT, 'src/data/photos.json'),
		dataGiven: false,
		cache: path.join(ROOT, '.photos-cache'),
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const value = () => {
			const v = argv[++i];
			if (!v || v.startsWith('--')) fail(`${arg} needs a value`);
			return path.resolve(process.cwd(), v);
		};
		if (arg === '-h' || arg === '--help') {
			console.log(HELP);
			process.exit(0);
		} else if (arg === '--dry-run') opts.dryRun = true;
		else if (arg === '--prune') opts.prune = true;
		else if (arg === '--src') opts.src = value();
		else if (arg === '--data') {
			opts.data = value();
			opts.dataGiven = true;
		}
		else if (arg === '--cache') opts.cache = value();
		else fail(`Unknown option ${arg}. Try --help.`);
	}
	return opts;
}

function fail(message: string): never {
	console.error(`✗ ${message}`);
	process.exit(1);
}

// ---------- sidecar ----------

/** What the sidecar can say about a photo. Every field is optional. */
interface SidecarFields {
	title?: string;
	caption?: string;
	place?: string;
	lat?: number;
	lon?: number;
	date?: string;
	hide?: boolean;
}

interface Rule extends SidecarFields {
	test: (file: string) => boolean;
	pattern: string;
}

interface Sidecar {
	rules: Rule[];
	files: Map<string, SidecarFields>;
	warnings: string[];
}

const FIELD_ALIASES: Record<string, keyof SidecarFields> = {
	title: 'title',
	caption: 'caption',
	description: 'caption',
	place: 'place',
	location: 'place',
	lat: 'lat',
	latitude: 'lat',
	lon: 'lon',
	lng: 'lon',
	long: 'lon',
	longitude: 'lon',
	date: 'date',
	hide: 'hide',
	hidden: 'hide',
};

/** A filename glob (`*`, `?`, `[abc]`, `{a,b}`) as a case-insensitive regular expression. A pattern starting and ending with `/` is a regular expression itself. */
function globTest(pattern: string): (file: string) => boolean {
	if (pattern.length > 2 && pattern.startsWith('/') && pattern.endsWith('/')) {
		const re = new RegExp(pattern.slice(1, -1), 'i');
		return (file) => re.test(file);
	}
	let re = '';
	for (let i = 0; i < pattern.length; i++) {
		const c = pattern[i];
		if (c === '*') re += '.*';
		else if (c === '?') re += '.';
		else if (c === '[') {
			const end = pattern.indexOf(']', i);
			if (end < 0) re += '\\[';
			else {
				re += `[${pattern.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
				i = end;
			}
		} else if (c === '{') {
			const end = pattern.indexOf('}', i);
			if (end < 0) re += '\\{';
			else {
				re += `(?:${pattern
					.slice(i + 1, end)
					.split(',')
					.map((s) => s.replace(/[.+^$()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.'))
					.join('|')})`;
				i = end;
			}
		} else re += c.replace(/[.+^$()|\\\]}]/g, '\\$&');
	}
	const compiled = new RegExp(`^${re}$`, 'i');
	return (file) => compiled.test(file);
}

/** Reads one entry's fields, forgiving about names and shapes ("coords: 15.33, 76.46" works too). */
function readFields(raw: unknown, where: string, warnings: string[]): SidecarFields {
	const out: SidecarFields = {};
	if (raw === null || raw === undefined) return out;
	if (typeof raw !== 'object' || Array.isArray(raw)) {
		warnings.push(`${where}: expected a set of fields, ignored`);
		return out;
	}
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		const k = key.toLowerCase().trim();
		if (k === 'match' || k === 'files' || k === 'pattern') continue;
		if (k === 'coords' || k === 'coordinates' || k === 'gps') {
			const nums = Array.isArray(value) ? value.map(Number) : String(value).split(/[\s,]+/).filter(Boolean).map(Number);
			if (nums.length === 2 && nums.every(Number.isFinite)) [out.lat, out.lon] = nums;
			else warnings.push(`${where}: could not read ${key} "${String(value)}"`);
			continue;
		}
		const field = FIELD_ALIASES[k];
		if (!field) {
			warnings.push(`${where}: unknown field "${key}", ignored`);
			continue;
		}
		if (field === 'lat' || field === 'lon') {
			const n = Number(value);
			if (Number.isFinite(n) && Math.abs(n) <= (field === 'lat' ? 90 : 180)) out[field] = n;
			else warnings.push(`${where}: ${key} "${String(value)}" is not a valid coordinate`);
		} else if (field === 'hide') {
			out.hide = value === true || /^(true|yes|1)$/i.test(String(value));
		} else if (field === 'date') {
			const d = value instanceof Date ? value.toISOString().slice(0, 19) : normaliseDate(String(value));
			if (d) out.date = d;
			else warnings.push(`${where}: date "${String(value)}" not understood (use YYYY-MM-DD or YYYY-MM-DD HH:MM)`);
		} else if (value !== null && value !== undefined && String(value).trim()) {
			out[field] = String(value).trim();
		}
	}
	return out;
}

async function readSidecar(src: string): Promise<Sidecar> {
	const sidecar: Sidecar = { rules: [], files: new Map(), warnings: [] };
	const file = path.join(src, SIDECAR);
	if (!existsSync(file)) return sidecar;
	let doc: unknown;
	try {
		doc = loadYaml(await readFile(file, 'utf8'));
	} catch (e) {
		fail(`${SIDECAR} could not be read: ${(e as Error).message}`);
	}
	if (doc === null || doc === undefined) return sidecar;
	if (typeof doc !== 'object' || Array.isArray(doc)) fail(`${SIDECAR} should be a set of entries (see the README)`);
	const { warnings } = sidecar;
	for (const [key, value] of Object.entries(doc as Record<string, unknown>)) {
		if (key === 'rules') {
			const list = Array.isArray(value) ? value : [];
			if (!Array.isArray(value)) warnings.push(`${SIDECAR}: "rules" should be a list, ignored`);
			list.forEach((rule, i) => {
				const r = (rule ?? {}) as Record<string, unknown>;
				const patterns = r.match ?? r.files ?? r.pattern;
				const list = (Array.isArray(patterns) ? patterns : [patterns]).filter((p) => typeof p === 'string' && p.trim()) as string[];
				if (!list.length) {
					warnings.push(`${SIDECAR}: rule ${i + 1} has no "match" pattern, ignored`);
					return;
				}
				const tests = list.map((p) => globTest(p.trim()));
				sidecar.rules.push({
					...readFields(rule, `${SIDECAR} rule ${i + 1}`, warnings),
					pattern: list.join(', '),
					test: (f) => tests.some((t) => t(f)),
				});
			});
		} else if (key === 'photos' && value && typeof value === 'object' && !Array.isArray(value)) {
			for (const [name, fields] of Object.entries(value as Record<string, unknown>))
				sidecar.files.set(name.toLowerCase(), readFields(fields, `${SIDECAR} ${name}`, warnings));
		} else {
			// A filename at the top level is fine too.
			sidecar.files.set(key.toLowerCase(), readFields(value, `${SIDECAR} ${key}`, warnings));
		}
	}
	return sidecar;
}

/** Batch rules first (in order, later ones win), then the photo's own entry. */
function sidecarFor(sidecar: Sidecar, file: string, used: Set<string>): SidecarFields {
	const out: SidecarFields = {};
	for (const rule of sidecar.rules) {
		if (!rule.test(file)) continue;
		const { test: _t, pattern: _p, ...fields } = rule;
		Object.assign(out, fields);
	}
	const own = sidecar.files.get(file.toLowerCase());
	if (own) {
		used.add(file.toLowerCase());
		Object.assign(out, own);
	}
	return out;
}

// ---------- reading a photo ----------

/** "2024:05:01 10:20:30", "2024-05-01", "2024-05-01 10:20" → "2024-05-01T10:20:30". */
function normaliseDate(raw: string): string | undefined {
	const m = /^(\d{4})[:\-/](\d{2})[:\-/](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(raw.trim());
	if (!m) return undefined;
	const [, y, mo, d, h = '00', mi = '00', s = '00'] = m;
	if (+y < 1900 || +mo < 1 || +mo > 12 || +d < 1 || +d > 31) return undefined;
	return `${y}-${mo}-${d}T${h}:${mi}:${s}`;
}

function localStamp(date: Date): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

function slugify(text: string): string {
	return text
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 60)
		.replace(/-+$/, '');
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;

function cameraName(make?: string, model?: string): string | undefined {
	const mk = make?.trim().replace(/\s+/g, ' ');
	const md = model?.trim().replace(/\s+/g, ' ');
	if (!md) return mk || undefined;
	if (!mk) return md;
	// "NIKON CORPORATION" + "NIKON D750" → "NIKON D750"; "Canon" + "Canon EOS R6" → "Canon EOS R6".
	const brand = mk.split(' ')[0].toLowerCase();
	return md.toLowerCase().startsWith(brand) ? md : `${mk} ${md}`;
}

function shutterText(seconds: number): string {
	if (seconds >= 1) return `${round1(seconds)}s`;
	return `1/${Math.round(1 / seconds)}`;
}

interface Read {
	date?: string;
	lat?: number;
	lon?: number;
	camera?: string;
	lens?: string;
	focalLength?: number;
	aperture?: number;
	shutter?: string;
	iso?: number;
	width: number;
	height: number;
}

async function readPhoto(buf: Buffer): Promise<Read> {
	const meta = await sharp(buf, { failOn: 'none' }).metadata();
	if (!meta.width || !meta.height) throw new Error('no pixel size');
	const turned = (meta.orientation ?? 1) >= 5;
	const read: Read = { width: turned ? meta.height : meta.width, height: turned ? meta.width : meta.height };
	let exif: Record<string, unknown> | undefined;
	try {
		exif = await exifr.parse(buf, { gps: true, reviveValues: false, translateValues: false, xmp: false, icc: false, iptc: false });
	} catch {
		exif = undefined;
	}
	if (!exif) return read;
	const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\0+$/, '') : undefined);
	const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
	read.date = [exif.DateTimeOriginal, exif.CreateDate, exif.DateTimeDigitized, exif.ModifyDate]
		.map((v) => (typeof v === 'string' ? normaliseDate(v) : undefined))
		.find(Boolean);
	read.camera = cameraName(str(exif.Make), str(exif.Model));
	read.lens = str(exif.LensModel) ?? str(exif.Lens);
	const focal = num(exif.FocalLength);
	read.focalLength = focal ? round1(focal) : undefined;
	const f = num(exif.FNumber);
	read.aperture = f ? round1(f) : undefined;
	const t = num(exif.ExposureTime);
	read.shutter = t ? shutterText(t) : undefined;
	read.iso = num(exif.ISO) ?? num(exif.ISOSpeedRatings);
	const lat = exif.latitude;
	const lon = exif.longitude;
	if (typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0)) {
		read.lat = lat;
		read.lon = lon;
	}
	return read;
}

// ---------- variants ----------

interface Variant {
	file: string;
	key: string;
	type: string;
}

const variantWidths = (width: number) => {
	const ws = WIDTHS.filter((w) => w <= width);
	return ws.length ? [...ws] : [width];
};

function variantsOf(cacheDir: string, id: string, widths: number[], jpeg: number): Variant[] {
	const dir = path.join(cacheDir, 'p', id);
	return [
		...widths.map((w) => ({ file: path.join(dir, `${w}.avif`), key: objectKey(id, w, 'avif'), type: 'image/avif' })),
		{ file: path.join(dir, `${jpeg}.jpg`), key: objectKey(id, jpeg, 'jpg'), type: 'image/jpeg' },
	];
}

/**
 * Writes the variants unless the cache already holds them for this exact source (a `.source`
 * file beside them records its hash). Outputs are auto-rotated and carry no metadata at all.
 */
async function makeVariants(buf: Buffer, hash: string, cacheDir: string, id: string, widths: number[], jpeg: number): Promise<boolean> {
	const dir = path.join(cacheDir, 'p', id);
	const marker = path.join(dir, '.source');
	const variants = variantsOf(cacheDir, id, widths, jpeg);
	if (existsSync(marker) && (await readFile(marker, 'utf8')).trim() === hash && variants.every((v) => existsSync(v.file))) return false;
	await rm(dir, { recursive: true, force: true });
	await mkdir(dir, { recursive: true });
	const base = sharp(buf, { failOn: 'none' }).rotate();
	for (const w of widths) {
		await base
			.clone()
			.resize({ width: w, withoutEnlargement: true })
			.avif({ quality: 55, effort: 4 })
			.toFile(path.join(dir, `${w}.avif`));
	}
	await base
		.clone()
		.resize({ width: jpeg, withoutEnlargement: true })
		.jpeg({ quality: 82, mozjpeg: true })
		.toFile(path.join(dir, `${jpeg}.jpg`));
	await writeFile(marker, `${hash}\n`);
	return true;
}

async function placeholderAndColour(buf: Buffer): Promise<{ placeholder: string; color: string }> {
	const small = await sharp(buf, { failOn: 'none' }).rotate().resize({ width: 64 }).toBuffer();
	const tiny = await sharp(small).resize({ width: PLACEHOLDER_WIDTH }).blur(0.6).webp({ quality: 40 }).toBuffer();
	const { dominant } = await sharp(small).stats();
	const hex = (n: number) => n.toString(16).padStart(2, '0');
	return {
		placeholder: `data:image/webp;base64,${tiny.toString('base64')}`,
		color: `#${hex(dominant.r)}${hex(dominant.g)}${hex(dominant.b)}`,
	};
}

// ---------- uploading ----------

class AuthError extends Error {}

function wrangler(args: string[]): Promise<{ ok: boolean; out: string }> {
	return new Promise((resolve) => {
		const child = spawn(WRANGLER, args, { cwd: ROOT, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
		let out = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (out += d));
		child.on('error', (e) => resolve({ ok: false, out: String(e) }));
		child.on('close', (code) => resolve({ ok: code === 0, out }));
	});
}

const AUTH_PATTERN = /not logged in|authentication|unauthori[sz]ed|\b10000\b|more than one account|account_id|login/i;

async function put(v: Variant): Promise<void> {
	const { ok, out } = await wrangler([
		'r2',
		'object',
		'put',
		`${BUCKET}/${v.key}`,
		'--file',
		v.file,
		'--content-type',
		v.type,
		'--cache-control',
		CACHE_CONTROL,
		'--remote',
	]);
	if (ok) return;
	const tail = out.trim().split('\n').slice(-4).join('\n');
	if (AUTH_PATTERN.test(out)) throw new AuthError(tail);
	throw new Error(tail);
}

async function del(key: string): Promise<void> {
	const { ok, out } = await wrangler(['r2', 'object', 'delete', `${BUCKET}/${key}`, '--remote']);
	if (ok) return;
	const tail = out.trim().split('\n').slice(-4).join('\n');
	if (AUTH_PATTERN.test(out)) throw new AuthError(tail);
	throw new Error(tail);
}

async function pool<T>(items: T[], size: number, run: (item: T) => Promise<void>): Promise<void> {
	const queue = [...items];
	let failure: unknown;
	await Promise.all(
		Array.from({ length: Math.min(size, queue.length) }, async () => {
			while (queue.length && !failure) {
				const item = queue.shift()!;
				try {
					await run(item);
				} catch (e) {
					failure = e;
				}
			}
		}),
	);
	if (failure) throw failure;
}

// ---------- data file ----------

/** Fixed key order and formatting, so the file diffs cleanly. */
const KEY_ORDER: (keyof PhotoRecord)[] = [
	'id',
	'date',
	'title',
	'caption',
	'place',
	'lat',
	'lon',
	'width',
	'height',
	'widths',
	'jpeg',
	'placeholder',
	'color',
	'camera',
	'lens',
	'focalLength',
	'aperture',
	'shutter',
	'iso',
	'hash',
	'uploaded',
];

function sortRecords(records: PhotoRecord[]): PhotoRecord[] {
	return [...records].sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1));
}

function serialise(records: PhotoRecord[]): string {
	if (!records.length) return '[]\n';
	const lines = sortRecords(records).map((r) => {
		const fields = KEY_ORDER.filter((k) => r[k] !== undefined).map((k) => `\t\t${JSON.stringify(k)}: ${JSON.stringify(r[k])}`);
		return `\t{\n${fields.join(',\n')}\n\t}`;
	});
	return `[\n${lines.join(',\n')}\n]\n`;
}

async function readData(file: string): Promise<PhotoRecord[]> {
	if (!existsSync(file)) return [];
	try {
		const data = JSON.parse(await readFile(file, 'utf8'));
		if (!Array.isArray(data)) throw new Error('not an array');
		return data as PhotoRecord[];
	} catch (e) {
		fail(`${path.relative(ROOT, file)} could not be read (${(e as Error).message}). Fix or delete it and re-run.`);
	}
}

async function writeData(file: string, records: PhotoRecord[]): Promise<void> {
	await mkdir(path.dirname(file), { recursive: true });
	// Written beside it and moved into place, so an interrupted run never leaves half a file.
	const tmp = `${file}.tmp`;
	await writeFile(tmp, serialise(records));
	await rename(tmp, file);
}

/** Bucket keys of photos that left the data file, waiting for --prune. Kept beside the local variants. */
async function readOrphans(cache: string): Promise<string[]> {
	const file = path.join(cache, 'r2-orphans.json');
	if (!existsSync(file)) return [];
	try {
		return JSON.parse(await readFile(file, 'utf8'));
	} catch {
		return [];
	}
}

async function writeOrphans(cache: string, keys: string[]): Promise<void> {
	await mkdir(cache, { recursive: true });
	await writeFile(path.join(cache, 'r2-orphans.json'), `${JSON.stringify([...new Set(keys)].sort(), null, '\t')}\n`);
}

/**
 * What the sync remembers between runs, beside the local variants: every id ever handed out (so a
 * new photo never takes a retired id whose objects were served as immutable) and which file had
 * which content last time (so a file that fails to read can keep its previous entry).
 */
interface SyncState {
	ids: string[];
	sources: Record<string, string>;
}

async function readState(cache: string): Promise<SyncState | undefined> {
	const file = path.join(cache, 'sync-state.json');
	if (!existsSync(file)) return undefined;
	try {
		const raw = JSON.parse(await readFile(file, 'utf8'));
		return { ids: Array.isArray(raw.ids) ? raw.ids : [], sources: raw.sources && typeof raw.sources === 'object' ? raw.sources : {} };
	} catch {
		return undefined;
	}
}

async function writeState(cache: string, state: SyncState): Promise<void> {
	await mkdir(cache, { recursive: true });
	const sources = Object.fromEntries(Object.entries(state.sources).sort(([a], [b]) => a.localeCompare(b)));
	await writeFile(path.join(cache, 'sync-state.json'), `${JSON.stringify({ ids: [...new Set(state.ids)].sort(), sources }, null, '\t')}\n`);
}

// ---------- main ----------

const rel = (p: string) => path.relative(process.cwd(), p) || '.';

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (!existsSync(opts.src)) fail(`No ${rel(opts.src)} folder. Put your originals there (it is not committed) and run again.`);

	// A dry run compares with the real data file but writes its result into the cache folder.
	const readFrom = opts.data;
	if (opts.dryRun && !opts.dataGiven) opts.data = path.join(opts.cache, 'photos.json');
	const previous = await readData(readFrom);
	const byHash = new Map(previous.map((r) => [r.hash, r]));
	const state = await readState(opts.cache);
	let orphans = await readOrphans(opts.cache);
	/**
	 * Every id handed out before, by this data file, by earlier runs (the state file) and by photos
	 * whose objects still wait in the bucket: a new photo never reuses one (its objects were served as immutable).
	 */
	const taken = new Set([
		...previous.map((r) => r.id),
		...(state?.ids ?? []),
		...orphans.map((k) => /^p\/([^/]+)\//.exec(k)?.[1]).filter((id): id is string => !!id),
	]);
	const sources: Record<string, string> = {};

	const sidecar = await readSidecar(opts.src);
	const usedEntries = new Set<string>();

	const names = (await readdir(opts.src)).filter((n) => !n.startsWith('.') && n !== SIDECAR).sort((a, b) => a.localeCompare(b));
	const records: PhotoRecord[] = [];
	const seen = new Set<string>();
	const added: string[] = [];
	const kept: string[] = [];
	const updated: string[] = [];
	const hidden: string[] = [];
	const skipped: string[] = [];
	const errors: string[] = [];
	/** Files still in the folder that could not be read or processed this run: they keep their previous entry. */
	const failed: { name: string; hash?: string }[] = [];
	let made = 0;

	console.log(`Photos in ${rel(opts.src)}${opts.dryRun ? ' (dry run: nothing is uploaded)' : ''}`);

	for (const name of names) {
		const file = path.join(opts.src, name);
		const info = await stat(file);
		if (!info.isFile()) {
			skipped.push(`${name} (a folder: photos/ is one flat folder)`);
			continue;
		}
		const ext = path.extname(name).toLowerCase();
		if (!IMAGE_EXT.has(ext)) {
			skipped.push(`${name} (not a photo this command reads)`);
			continue;
		}
		const fields = sidecarFor(sidecar, name, usedEntries);
		if (fields.hide) {
			hidden.push(name);
			continue;
		}
		let buf: Buffer;
		try {
			buf = await readFile(file);
		} catch (e) {
			failed.push({ name });
			errors.push(`${name}: could not be read: ${(e as Error).message}`);
			continue;
		}
		const hash = createHash('sha256').update(buf as unknown as Uint8Array).digest('hex').slice(0, 16);
		if (seen.has(hash)) {
			skipped.push(`${name} (the same picture as another file)`);
			continue;
		}
		let read: Read;
		try {
			read = await readPhoto(buf);
		} catch (e) {
			const heic = ext === '.heic' || ext === '.heif';
			if (heic && !byHash.has(hash)) skipped.push(`${name} (HEIC cannot be read by this build of sharp: export it as JPEG)`);
			else {
				failed.push({ name, hash });
				errors.push(`${name}: could not be read: ${(e as Error).message}`);
			}
			continue;
		}
		seen.add(hash);

		const old = byHash.get(hash);
		const date = fields.date ?? read.date ?? localStamp(info.mtime);
		const title = fields.title;
		let id = old?.id;
		if (!id) {
			const stem = slugify(title ?? path.basename(name, path.extname(name))) || 'photo';
			const baseId = `${date.slice(0, 10)}-${stem}`;
			id = baseId;
			for (let n = 2; taken.has(id); n++) id = `${baseId}-${n}`;
			taken.add(id);
		}
		// Sidecar coordinates win over the camera's; both are rounded to about 1 km before they are kept.
		const hasSidecarCoords = fields.lat !== undefined && fields.lon !== undefined;
		const lat = hasSidecarCoords ? fields.lat : read.lat;
		const lon = hasSidecarCoords ? fields.lon : read.lon;

		const widths = variantWidths(read.width);
		const jpeg = Math.min(JPEG_WIDTH, read.width);
		let look: { placeholder: string; color: string };
		try {
			if (await makeVariants(buf, hash, opts.cache, id, widths, jpeg)) made++;
			look = old?.placeholder && old.color ? { placeholder: old.placeholder, color: old.color } : await placeholderAndColour(buf);
		} catch (e) {
			failed.push({ name, hash });
			errors.push(`${name}: variants failed: ${(e as Error).message}`);
			continue;
		}
		sources[name] = hash;

		const record: PhotoRecord = {
			id,
			date,
			title,
			caption: fields.caption,
			place: fields.place,
			lat: lat === undefined ? undefined : round2(lat),
			lon: lon === undefined ? undefined : round2(lon),
			width: read.width,
			height: read.height,
			widths,
			jpeg,
			placeholder: look.placeholder,
			color: look.color,
			camera: read.camera,
			lens: read.lens,
			focalLength: read.focalLength,
			aperture: read.aperture,
			shutter: read.shutter,
			iso: read.iso,
			hash,
			uploaded: old?.uploaded === true,
		};
		records.push(record);
		if (!old) added.push(`${id}  ← ${name}`);
		else if (serialise([{ ...old }]) !== serialise([record])) updated.push(`${id}  ← ${name}`);
		else kept.push(id);
	}

	for (const key of sidecar.files.keys()) {
		if (!usedEntries.has(key)) sidecar.warnings.push(`${SIDECAR}: "${key}" matches no file in ${rel(opts.src)}`);
	}

	// A file that failed this run keeps its previous entry, unchanged: found by its content, or by its name last time.
	const current = new Set(records.map((r) => r.hash));
	const carried: PhotoRecord[] = [];
	let unknownFailure = false;
	for (const f of failed) {
		const prevHash = f.hash && byHash.has(f.hash) ? f.hash : state?.sources[f.name];
		const prev = prevHash ? byHash.get(prevHash) : undefined;
		if (prev) {
			if (!current.has(prev.hash)) {
				records.push(prev);
				carried.push(prev);
				current.add(prev.hash);
			}
			sources[f.name] = prev.hash;
		} else if (!state || f.name in state.sources) unknownFailure = true; // it may be one of the photos that look removed
	}

	// Photos whose source is gone (or hidden, or replaced by an edited file) leave the data file; their bucket objects become orphans.
	// Not while a failed file cannot be matched to its entry: it could be one of them, so they all stay until a clean run.
	let removed = previous.filter((r) => !current.has(r.hash));
	const deferred = unknownFailure ? removed : [];
	if (unknownFailure) {
		records.push(...removed);
		removed = [];
	}
	if (!opts.dryRun) {
		for (const r of removed) {
			if (r.uploaded) orphans.push(...variantsOf(opts.cache, r.id, r.widths, r.jpeg).map((v) => v.key));
			await rm(path.join(opts.cache, 'p', r.id), { recursive: true, force: true });
		}
	}
	orphans = [...new Set(orphans)].filter((key) => !records.some((r) => key.startsWith(`p/${r.id}/`)));

	// Upload what is not in the bucket yet, photo by photo; the data file is saved after each, so an interrupted run loses nothing.
	// A photo not uploaded yet stays in the data file marked so, and the built site leaves it out (src/photos/data.ts).
	const pending = records.filter((r) => !r.uploaded && !carried.includes(r) && !deferred.includes(r));
	const uploadedNow: string[] = [];
	let authProblem: string | undefined;
	await writeData(opts.data, records);
	if (!opts.dryRun) {
		for (const r of pending) {
			try {
				await pool(variantsOf(opts.cache, r.id, r.widths, r.jpeg), UPLOAD_CONCURRENCY, put);
				r.uploaded = true;
				uploadedNow.push(r.id);
				console.log(`  ↑ ${r.id}`);
				await writeData(opts.data, records);
			} catch (e) {
				if (e instanceof AuthError) {
					authProblem = e.message;
					break;
				}
				errors.push(`${r.id}: upload failed: ${(e as Error).message}`);
			}
		}
	}

	const pruned: string[] = [];
	if (opts.prune && orphans.length) {
		if (opts.dryRun) console.log('  (--prune ignored in a dry run)');
		else if (!authProblem) {
			for (const key of [...orphans]) {
				try {
					await del(key);
					pruned.push(key);
					orphans = orphans.filter((k) => k !== key);
				} catch (e) {
					if (e instanceof AuthError) {
						authProblem = e.message;
						break;
					}
					errors.push(`delete ${key} failed: ${(e as Error).message}`);
				}
			}
		}
	}
	if (!opts.dryRun) {
		await writeOrphans(opts.cache, orphans);
		await writeState(opts.cache, { ids: [...taken], sources });
	}
	await writeData(opts.data, records);

	// ---------- report ----------
	const list = (title: string, items: string[]) => {
		if (!items.length) return;
		console.log(`\n${title} (${items.length})`);
		for (const item of items) console.log(`  ${item}`);
	};
	list('Added', added);
	list('Updated (details changed)', updated);
	list('Hidden by photos.yml', hidden);
	list('Skipped', skipped);
	list(
		'Removed from the data file',
		removed.map((r) => r.id),
	);
	if (!opts.dryRun) list('Uploaded', uploadedNow);
	list('Deleted from the bucket', pruned);
	if (orphans.length && !pruned.length)
		list(`Left in the bucket by removed photos (delete with --prune${opts.dryRun ? ', not in a dry run' : ''})`, orphans);
	list(
		'Failed, kept as they were (fix and re-run)',
		carried.map((r) => r.id),
	);
	if (deferred.length)
		list('Not removed this run (a file that failed could be one of them)', deferred.map((r) => r.id));
	list('Warnings', sidecar.warnings);
	list('Errors', errors);

	const notUploaded = records.filter((r) => !r.uploaded).length;
	console.log(
		`\n${records.length} photo${records.length === 1 ? '' : 's'} in ${rel(opts.data)}: ${added.length} new, ${kept.length} unchanged, ${updated.length} updated, ${removed.length} removed; ${made} variant set${made === 1 ? '' : 's'} made in ${rel(opts.cache)}.`,
	);
	if (notUploaded) console.log(`${notUploaded} not uploaded yet${opts.dryRun ? ' (dry run)' : ''}.`);

	if (authProblem) {
		console.error(`\n✗ wrangler could not reach the bucket. Check \`wrangler whoami\` shows the right Cloudflare account, then re-run.\n${authProblem}`);
		process.exit(1);
	}
	if (errors.length) process.exit(1);
}

main().catch((e) => {
	console.error(`✗ ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
	process.exit(1);
});
