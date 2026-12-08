# nareshjois.com

Personal website and blog for Naresh Jois.

## Tech Stack

- [Astro](https://astro.build) - Static site generator
- [React](https://react.dev) - UI components
- [Tailwind CSS](https://tailwindcss.com) - Styling
- [Motion](https://motion.dev) - Animations
- [MDX](https://mdxjs.com) - Content authoring

## Project Structure

```
├── public/           # Static assets
├── src/
│   ├── components/
│   │   ├── world/    # The solar system: home system, dock, sky, passing visitors, motion switch
│   │   │   └── art/  # Inline SVG artwork: the sun, planets, moons and the belt's rocks
│   │   └── ui/       # Shared React components
│   ├── content/      # Blog posts (MDX/Markdown)
│   ├── layouts/      # Page layouts (World.astro is the shared layout and page travel)
│   ├── pages/        # Route pages (home, section pages, About, posts)
│   ├── world/        # Client scripts: orbit maths, asteroid belt, home system, first-visit formation entrance, visitors, motion preference
│   ├── sections.ts   # The six sections (five planets and the Archive asteroid belt): names, paths, orbits, and which posts go where
│   └── consts.ts     # Site configuration
├── astro.config.mjs
└── package.json
```

## Development

```sh
# Install dependencies
bun install

# Start dev server
bun dev

# Build for production
bun build

# Preview production build
bun preview
```

## License

All rights reserved.

## Photos

The Photos section (`/photos/`) is a globe of the places photos were taken and a wall of every
photo; each photo has its own page (`/photos/<id>/`). The pictures live in the Cloudflare R2
bucket `nareshjois-photos`, served at `https://photos.nareshjois.com` (override with
`PUBLIC_PHOTOS_BASE`). The repository only holds their data, `src/data/photos.json`.

### Adding photos

1. Put the originals (JPEG or PNG; export HEIC as JPEG first) in `photos/` at the repo root. It is
   one flat folder and is not committed.
2. Optionally describe them in `photos/photos.yml` (below).
3. Check what will happen: `bun run photos:sync --dry-run`. Variants are made in `.photos-cache/`
   and the result is written to `.photos-cache/photos.json`; nothing is uploaded and
   `src/data/photos.json` is not touched.
4. Run `bun run photos:sync`. It uploads what is new (wrangler must be logged in to the Cloudflare
   account that owns the bucket: `./node_modules/.bin/wrangler whoami`), then rewrites
   `src/data/photos.json`. If it ends with errors, fix them and run it again: a photo whose upload
   failed stays in the file marked `"uploaded": false` and the built site leaves it out until a
   later run uploads it; a photo that could not be read keeps its previous entry.
5. Commit `src/data/photos.json` and deploy.

Re-running is safe and skips what is already done; photos are recognised by their content, so
renaming a file changes nothing. A photo whose file is removed (or hidden) leaves the data file;
its objects stay in the bucket and are listed until you run `bun run photos:sync --prune`.
An edited file counts as a new photo with a new id; an id once used is never given to another
photo (the ids handed out are remembered in `.photos-cache/sync-state.json`).
`bun run photos:sync --help` lists the options.

What is read from each file: the date taken, camera, lens, focal length, aperture, shutter, ISO,
GPS position and size. Positions are rounded to about 1 km; nothing more precise is kept, and the
web variants carry no metadata at all. Photos within about 150 km of each other make one place.

### photos/photos.yml

Everything is optional. Entries are keyed by file name (case does not matter); `rules` apply
to every file their `match` pattern fits (`*`, `?`, `[abc]` and `{a,b}`, or a `/regular
expression/`), in order, before the file's own entry.

```yaml
rules:
  - match: "IMG_20240*"          # one pattern, or a list of them
    place: Hampi
    lat: 15.33
    lon: 76.46

DSCF1001.jpg:
  title: Boulders at first light  # without a title, a photo has none
  caption: The valley goes orange for four minutes.
  place: Hampi
  coords: 15.33, 76.46            # or lat: / lon:
  date: 2024-02-14 07:10          # overrides the camera's date
IMG_1234.jpg:
  hide: true                      # leave it out of the site
```

A photo with coordinates but no place name still gets a pin; its chip is named after the nearest
named place ("Near Hampi") or "Elsewhere".

### Developing without the bucket

In development the site loads pictures from `/_photos/...`, served from `.photos-cache/` when the
variant is there (`src/plugins/photos-dev.mjs`, dev only). To work with a set of photos without
touching the committed data file, make a dry run (it writes `.photos-cache/photos.json`) and point
the dev server at it:

```sh
bun run photos:sync --dry-run
PHOTOS_DATA=.photos-cache/photos.json bun dev
```

The dev server shows photos not uploaded yet; a build leaves them out.
