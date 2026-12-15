/** Hevy and the coach name the same lift differently in case and spacing only often enough to be worth folding. */
export const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
