const desktopDarkThemes = new Set(["graphite-copper", "deep-ocean", "starlit-dream"]);

export function resolvedColorMode(theme: string | undefined): "light" | "dark" {
  return theme === "dark" || (theme && desktopDarkThemes.has(theme)) ? "dark" : "light";
}
