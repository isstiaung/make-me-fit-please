// Indigo and marigold.
export const c = {
  /** Page background: deep indigo. */
  bg: "#11143A",
  /** Raised surfaces: cards, inputs on the page. */
  card: "#1A1F52",
  /** Hairlines, empty meter tracks, input borders. */
  line: "#2E3478",
  /** Chalk white. */
  text: "#F6F0E1",
  /** Secondary text. */
  dim: "#A7ABD3",
  /** Marigold: the one accent. Kept days, progress, primary actions. */
  accent: "#FFB81C",
  /** Marigold at two lower strengths, for the shading of the muscle map. */
  accentFaint: "#6B5520",
  accentMid: "#B5861E",
  /** Dims the screen behind a sheet. */
  scrim: "rgba(5, 6, 20, 0.6)",
  /** Behind exercise pictures, filling the sides of one narrower than its frame. */
  plate: "#000000",
  /** Text on marigold. */
  accentInk: "#2B1B00",
  /** Coral: misses, over target, errors. */
  warn: "#FF7B66",
  /** Background of an error or warning panel. */
  warnBg: "#3A1B3A",
};

/** Hanken Grotesk for reading; Big Shoulders, a tall condensed face, for numbers and headlines. */
export const f = {
  regular: "HankenGrotesk_400Regular",
  medium: "HankenGrotesk_500Medium",
  semi: "HankenGrotesk_600SemiBold",
  bold: "HankenGrotesk_700Bold",
  display: "BigShoulders_800ExtraBold",
  displayMedium: "BigShoulders_600SemiBold",
};

/**
 * Big Shoulders at a size, for anything with letters in it. Its g, j, p, q and y hang a fifth of the
 * size below the line, and Android cuts off what does not fit in the line height, so a tighter one
 * slices them. Only digits, as in a timer, may sit closer.
 */
export const headline = (size: number) => ({ fontFamily: f.display, fontSize: size, lineHeight: Math.ceil(size * 1.2) });
