# Solar System World Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn nareshjois.com's home page and navigation into an illustrated, interactive tilted-orbit solar system whose planets are the site's sections.

**Architecture:** Pages are server-rendered Astro with real links; a vanilla TypeScript controller enhances the server-rendered system with one `requestAnimationFrame` loop that writes transforms. Pure modules (`sections`, `orbit`, `motion-pref`, `ambient`) hold all logic and have no DOM dependencies. Astro's client router plus the View Transitions API provide the fly-in and keep the dock in place.

**Tech Stack:** Astro 5.17, TypeScript, Tailwind v4, `motion` 12 (vanilla `animate`), inline SVG, Bun, GitButler for commits.

**Spec:** `docs/superpowers/specs/2026-12-08-solar-system-world-design.md` — read it before starting any task.

## Global Constraints

- Every page's content is in the server-rendered HTML. No page may wrap its content in a `client:only` island.
- Planets, sun and dock items are `<a href>` links. Animation is an enhancement over ordinary navigation.
- Only `transform` and `opacity` are animated per frame. The loop stops when the tab is hidden or the system is off-screen.
- Motion is off when localStorage `animations-off` is `"true"` or `prefers-reduced-motion: reduce` matches. Keep that storage key and the window event name `animations-off-change`.
- The sun is the logo's large purple "nj" sphere, unchanged. Planet colours come from the logo's blues, light blues, magentas and purples.
- All artwork is original inline SVG. Do not copy Kurzgesagt drawings or characters.
- Decorative sky, rings, stars and ambient events are `aria-hidden="true"` and never focusable.
- Post URLs (`/blog/<year>/<slug>/`) and `/blog` do not change.
- Section paths: `/movies`, `/code`, `/photos`, `/sketches`, `/notes`, `/archive`; About is `/about`.
- Orbit order, inner to outer: Movies, Code, Photos, Sketches, Notes, Archive.
- Commit with GitButler, not raw git: `but commit -b solar-system-world -m "<msg>" <paths>` (omit `-b` inside a linked worktree). Never commit `.DS_Store`.
- No TDD and no test framework (Naresh's instruction). Do not add vitest or `*.test.ts` files. Where a task lists reference cases, they describe the behaviour to match; check them with a throwaway `bun -e` snippet that is not committed.
- Every task with something visible ends with a preview-and-refine pass: run `bun run dev`, open the page in the browser preview, take screenshots at 1440×900 and 390×844, compare them with the spec, fix what looks or feels off, and repeat until nothing obvious remains. Include the final screenshots in the task report.
- Build check: `bun run build`.

## Review Focus

These are checked by reference cases or in the preview, in the task named.

1. **Unexpected tags.** A post with no tags, unknown tags, or tags in a different case must land in Notes or its correct section and never throw. (Task 1)
2. **Storage blocked.** With `localStorage`/`sessionStorage` throwing (private mode), motion defaults to on and nothing crashes. (Task 3)
3. **Drag versus click.** A drag that ends on a planet must not navigate; a tap with a few pixels of jitter must. (Task 2)
4. **Long pause.** After the tab is hidden for minutes, planets must not jump and ambient events must not burst. (Tasks 2 and 11)
5. **Small and odd viewports.** At 320 px wide, or after rotating a phone, every planet and its name stays on screen. (Task 2)

## File Structure

| File | Responsibility |
|---|---|
| `src/sections.ts` | The six sections, the sun, orbit parameters, post-to-section rule |
| `src/world/orbit.ts` | Projection, layout for a viewport, inertia, click-vs-drag, time clamp |
| `src/world/motion-pref.ts` | Read/write/observe the animations preference |
| `src/world/ambient.ts` | Pure scheduler for comets, UFOs and other passing events |
| `src/world/system.ts` | Browser controller for the home system (loop, drag, hover, parallax, entrance) |
| `src/world/ambient-stage.ts` | Draws scheduled ambient events into an SVG layer |
| `src/layouts/World.astro` | Shared shell: head, sky, dock or home chrome, footer, client router |
| `src/components/world/Sky.astro` | Layered illustrated sky (full and calm variants) |
| `src/components/world/Dock.astro` | Docked miniature system |
| `src/components/world/MotionSwitch.astro` | The animations switch |
| `src/components/world/SolarSystem.astro` | Server-rendered sun, planets, rings in a fixed arrangement |
| `src/components/world/Ambient.astro` | SVG symbols and layer for ambient events |
| `src/components/world/art/Sun.astro` | The logo's purple "nj" sphere |
| `src/components/world/art/LogoSatellites.astro` | The logo's small spheres, used only by the entrance |
| `src/components/world/art/Planet.astro` | Picks a planet drawing by section id |
| `src/components/world/art/planets/*.astro` | One flat illustrated planet each (six files) |
| `src/pages/[section].astro` | The six section pages |

Removed at the end: `src/components/Header.astro`, `src/components/HeaderLink.astro`, `src/components/ui/header.tsx`, `glass-switch.tsx`, `glass-tabs.tsx`, `glass-tooltip.tsx`, `background-gradient-animation.tsx`, `logo.tsx`.

---

## Stage A — a working world with placeholder art

### Task 0: Sync

- [ ] **Step 1:** Run `but pull`. Confirm `grep -n tags src/content.config.ts` prints the `tags` line (from nareshjois/website#7). If it does not, stop and report.

### Task 1: Sections and post mapping

**Files:**
- Create: `src/sections.ts`

**Interfaces — Produces:**

```ts
export type SectionId = 'movies' | 'code' | 'photos' | 'sketches' | 'notes' | 'archive';
export interface Section {
  id: SectionId; name: string; path: string; blurb: string;
  orbit: { radius: number; speed: number; phase: number; size: number };
}
export const SECTIONS: readonly Section[];           // orbit order, inner to outer
export const SUN: { id: 'about'; name: 'About'; path: '/about' };
export function getSection(id: SectionId): Section;
export function sectionForPost(post: { tags: string[]; pubDate: Date }): SectionId;
```

`radius` is a fraction of the largest orbit (0–1). `speed` is radians per second. `size` is the planet's diameter as a fraction of the largest orbit radius.

| id | name | blurb | radius | speed | phase | size |
|---|---|---|---|---|---|---|
| movies | Movies | Film, TV and game writing | 0.31 | 0.50 | 0.4 | 0.20 |
| code | Code | Dev how-tos and opinions | 0.46 | 0.38 | 2.2 | 0.22 |
| photos | Photos | Photography portfolio | 0.61 | 0.30 | 4.0 | 0.18 |
| sketches | Sketches | Drawings | 0.74 | 0.24 | 5.3 | 0.13 |
| notes | Notes | Opinion and personal pieces | 0.87 | 0.19 | 1.2 | 0.14 |
| archive | Archive | News reposts from 2006 to 2009 | 1.00 | 0.12 | 3.1 | 0.09 |

- [ ] **Step 1: Reference cases** (behaviour to match, written as assertions for precision; not a test file):

```ts
const d = (y: number) => new Date(`${y}-06-01`);
test('orbit order', () => expect(SECTIONS.map(s => s.id)).toEqual(['movies','code','photos','sketches','notes','archive']));
test('paths', () => SECTIONS.forEach(s => expect(s.path).toBe(`/${s.id}`)));
test.each([
  [['Sketch'], 2016, 'sketches'],
  [['Movies'], 2014, 'movies'], [['TV'], 2007, 'movies'], [['VideoGame'], 2021, 'movies'],
  [['.net'], 2009, 'code'], [['SQL'], 2011, 'code'], [['JS'], 2013, 'code'],
  [['DevOps'], 2020, 'code'], [['Development'], 2026, 'code'], [['MDX'], 2020, 'code'],
  [['Tech'], 2008, 'code'], [['DIY','Tech'], 2012, 'code'],
  [['Tech'], 2007, 'archive'], [['DIY','Tech'], 2006, 'archive'],
  [['Science'], 2007, 'archive'], [['Mysteries','History'], 2006, 'archive'],
  [['Thoughts','Science'], 2010, 'archive'],
  [['Random'], 2008, 'notes'], [['Meta'], 2026, 'notes'],
  [[], 2015, 'notes'], [['Something Else'], 2015, 'notes'],
  [['movies'], 2014, 'movies'], [['SCIENCE'], 2007, 'archive'],
] as const)('%j in %i -> %s', (tags, year, want) =>
  expect(sectionForPost({ tags: [...tags], pubDate: d(year) })).toBe(want));
test('photos is never assigned to a post', () => { /* run every case above, none returns 'photos' */ });
```

- [ ] **Step 2:** Implement `src/sections.ts`. `sectionForPost` compares tags case-insensitively and applies the spec's rules in this order, first match wins: Sketches, Movies, Code, Archive, Notes. The 2008 boundary uses `pubDate.getUTCFullYear() >= 2008`.
- [ ] **Step 3:** Check the reference cases with a throwaway `bun -e` snippet (not committed); all hold.
- [ ] **Step 4:** Commit: "Add sections config and post mapping".

### Task 2: Orbit maths

**Files:**
- Create: `src/world/orbit.ts`

**Interfaces — Produces:**

```ts
export const TILT_MIN = 0.15, TILT_MAX = 0.95, TILT_DEFAULT = 0.36;
export const FRONT = Math.PI / 2;                       // angle nearest the viewer
export interface View { cx: number; cy: number; tilt: number; R: number } // R = largest orbit radius in px
export interface Projected { x: number; y: number; depth: number; scale: number; z: number; opacity: number }
export function layoutFor(width: number, height: number): View;
export function project(angle: number, radiusFraction: number, view: View): Projected;
export function angleAt(phase: number, speed: number, t: number, rot: number): number;
export function rotToFront(phase: number, speed: number, t: number): number; // rot that puts this body at FRONT
export function clampTilt(tilt: number): number;
export function stepInertia(velocity: number): number;  // velocity * 0.94, 0 below 1e-4
export function clampDt(dtSeconds: number): number;     // min(dt, 0.05), never negative
export function isClick(movedPx: number): boolean;      // movedPx <= 6
```

Rules: `x = cx + R·rf·cos a`, `y = cy + R·rf·sin a·tilt`, `depth = sin a`, `scale = 1 + 0.35·depth`, `z = round(100 + 50·depth)` (the sun is z 100), `opacity = depth < 0 ? 0.7 + 0.3·(1 + depth) : 1`.

`layoutFor`: `cx = width/2`, `cy = height/2`; `tilt = clampTilt(height > width ? 0.36·height/width : 0.36)`; `R = min(width·0.44, (height·0.40)/tilt)`.

- [ ] **Step 1: Reference cases** (behaviour to match; not a test file):

```ts
const v = { cx: 400, cy: 300, tilt: 0.36, R: 300 };
test('front', () => { const p = project(FRONT, 1, v); expect(p.x).toBeCloseTo(400); expect(p.y).toBeCloseTo(408); expect(p.depth).toBeCloseTo(1); expect(p.scale).toBeCloseTo(1.35); expect(p.z).toBe(150); expect(p.opacity).toBe(1); });
test('back', () => { const p = project(-FRONT, 1, v); expect(p.y).toBeCloseTo(192); expect(p.scale).toBeCloseTo(0.65); expect(p.z).toBe(50); expect(p.opacity).toBeCloseTo(0.7); });
test('side', () => { const p = project(0, 0.5, v); expect(p.x).toBeCloseTo(550); expect(p.y).toBeCloseTo(300); expect(p.z).toBe(100); });
test('rotToFront', () => expect(Math.sin(angleAt(1.2, 0.19, 37, rotToFront(1.2, 0.19, 37)))).toBeCloseTo(1));
test('tilt clamps', () => { expect(clampTilt(0)).toBe(0.15); expect(clampTilt(2)).toBe(0.95); });
test('inertia decays to rest', () => { let x = 0.2; for (let i = 0; i < 400; i++) x = stepInertia(x); expect(x).toBe(0); });
test('dt clamp', () => { expect(clampDt(300)).toBe(0.05); expect(clampDt(-1)).toBe(0); expect(clampDt(0.016)).toBe(0.016); });
test('click threshold', () => { expect(isClick(0)).toBe(true); expect(isClick(6)).toBe(true); expect(isClick(7)).toBe(false); });
test.each([[320, 568], [390, 844], [844, 390], [768, 1024], [1440, 900], [2560, 1440]])(
  'all bodies fit %ix%i', (w, h) => {
    const view = layoutFor(w, h);
    for (const a of [0, FRONT, Math.PI, -FRONT]) {
      const p = project(a, 1, view);
      expect(p.x).toBeGreaterThanOrEqual(w * 0.04); expect(p.x).toBeLessThanOrEqual(w * 0.96);
      expect(p.y).toBeGreaterThanOrEqual(h * 0.08); expect(p.y).toBeLessThanOrEqual(h * 0.92);
    }
  });
test('portrait tilts closer to top-down', () => expect(layoutFor(390, 844).tilt).toBeGreaterThan(layoutFor(1440, 900).tilt));
```

- [ ] **Step 2:** Implement `src/world/orbit.ts` from the rules above.
- [ ] **Step 3:** Check the reference cases with a throwaway `bun -e` snippet (not committed); all hold.
- [ ] **Step 4:** Commit: "Add orbit maths".

### Task 3: Motion preference

**Files:**
- Create: `src/world/motion-pref.ts`

**Interfaces — Produces:**

```ts
export const STORAGE_KEY = 'animations-off';
export const EVENT_NAME = 'animations-off-change';
export function getAnimationsOff(): boolean;
export function setAnimationsOff(off: boolean): void;   // stores, sets <html data-motion>, dispatches EVENT_NAME with detail: off
export function motionAllowed(): boolean;               // !getAnimationsOff() && !prefers-reduced-motion
export function onMotionChange(cb: (allowed: boolean) => void): () => void; // fires on EVENT_NAME and on the media query changing
export function applyMotionAttribute(): void;           // <html data-motion="on" | "off">
```

- [ ] **Step 1: Reference cases** (behaviour to match; not a test file):
  - `getAnimationsOff()` is `false` with empty storage, `true` after `setAnimationsOff(true)`.
  - `setAnimationsOff(true)` writes `"true"` under `animations-off` and dispatches `animations-off-change` with `detail === true`.
  - `motionAllowed()` is `false` when the reduced-motion query matches even if storage is empty.
  - When `localStorage.getItem` and `setItem` throw, `getAnimationsOff()` returns `false`, `setAnimationsOff(true)` does not throw, and `motionAllowed()` returns `true`.
  - With `window` undefined, `getAnimationsOff()` returns `false`.
- [ ] **Step 2:** Implement the module; wrap every storage access in `try/catch`.
- [ ] **Step 3:** Check the reference cases with a throwaway `bun -e` snippet (not committed); all hold.
- [ ] **Step 4:** Commit: "Add motion preference module".

### Task 4: Shared layout, base sky, section pages

**Files:**
- Create: `src/layouts/World.astro`, `src/components/world/Sky.astro`, `src/components/world/MotionSwitch.astro`, `src/pages/[section].astro`
- Modify: `src/layouts/BlogPost.astro`, `src/pages/blog/[...slug].astro`, `src/pages/blog/index.astro`, `src/pages/about.astro`, `src/components/Footer.astro`, `src/styles/global.css`

**Interfaces:**
- Consumes: `SECTIONS`, `SectionId`, `sectionForPost`, `getSection` (Task 1); `applyMotionAttribute`, `setAnimationsOff`, `getAnimationsOff`, `onMotionChange` (Task 3).
- Produces:
  - `World.astro` props: `{ title: string; description: string; image?: ImageMetadata; type?: 'website' | 'article'; current?: SectionId | 'about' | null; home?: boolean }`. It renders `<html>`, `<head>` with `BaseHead` and an inline script calling the equivalent of `applyMotionAttribute()` before first paint, `<Sky variant={home ? 'full' : 'calm'} />`, a `<slot name="nav" />` position for the dock (Task 5), `<main><slot /></main>`, and `Footer`.
  - `Sky.astro` props: `{ variant: 'full' | 'calm' }`. In this task it is only the fixed purple-to-navy gradient (`rgb(108, 0, 162)` to `rgb(0, 17, 82)` at 40deg) plus the two `#001152` Safari edge strips copied from `background-gradient-animation.tsx`.
  - `MotionSwitch.astro`: a `<button role="switch" aria-checked>` labelled "Background animations" that calls `setAnimationsOff` and stays in sync through `onMotionChange`.
  - `BlogPost.astro` gains prop `section?: SectionId | 'about'` and passes it to `World` as `current`.
  - Section header sphere: an element with `data-header-sphere={id}` at the top of each section page (art arrives in Task 8).

- [ ] **Step 1:** Build `World.astro`, `Sky.astro`, `MotionSwitch.astro` as above. Delete the five `--animate-*` variables and the `moveHorizontal`, `moveInCircle`, `moveVertical` keyframes from `global.css`.
- [ ] **Step 2:** Rewrite `BlogPost.astro` to use `World` (keep the article card markup as is). In `blog/[...slug].astro` pass `section={sectionForPost(post.data)}`. In `about.astro` pass `section="about"`. Rewrite `blog/index.astro` to use `World` with `current={null}` and heading "All posts".
- [ ] **Step 3:** Create `src/pages/[section].astro`: `getStaticPaths` from `SECTIONS`; heading is the section name, blurb beneath; posts are `getCollection('blog')` filtered by `sectionForPost(post.data) === id`, newest first, rendered with the existing `BlogPostsGrid` (`client:load`, same serialisation as `blog/index.astro`); an "All posts" link to `/blog`. For `photos` render the line "Photos are coming soon." instead of the grid.
- [ ] **Step 4:** Add an "All posts" link to `Footer.astro`.
- [ ] **Step 5:** Run `bun run build`. Expected: succeeds and `dist/` contains `movies/index.html`, `code/`, `photos/`, `sketches/`, `notes/`, `archive/`.
- [ ] **Step 6:** Verify content without JavaScript: `grep -c 'Dhurandhar' dist/movies/index.html` prints at least 1, and `grep -c 'Misery Aesthetic' dist/blog/2026/dhurandhar-the-death-of-misery-asthetic/index.html` prints at least 1.
- [ ] **Step 7:** Verify counts: a throwaway script asserting the six filtered lists sum to the total post count and `photos` is 0.
- [ ] **Step 8:** Commit: "Add shared World layout and section pages".

### Task 5: The dock

**Files:**
- Create: `src/components/world/Dock.astro`
- Modify: `src/layouts/World.astro`
- Delete: `src/components/Header.astro`, `src/components/HeaderLink.astro`, `src/components/ui/header.tsx`, `src/components/ui/glass-switch.tsx`, `src/components/ui/glass-tabs.tsx`, `src/components/ui/glass-tooltip.tsx`

**Interfaces:**
- Consumes: `SECTIONS`, `SUN` (Task 1); `MotionSwitch` (Task 4).
- Produces: `Dock.astro` props `{ current: SectionId | 'about' | null }`. Markup: `<nav aria-label="Sections" data-dock>` containing, in order: a mini-sun link to `/` with `aria-label="Back to the solar system"`; one link per section with `data-body={id}`, its name as accessible text, and `aria-current="page"` when current; an "About" text link (`aria-current="page"` when current is `'about'`); the `MotionSwitch`. The current section's name is visible; other names show on hover and focus. Until Task 8, planets are flat circles in placeholder colours.

- [ ] **Step 1:** Build `Dock.astro`. Desktop: fixed at the top, centred. At widths of 640 px and below: fixed along the bottom edge with `padding-bottom: env(safe-area-inset-bottom)`, and `main` gets matching bottom padding.
- [ ] **Step 2:** In `World.astro` render `<Dock current={current ?? null} />` when `home` is not set; when `home` is set render only `MotionSwitch` fixed in the top-right corner.
- [ ] **Step 3:** Delete the six old header files. `grep -rn "glass-\|ui/header\|Header.astro\|HeaderLink" src` prints nothing.
- [ ] **Step 4:** `bun run build` succeeds. In the built HTML: `dist/movies/index.html` has exactly one `aria-current="page"` and it is on the Movies link; the Dhurandhar post page has it on Movies; `dist/about/index.html` has it on About; `dist/blog/index.html` has none; `dist/index.html` has no `data-dock`.
- [ ] **Step 5:** Browser check with `bun run dev` at 1280 px and 390 px wide: dock position, every link reachable by Tab in order, switch toggles and survives a reload.
- [ ] **Step 6:** Commit: "Replace tab bar with docked system".

### Task 6: The home system

**Files:**
- Create: `src/components/world/SolarSystem.astro`, `src/world/system.ts`
- Modify: `src/pages/index.astro`

**Interfaces:**
- Consumes: `SECTIONS`, `SUN`; everything from `orbit.ts`; `motionAllowed`, `onMotionChange`.
- Produces:
  - `SolarSystem.astro`: `<div data-system>` containing an `aria-hidden` SVG with one `<ellipse data-ring={id}>` per section; `<a data-body="about" href="/about">` for the sun; one `<a data-body={id} href={path}>` per section in orbit order, each with a visible name label. Positions are computed at build time with `project(angleAt(phase, speed, 0, 0), radius, …)` and written as inline percentages, so the page is a usable fixed arrangement with no JavaScript.
  - `system.ts`: `export function mountSystem(root: HTMLElement): () => void`. The returned function stops the loop and removes every listener.

- [ ] **Step 1:** Build `SolarSystem.astro` and use it in `index.astro` inside `<World home ...>`. Placeholder art: flat circles. `bun run build`; `dist/index.html` contains seven `data-body` links with correct `href`s.
- [ ] **Step 2:** Implement `mountSystem`:
  - On mount add `data-live` to the root and switch bodies from percentage positions to `transform: translate(x, y) scale(s)`, with `z-index` and `opacity` from `project`.
  - Each frame: `dt = clampDt(...)`; `t += dt · speedFactor`; apply `stepInertia` to rotation when not dragging; update rings' `rx`/`ry` when tilt or size changes.
  - Pointer drag on the root: horizontal movement adds `dx · 0.006` to rotation and sets velocity; vertical movement adds `dy · 0.002` to tilt through `clampTilt`. Track total movement; on `click`, call `preventDefault()` unless `isClick(moved)`.
  - Hover or focus on a body eases `speedFactor` toward 0.08 and scales that body by 1.2; leaving eases back to 1.
  - Pointer position offsets the view centre by up to 8 px horizontally and 5 px vertically, and sets CSS variables `--px`/`--py` on the root for the sky to use.
  - Recompute `layoutFor` on `resize` and orientation change.
  - Pause the loop on `visibilitychange` hidden and when an `IntersectionObserver` reports the root off-screen.
  - When `motionAllowed()` is false: do not run the loop; leave bodies in the fixed arrangement; hover still enlarges. React to `onMotionChange`.
- [ ] **Step 3:** In `index.astro` add a script that calls `mountSystem` on `astro:page-load` when `[data-system]` exists and calls the returned cleanup on `astro:before-swap`. (These events start firing in Task 7; until then also run once on load.)
- [ ] **Step 4:** Browser check at 1280×800 and 390×844: planets orbit and pass behind the sun; drag spins and coasts; vertical drag tilts; a drag ending on a planet does not navigate, a click does; hover and Tab focus slow the system; names stay on screen; switching animations off freezes the system immediately; with JavaScript disabled the fixed arrangement shows and links work.
- [ ] **Step 5:** Browser check: hide the tab for a minute, return; planets continue without a jump.
- [ ] **Step 6:** Commit: "Add interactive home system".

### Task 7: Travelling between pages

**Files:**
- Modify: `src/layouts/World.astro`, `src/components/world/SolarSystem.astro`, `src/components/world/Dock.astro`, `src/pages/[section].astro`, `src/pages/about.astro`, `src/world/system.ts`, `src/styles/global.css`

**Interfaces:**
- Consumes: `rotToFront` (Task 2).
- Produces: view-transition names `body-<id>` (`body-about` for the sun). On the home page each `[data-body]` carries its name; on a section or About page only the header sphere (`[data-header-sphere]`) carries it. sessionStorage key `world:last-body` holds the id of the last section or About page visited.

- [ ] **Step 1:** Add `<ClientRouter />` from `astro:transitions` to `World.astro`'s head. Give the dock `transition:name="dock"` with `transition:animate="none"` so it holds still visually while its markup is replaced. Do not use `transition:persist` on it: a persisted dock would keep the previous page's `aria-current`.
- [ ] **Step 2:** Apply the transition names as specified above. Add an About header sphere to `about.astro`.
- [ ] **Step 3:** In `global.css` define the motion: the named body grows from its orbit position into the header sphere over about 700 ms with an ease-in-out curve while the rest of the old page fades and scales back; the reverse on the way out; dock-to-dock navigation uses a shorter (about 350 ms) version. Under `html[data-motion="off"]` and `prefers-reduced-motion: reduce`, every view-transition animation is replaced by a 150 ms cross-fade.
- [ ] **Step 4:** Section and About pages write their id to `world:last-body` (inside `try/catch`). In `mountSystem`, if that key is set, start with `rot = rotToFront(...)` for that body so it is nearest, then clear the key.
- [ ] **Step 5:** Browser check in a Chromium browser: clicking a planet grows it into the section page; the mini sun returns to the system with that planet at the front; dock jumps between sections are quick, the dock does not flicker, and its highlighted item changes to the new section; back and forward buttons work; after ten navigations the home page still runs one loop (no speed-up, CPU steady). With animations off every change is a plain fade.
- [ ] **Step 6:** Browser check with view transitions unavailable (Firefox, or `document.startViewTransition` deleted): navigation still works with a fade.
- [ ] **Step 7:** `bun run build` passes. Commit: "Add fly-in travel between planets and sections".

**Stage A is shippable:** the site works end to end with placeholder circles and a plain gradient sky.

---

## Stage B — the illustrated world

### Task 8: Sun and planet artwork

**Files:**
- Create: `src/components/world/art/Sun.astro`, `src/components/world/art/Planet.astro`, `src/components/world/art/planets/{Movies,Code,Photos,Sketches,Notes,Archive}.astro`
- Modify: `src/components/world/SolarSystem.astro`, `src/components/world/Dock.astro`, `src/pages/[section].astro`, `src/pages/about.astro`, `src/world/system.ts`

**Interfaces — Produces:**
- `Sun.astro`: inline SVG of the logo's large purple sphere with the "nj" letters, taken from `src/assets/logo.svg` / `logo.tsx` with the satellite groups removed and gradient ids prefixed `sun-`. Props `{ glow?: boolean }`.
- `Planet.astro` props `{ id: SectionId }`; renders the matching drawing. Each drawing is a square-`viewBox` SVG that fills its container, readable at 20 px (dock) and 400 px (header), built from flat fills with at most one soft shade tone, and containing a group `data-shade` covering the unlit half.
- Drawings: Movies — ringed planet, ring reads as a film reel; Code — grid or circuit-like surface; Photos — lens/aperture-like swirl; Sketches — small moon with a pencil-like outline; Notes — small, warm, friendly planet; Archive — dusty cratered moon.

- [ ] **Step 1:** Extract `Sun.astro`. Compare it against `public/logo.png` in the browser: the sphere and letters match.
- [ ] **Step 2:** Draw the six planets using the logo's blues, light blues, magentas and purples, with one accent colour at most per planet.
- [ ] **Step 3:** Replace the placeholder circles in the system, dock, and header spheres. Keep all `data-*` hooks and transition names.
- [ ] **Step 4:** In `mountSystem`, rotate each planet's `[data-shade]` so the lit side faces the sun as it orbits.
- [ ] **Step 5:** Browser check: six planets are distinguishable at dock size; shading turns as planets orbit; fly-in still lines up; `bun run build` passes.
- [ ] **Step 6:** Commit: "Add sun and illustrated planets".

### Task 9: The layered sky

**Files:**
- Modify: `src/components/world/Sky.astro`, `src/styles/global.css`

**Interfaces — Consumes:** CSS variables `--px`/`--py` from `mountSystem`; `html[data-motion]`.

- [ ] **Step 1:** Build the `full` variant as fixed, `aria-hidden`, `pointer-events: none` layers, far to near: gradient; three to five distant galaxies (small spirals and smudges); two or three large flat nebula clouds; three star layers. Star and galaxy positions are generated at build time from a seeded generator so the sky is identical on every page and build.
- [ ] **Step 2:** Motion in CSS only: nebulae drift on 120–240 s loops; a subset of stars twinkle; each layer translates by `--px`/`--py` multiplied by a depth factor (galaxies 0.1, nebulae 0.2, stars 0.3/0.45/0.6). A soft glow sits behind the sun on the home page.
- [ ] **Step 3:** Build the `calm` variant: gradient, galaxies, nebulae and the farthest star layer only, no parallax, drift at half speed.
- [ ] **Step 4:** Under `html[data-motion="off"]` and reduced motion, every sky animation is paused.
- [ ] **Step 5:** Browser check: Chrome's performance panel shows no long tasks while idle on a post page; text contrast on post pages is unchanged; phone-width home page scrolls and drags smoothly.
- [ ] **Step 6:** Commit: "Add illustrated layered sky".

### Task 10: The entrance

**Files:**
- Create: `src/components/world/art/LogoSatellites.astro`
- Modify: `src/components/world/SolarSystem.astro`, `src/world/system.ts`
- Delete: `src/components/ui/logo.tsx`, `src/components/ui/background-gradient-animation.tsx`

**Interfaces:**
- Produces: sessionStorage key `world:entered`. `LogoSatellites.astro` renders the logo's small spheres in their logo positions around the sun, each `data-sat`, hidden unless the entrance runs.

- [ ] **Step 1:** Build `LogoSatellites.astro` from the satellite groups in `logo.tsx`.
- [ ] **Step 2:** In `mountSystem`, when motion is allowed, `world:entered` is unset and `world:last-body` is unset: show the logo arrangement, then over about 1.8 s move six satellites out along a spiral to their planets' starting positions while cross-fading each into its planet, fade any spare satellites, fade in rings and names, then start the loop. Use `animate` from `motion`. Set `world:entered`. Any pointer press or key press skips to the end state.
- [ ] **Step 3:** Delete `logo.tsx` and `background-gradient-animation.tsx`. `grep -rn "ui/logo\|background-gradient" src` prints nothing.
- [ ] **Step 4:** Browser check: first load in a new tab plays the entrance; reload and returning from a section do not; a click during the entrance skips it cleanly; with animations off there is no entrance.
- [ ] **Step 5:** `bun run build` passes. Commit: "Add logo-to-system entrance".

---

## Stage C — a living sky

### Task 11: Ambient scheduler

**Files:**
- Create: `src/world/ambient.ts`

**Interfaces — Produces:**

```ts
export type AmbientKind = 'shootingStar' | 'comet' | 'ufo' | 'satellite' | 'rocket';
export interface AmbientEvent { id: number; kind: AmbientKind; start: number; duration: number; seed: number }
export const DURATION: Record<AmbientKind, number>; // seconds: shootingStar 1.2, comet 9, ufo 12, satellite 20, rocket 10
export function createScheduler(opts: {
  rng: () => number; kinds?: AmbientKind[]; maxActive?: number; // default all kinds, 2
}): { tick(nowSeconds: number): AmbientEvent[] };              // returns the events active at `now`
```

Rules: the first event starts 3–8 s after the first `tick`. After each spawn the next is scheduled 4–14 s later. A spawn is skipped (and rescheduled) while `maxActive` events are active. Weights: shootingStar 40, comet 25, ufo 20, satellite 10, rocket 5. If `now` jumps forward by more than 30 s, drop all active events and schedule the next spawn 3–8 s after `now`.

- [ ] **Step 1: Reference cases** with a seeded deterministic `rng` (behaviour to match; not a test file):
  - Ticking every 0.1 s for 600 s: active count never exceeds 2; every gap between consecutive `start` values is between 4 and 14 s; every kind appears at least once; `shootingStar` is the most frequent and `rocket` the least.
  - Each event is returned for exactly its `DURATION` and never afterwards.
  - `kinds: ['shootingStar']` produces only shooting stars.
  - `maxActive: 1` never returns two events.
  - After ticking to 100 s then to 100 000 s: the result is empty, and continuing in 0.1 s steps produces the next event 3–8 s later, one at a time.
  - Ids are unique and increasing.
- [ ] **Step 2:** Implement `src/world/ambient.ts`.
- [ ] **Step 3:** Check the reference cases with a throwaway `bun -e` snippet (not committed); all hold.
- [ ] **Step 4:** Commit: "Add ambient event scheduler".

### Task 12: Comets, UFOs and visitors

**Files:**
- Create: `src/components/world/Ambient.astro`, `src/world/ambient-stage.ts`
- Modify: `src/layouts/World.astro`, `src/world/system.ts`

**Interfaces:**
- Consumes: `createScheduler`, `AmbientEvent`, `DURATION` (Task 11); `motionAllowed`, `onMotionChange`.
- Produces:
  - `Ambient.astro` props `{ variant: 'full' | 'calm' }`: a fixed, `aria-hidden` `<svg data-ambient={variant}>` with `<symbol>`s `amb-shooting-star`, `amb-comet`, `amb-ufo`, `amb-satellite`, `amb-rocket`, all original flat drawings.
  - `ambient-stage.ts`: `export function mountAmbient(layer: SVGSVGElement, opts: { variant: 'full' | 'calm'; sun: () => { x: number; y: number }; bodies: () => { x: number; y: number; r: number }[] }): () => void`.

- [ ] **Step 1:** Draw the five symbols.
- [ ] **Step 2:** Implement `mountAmbient`. `full` uses all kinds with `maxActive: 2`; `calm` uses `kinds: ['shootingStar']` with `maxActive: 1`. Each event's path is derived from its `seed`:
  - Shooting star: short straight streak in the upper sky.
  - Comet: long arc across the view, its tail rotated to point away from `sun()`.
  - UFO: enters from an edge, eases to a hover point beside (never on top of) a body from `bodies()`, wobbles, then accelerates off.
  - Satellite and rocket: slow straight crossings.
  - No event's path may overlap a body or its name label; choose another seed-derived path if it would.
- [ ] **Step 3:** Clicking a UFO makes it spin once and leave in a hurry. The UFO is the only ambient element with `pointer-events`; it stays out of the tab order.
- [ ] **Step 4:** Stop and clear all events when motion is not allowed or the tab is hidden; resume on change. On the home page drive the stage from the system's loop; on inner pages run its own loop that sleeps between events.
- [ ] **Step 5:** Mount `Ambient` in `World.astro` (`full` on home, `calm` elsewhere), initialised on `astro:page-load` and cleaned up on `astro:before-swap`.
- [ ] **Step 6:** Browser check: over five minutes on the home page comets, shooting stars and a UFO appear, never more than two at once, never covering a planet or name; clicking the UFO reacts; inner pages show only an occasional shooting star; animations off clears them at once; returning to a long-hidden tab shows no burst.
- [ ] **Step 7:** Commit: "Add comets, UFOs and other passing visitors".

### Task 13: Cleanup and full verification

**Files:**
- Modify: `package.json`, `README.md`

- [ ] **Step 1:** Remove dependencies nothing imports any more. Check each of `@radix-ui/react-switch`, `@radix-ui/react-tabs`, `@radix-ui/react-tooltip`, `radix-ui`, `framer-motion`, `lucide-react` with `grep -rn "<name>" src`; remove only those with no hits (note `comet-card.tsx` and `button.tsx` are still in use or may import some). `bun install`.
- [ ] **Step 2:** Update `README.md`: project structure (`src/world/`, `src/components/world/`, `src/sections.ts`).
- [ ] **Step 3:** `bun run build` passes with no warnings introduced by this work.
- [ ] **Step 4:** Walk the spec's goals and anti-goals in the browser against `bun run preview`, at 1440×900, 390×844 and 320×568:
  - Home system, drag, hover, fly-in and return.
  - Dock on a section, a post, About and `/blog`.
  - Animations off: nothing moves, plain fades.
  - JavaScript disabled: home shows the fixed arrangement, every page shows its content, all links work.
  - Keyboard only: Tab reaches the sun, six planets, the switch, and every dock item; focus is visible; focus slows the system.
  - Old URLs: one redirect from `astro.config.mjs` (for example `/blog/heroes`) still lands on its post.
  - RSS at `/rss.xml` and the sitemap still build.
- [ ] **Step 5:** Commit: "Clean up unused dependencies and update README".
