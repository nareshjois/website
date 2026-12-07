/**
 * Shared by the planet drawings and the home system. Every planet is drawn in a 100 x 100
 * viewBox, lit from the upper left: its `[data-shade]` group is a crescent on the far side.
 * The home system rotates that group about the planet's centre so the lit side faces the sun.
 */

/** Direction, in degrees (screen axes, y down), from a planet's centre towards its lit side as drawn. */
export const LIGHT_ANGLE = -135;

/** Everything outside a lit disc shifted 22 units towards the light: clipped to the planet, a crescent. */
export const SHADE_PATH = 'M-20,-20H120V120H-20Z M-23.56,34.44a58,58 0 1 0 116,0a58,58 0 1 0 -116,0Z';

export const SHADE_FILL = '#1c0c4a';
export const SHADE_OPACITY = 0.34;
