/** Messages about tags that found no free place. Off for users; tests turn them on with `globalThis.FIRE_DEBUG = true`. The window has no Node `process`. */
export const debugOn = (): boolean => (globalThis as { FIRE_DEBUG?: unknown }).FIRE_DEBUG === true;
