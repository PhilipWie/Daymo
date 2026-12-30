// The page shown without a connection. One self-contained document with all
// languages, which picks language and theme from the cookies when it is shown.
// It contains nothing about the user.
import { appName } from "@/lib/app";
import { defaultLocale, localeCookieName, locales } from "@/lib/locale";
import { defaultTheme, themeColors, themeCookieName, themes } from "@/lib/theme";
import de from "@/messages/de.json";
import en from "@/messages/en.json";

const messages = { de, en };

/** The tokens of `globals.css` that the page uses. `theme.test.ts` compares them. */
export const offlineColors = {
  background: { light: themeColors.light, dark: themeColors.dark },
  text: { light: "#211f1c", dark: "#ebe8e2" },
  "text-muted": { light: "#5f5a52", dark: "#aca69c" },
  accent: { light: "#1f5a43", dark: "#8fc8ab" },
  "accent-text": { light: "#ffffff", dark: "#0f261c" },
  "focus-ring": { light: "#1f5a43", dark: "#8fc8ab" },
};

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

const variables = Object.entries(offlineColors)
  .map(([name, { light, dark }]) => `--${name}: light-dark(${light}, ${dark});`)
  .join("\n  ");

const style = `
:root {
  color-scheme: light dark;
  ${variables}
}
:root[data-theme="light"] { color-scheme: light; }
:root[data-theme="dark"] { color-scheme: dark; }
body {
  margin: 0;
  background: var(--background);
  color: var(--text);
  font-family: ui-sans-serif, system-ui, sans-serif;
  line-height: 1.5;
}
main {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 100vh;
  min-height: 100dvh;
  max-width: 26rem;
  margin: 0 auto;
  padding: calc(2rem + env(safe-area-inset-top)) calc(1rem + env(safe-area-inset-right))
    calc(2rem + env(safe-area-inset-bottom)) calc(1rem + env(safe-area-inset-left));
}
[hidden] { display: none; }
p { margin: 0 0 1.5rem; color: var(--text-muted); }
.name { margin-bottom: 0.5rem; font-weight: 600; }
h1 { margin: 0 0 0.75rem; font-size: 1.5rem; line-height: 2rem; letter-spacing: -0.025em; }
button {
  align-self: flex-start;
  min-height: 2.75rem;
  padding: 0 1rem;
  border: 0;
  border-radius: 0.5rem;
  background: var(--accent);
  color: var(--accent-text);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
`;

const settings = JSON.stringify({
  locales,
  defaultLocale,
  localeCookieName,
  themes,
  defaultTheme,
  themeCookieName,
  themeColors,
  appName,
});

const script = `
(() => {
  const settings = ${settings};
  const read = (name, allowed, fallback) => {
    const entry = document.cookie.split("; ").find((cookie) => cookie.startsWith(name + "="));
    const value = entry?.slice(name.length + 1);
    return allowed.includes(value) ? value : fallback;
  };
  const locale = read(settings.localeCookieName, settings.locales, settings.defaultLocale);
  const theme = read(settings.themeCookieName, settings.themes, settings.defaultTheme);
  document.documentElement.lang = locale;
  document.documentElement.dataset.theme = theme;
  for (const main of document.querySelectorAll("main")) main.hidden = main.lang !== locale;
  const heading = document.querySelector("main:not([hidden]) h1");
  document.title = heading.textContent + " · " + settings.appName;
  if (theme !== "system") {
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.content = settings.themeColors[theme];
    }
  }
  for (const button of document.querySelectorAll("button")) {
    button.addEventListener("click", () => location.reload());
  }
  // The address is still the one that was asked for, so this opens that page.
  addEventListener("online", () => location.reload());
})();
`;

const content = locales
  .map((locale) => {
    const { title, description, retry } = messages[locale].Offline;
    return `<main lang="${locale}"${locale === defaultLocale ? "" : " hidden"}>
<p class="name">${appName}</p>
<h1>${escape(title)}</h1>
<p>${escape(description)}</p>
<button type="button">${escape(retry)}</button>
</main>`;
  })
  .join("\n");

export const offlinePage = `<!DOCTYPE html>
<html lang="${defaultLocale}" data-theme="${defaultTheme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="${themeColors.light}">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${themeColors.dark}">
<title>${escape(messages[defaultLocale].Offline.title)} · ${appName}</title>
<style>${style}</style>
</head>
<body>
${content}
<script>${script}</script>
</body>
</html>
`;
