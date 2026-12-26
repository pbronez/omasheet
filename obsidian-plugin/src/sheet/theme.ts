// Obsidian's colors as the file the app takes a desktop's colors from.

/** A CSS color as Obsidian shows it here, laid over `under` where it is see-through. */
function hex(css: string, under = "#ffffff"): string {
  const probe = document.body.createDiv();
  probe.style.color = css;
  // A color may come out in any notation; a canvas turns all of them into dots.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ink = canvas.getContext("2d")!;
  for (const color of [under, getComputedStyle(probe).color]) {
    ink.fillStyle = color;
    ink.fillRect(0, 0, 1, 1);
  }
  probe.remove();
  const [r, g, b] = ink.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((c) => (c ?? 0).toString(16).padStart(2, "0")).join("")}`;
}

export function theme(dark: boolean): string {
  const background = hex("var(--background-primary)");
  const colors = {
    background,
    foreground: hex("var(--text-normal)", background),
    accent: hex("var(--interactive-accent)", background),
    selection: hex("var(--text-selection)", background),
    muted: hex("var(--text-muted)", background),
    red: hex("var(--text-error)", background),
    yellow: hex("var(--text-warning)", background),
  };
  return [`mode = "${dark ? "dark" : "light"}"`, ...Object.entries(colors).map(([k, v]) => `${k} = "${v}"`)].join("\n");
}
