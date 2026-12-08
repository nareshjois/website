# Solar system world — design

Date: 2026-12-08
Status: awaiting approval

## Intent

nareshjois.com's logo is a cluster of shaded spheres. The site should become
a small solar system built from those spheres: the home page is the system,
each planet is a section of the site, and moving around the site means
travelling between planets. It must be interactive and animated, and polish
is a main part of the work, not a finishing pass.

The visual direction is a flat, bold, illustrated space in the spirit of
Kurzgesagt's videos: clean vector shapes, saturated colour, deep layered
backgrounds, and a sky that is alive with comets, nebulae, stars, distant
galaxies and UFOs coming and going. All artwork is original; the reference
is for the feel, not for copying specific drawings or characters.

This document covers the first phase only: **the world and its navigation**.
Sectioning the blog properly and building the photo portfolio come later and
are designed separately.

## What exists today

- Astro 5 static site (Cloudflare Pages), React 19 islands, Tailwind v4,
  `motion` already installed, Bun, Node 22.
- `src/pages/index.astro`: full-screen animated logo, nothing to click.
- `src/components/ui/logo.tsx`: the logo as inline SVG: one large purple
  sphere carrying the letters "nj", surrounded by smaller satellite spheres
  in blues and magentas (each a group of gradient-filled paths), animated
  with `motion/react` to spiral out from the centre.
- `src/components/ui/background-gradient-animation.tsx`: the purple-to-navy
  animated backdrop: a gradient plus five blurred, drifting colour blobs and
  one that follows the pointer. Every page wraps its whole body in it with
  `client:only`, so pages are blank without JavaScript. It also owns the
  `animations-off` preference (localStorage key `animations-off`, window
  event `animations-off-change`).
- `src/components/ui/header.tsx`: floating glass tab bar (Home, Blog, About)
  with the animations switch.
- Posts: `src/content/blog/<year>/<slug>.md(x)`, served at
  `/blog/<year>/<slug>/`. Frontmatter `tags` is in the schema (merged in
  nareshjois/website#7, confirmed merged on GitHub on 2026-12-07; the local
  checkout is behind and must be updated before building).

## Goals

1. The home page is a tilted-orbit solar system. Planets orbit a sun, grow as
   they swing to the front, and shrink and pass behind the sun at the back.
2. Each planet is a section. Opening one flies into it and the section page
   grows out of the planet; leaving reverses that.
3. A docked miniature of the system replaces the glass tab bar on every inner
   page and lets people jump straight between sections.
4. The sun is the logo's own sphere, and the planets are illustrated worlds
   in the logo's colours, so the world reads as growing out of the logo.
5. The sky is alive: layered and illustrated, with things passing through.
6. It feels finished: weighted drag, eased motion, a proper sky, an entrance,
   and smooth frame rates on phones.
7. Every page has real content in its HTML and works with JavaScript off or
   animations off.

## Non-goals (this phase)

- The photo portfolio itself. The Photos planet opens a "coming soon" page.
- Redesigning section pages or post pages. They adopt the new shared layout
  and dock; their content area keeps today's look.
- Tag pages, search, or re-tagging posts.
- True 3D / WebGL.

## Anti-goals

- A site that is blank or unusable without JavaScript, or for people who turn
  animations off.
- A world that no longer feels connected to the logo: the sun must be the
  real logo sphere and the palette must come from the logo.
- A sky so busy it distracts from reading or from finding a planet.
- Artwork that copies Kurzgesagt's specific drawings or characters.
- Jank on phones, or a main thread kept busy while someone is reading a post.
- Navigation that is slower than the old tab bar for someone who just wants
  to read: any section must be reachable in one click from any inner page.

## Approaches considered

1. **Flat 2D orbits.** Top-down concentric rings. Cheapest, but reads as a
   diagram rather than a world.
2. **Tilted orbits with depth (2.5D), DOM/SVG + Motion.** Projected ellipses,
   depth scaling and ordering, drag to spin, fly-in on click. Uses the
   existing stack and the logo's exact artwork, and works on phones. It is an
   illusion, so the camera cannot tumble freely.
3. **True 3D with WebGL.** Most world-like, but adds a heavy library, the
   spheres must be rebuilt as 3D materials and may drift from the logo, and
   weak devices need a fallback.

**Chosen: 2 (Naresh's pick).** The fly-into-a-planet moment is what makes it
feel like a world, and 2 delivers it without the weight and risk of 3.

## Decided with Naresh

- The solar system is the site's navigation, not only the home page. The
  glass tab bar goes.
- The blog is split across planets by subject rather than being one planet.
- The system has a sun and six planets:

  | Body | Opens | Contains |
  |---|---|---|
  | Sun | About | The logo's large purple "nj" sphere at the centre |
  | Movies | `/movies` | Film, TV and game writing |
  | Code | `/code` | Real dev writing |
  | Photos | `/photos` | Photography portfolio (later phase) |
  | Sketches | `/sketches` | Drawings |
  | Notes | `/notes` | Opinion and personal pieces |
  | Archive | `/archive` | 2006–09 science and gadget news reposts, far orbit |

- Tilted 2.5D orbits (approach 2).
- A miniature system docks on every inner page; each small planet jumps
  directly to its section and the mini sun flies back out to the full system.
  On phones it sits along the bottom edge.
- Build the world first; other content work follows.
- Visual direction: flat illustrated space in the spirit of Kurzgesagt, with
  comets, nebulae, stars, other galaxies and UFOs coming in and out.
- Hybrid artwork: the sun stays the exact glossy logo sphere; the planets
  become flat illustrated worlds in the logo's blues and magentas, each
  hinting at its section.
- Today's blurred drifting colour blobs are replaced by this illustrated sky.

## The design

### The home system

- The orbit plane is tilted towards the viewer. For a planet at angle `a` on
  an orbit of radius `r`: `x = cx + r·cos a`, `y = cy + r·sin a·tilt`,
  depth `d = sin a` (1 is nearest). Scale, stacking order and a slight dimming
  at the back all follow `d`; planets with `d < 0` draw behind the sun.
- Inner planets orbit faster than outer ones. Planet size loosely follows how
  much each section holds (Code and Movies largest, Archive smallest).
- Faint orbit rings are drawn as ellipses.
- Planet names are always visible beneath each planet.
- **Drag** horizontally spins the whole system with inertia; dragging
  vertically changes the tilt within limits. A drag never counts as a click.
- **Hover or keyboard focus** on a planet eases the whole system to a near
  stop and enlarges that planet, so it is easy to hit.
- **Pointer movement** gives a small parallax between the star layers and the
  orbits.
- **Lighting:** each planet's lit side faces the sun, so its simple two-tone
  shading shifts as it travels round.
- **Entrance:** on the first visit in a browser session the system assembles
  out of the logo, echoing today's spiral-out animation, then settles into
  orbit. Later visits to the home page skip the long entrance.

### The planets

Flat illustrated worlds, each recognisable at a glance and at dock size.
Starting ideas (Claude's proposals; the builder may refine them):

| Planet | Hint |
|---|---|
| Movies | Ringed planet whose ring reads as a film reel |
| Code | Planet with a grid or circuit-like surface |
| Photos | Planet with a lens/aperture-like swirl |
| Sketches | Small moon drawn with a pencil-like outline |
| Notes | Small, warm, friendly planet |
| Archive | Dusty, cratered old moon on the far orbit |

Colours come from the logo: its blues, light blues, magentas and purples,
with a small number of accent colours where a planet needs one.

### The sky

Layers, far to near, each moving less the farther away it is:

1. Deep background: the purple-to-navy gradient.
2. Distant galaxies: a few small spirals and smudges, nearly still.
3. Nebulae: large flat colour clouds drifting very slowly.
4. Stars: several layers that twinkle and shift with the pointer.
5. The system: sun (with a soft glow), orbit rings, planets.

Inner pages use the same sky, calmer: the far layers only, with slow drift,
so it never competes with the text.

### Things that happen

Ambient events appear at random intervals, at most one or two at a time:

- Comets crossing on long arcs, tails pointing away from the sun.
- Shooting stars streaking briefly in the background.
- UFOs that wander in, hover near a planet, and zip off. Clicking one
  triggers a small, silly reaction (Claude's proposal).
- Rare visitors such as a satellite or a tiny rocket.

Events are decoration: never focusable, hidden from assistive technology,
and never placed where they block a planet or its name. They run on the home
system; inner pages get at most an occasional shooting star. They stop
entirely when animations are off or reduced motion is requested.

### Travelling

- Clicking a planet (or the sun) flies the camera into it: that planet grows
  to fill the view while the others fall away, and the section page emerges
  from it. Leaving via the mini sun plays the reverse and drops the visitor
  back into the system with that planet nearest.
- Jumping section-to-section from the dock uses a shorter transition in the
  same language (the current planet recedes, the next arrives).
- Planets, dock items and the sun are real links (`<a href>`). The fly-in is
  an enhancement on top of ordinary navigation.

### The dock

```
┌──────────────────────────────────────────────┐
│ (☀)  ● ● ● ● ● ●                    Movies   │
│                                              │
│   Section or post content…                   │
└──────────────────────────────────────────────┘
```

- Shown on every page except the home system.
- Mini sun, then the six planets in orbit order, using the same artwork.
  The current section is highlighted and marked `aria-current="page"`; its
  name is shown. Other names appear on hover/focus and are always available
  to assistive technology.
- The mini sun always means "back to the system", on every inner page
  including About.
- After the planets the dock carries an "About" text link, so About is one
  click from any inner page. On `/about` that link is the current item and
  no planet is highlighted. (Claude's call.)
- A post page highlights the section the post belongs to.
- `/blog` (all posts) highlights nothing in the dock. It is linked as "All
  posts" from every section page and from the footer. (Claude's call.)
- The animations switch lives in the dock on inner pages. On the home system
  the same switch sits on its own in a corner, so the most animated page is
  never without it. (Claude's call.)
- Desktop: top of the page. Narrow screens: fixed along the bottom edge.
- The dock stays in place across navigations rather than being redrawn.

### Sections and where posts go (provisional)

Section pages in this phase are simple: a heading and the existing post grid
(`BlogPostsGrid`) filtered to that section. Photos shows a "coming soon"
note. `/blog` remains as the list of all posts, and post URLs do not change.

Posts are assigned by tag, first match wins:

| Section | Rule |
|---|---|
| Sketches | tag `Sketch` |
| Movies | tags `Movies`, `TV`, `VideoGame` |
| Code | tags `.net`, `SQL`, `JS`, `DevOps`, `Development`, `MDX`; or tags `Tech`/`DIY` published 2008 or later |
| Archive | tags `Science`, `Mysteries`, `History`; or tags `Tech`/`DIY` published before 2008 |
| Notes | everything else (`Random`, `Meta`, `Thoughts`, untagged) |

This mapping is a starting point so the planets lead somewhere real. It will
be revisited in the content phase.

### Phones and touch

- Same system, scaled to the screen. On tall narrow screens the plane tilts
  less (closer to top-down) so the orbits use the height.
- Touch drag spins; a tap opens. There is no hover step, which is why names
  are always visible.
- Motion must hold a smooth frame rate on a mid-range phone.

### Animations off, reduced motion, no JavaScript

- The home page's HTML contains the sun and planets as links in a fixed
  arrangement, plus the sky as CSS. Without JavaScript that is what people
  get, and it is fully usable.
- With `animations-off` set or `prefers-reduced-motion: reduce`: planets hold
  still in that arrangement, hover still enlarges, and page changes are a
  plain cross-fade with no fly-in or entrance.
- Inner pages render their content on the server; the sky and dock do not
  gate it. This removes today's blank-without-JavaScript behaviour.

### Accessibility

- All bodies are focusable links with accessible names, in orbit order.
- Focus pauses motion the same way hover does.
- The decorative sky, rings and stars are hidden from assistive technology.

## How it gets built (Claude's calls)

Naresh left the how to me. These are my decisions and can be overruled.

- **Rendering:** DOM and SVG animated with `motion` and a single
  `requestAnimationFrame` loop that writes transforms directly (no React
  state per frame). Only `transform` and `opacity` animate. The loop stops
  when the tab is hidden or the system is off-screen.
- **Orbit maths** live in a small pure TypeScript module (projection, depth,
  ordering, drag inertia) with no DOM dependencies.
- **Page-to-page motion:** Astro's client router and the browser View
  Transitions API. The clicked planet and the section page's header sphere
  share a transition name so one grows into the other; the dock persists
  across navigations. Browsers without support get a cross-fade.
- **One shared layout** (`src/layouts/World.astro`) holds the head, sky, dock
  and footer. All pages and `BlogPost.astro` use it. The
  `BackgroundGradientAnimation` wrapper is retired; the sky becomes CSS plus
  a small island, and the `animations-off` preference keeps its storage key
  and event so existing choices carry over.
- **One sections file** (`src/sections.ts`) is the single source of truth for
  each body: id, name, path, tag rule, size, orbit radius, speed and artwork.
  The system, the dock, the section routes and post-to-section lookup all
  read it.
- **Artwork:** everything is drawn as inline SVG in code, so it is sharp at
  any size and every part can animate. The sun is the large purple "nj"
  sphere lifted out of `logo.tsx` unchanged, with a glow. Planets, galaxies,
  nebulae, comets and UFOs are new flat vector drawings.
- **Entrance:** starts from the logo as it is today; the satellite spheres
  move out onto their orbits and turn into the illustrated planets as they
  settle.
- **Ambient events** run from one small scheduler that picks the next event
  and its timing, and shares the home system's animation loop and its
  pause rules.
- **Old tab bar:** `Header.astro`, `ui/header.tsx` and the glass tab/switch/
  tooltip components are removed once nothing uses them.
- **Checks:** no TDD and no test framework (Naresh's instruction). Each
  piece is verified by looking at it in a browser preview and refining:
  the home system, fly-in and return, the dock on desktop and phone widths,
  animations off, and JavaScript off. `bun run build` must pass.

## Left to the builder

- Exact orbit radii, speeds, tilt range, easing curves and timings.
- The detailed drawing of each planet and sky element, within the hints and
  palette above.
- Which logo satellite turns into which planet during the entrance, and what
  any spare satellites do.
- How often each ambient event appears, and what the UFO does when clicked.
- The dock's exact visual treatment within the description above.
- File and component breakdown inside `src/components/`.

## Later phases (not designed here)

1. Section pages designed properly, and the tag mapping revisited.
2. The photo portfolio on the Photos planet.
