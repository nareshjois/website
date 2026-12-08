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
│   │   │   └── art/  # Inline SVG artwork: the sun, planets, moons, the belt's rocks and the logo's satellites
│   │   └── ui/       # Shared React components
│   ├── content/      # Blog posts (MDX/Markdown)
│   ├── layouts/      # Page layouts (World.astro is the shared layout and page travel)
│   ├── pages/        # Route pages (home, section pages, About, posts)
│   ├── world/        # Client scripts: orbit maths, asteroid belt, home system, entrance, visitors, motion preference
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
