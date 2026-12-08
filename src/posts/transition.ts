/**
 * Moving from a list into a post: a card's cover grows into the post's header and its title
 * glides into the post's h1 (World.astro decides when; global.css, "Into a post", names them).
 *
 * The names hang on each card and post header as custom properties, so only the card being
 * opened (and the post's own header) take part, never all 166 cards of /blog at once. They are
 * built from the post id ("2026/tab-key-apocalypse"), kept to letters, digits, "-" and "_", and
 * prefixed so they never begin with a digit nor meet the system's `body-<id>` or `dock`.
 */
const ident = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_');

export const coverName = (id: string) => `post-cover-${ident(id)}`;
export const titleName = (id: string) => `post-title-${ident(id)}`;

/** The style attribute carrying both names, for a card or a post header. */
export const transitionVars = (id: string) => `--vt-cover:${coverName(id)};--vt-title:${titleName(id)}`;

/** The id of a card's title, which names the card's link (aria-labelledby). */
export const titleId = (id: string) => `card-${ident(id)}`;
