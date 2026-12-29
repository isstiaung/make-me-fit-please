// What the server's web pages share: the top of the document and the base styles, so each one
// behaves on a phone like something made for it. Zooming is never switched off.
import { esc } from "./esc";

/**
 * Everything up to `<main>`. `css` is the page's own styles.
 * - The page runs under the notch and the home bar, and `main` keeps its content clear of them.
 * - The browser's own bars take the page's colour, light or dark.
 * - A press shows at once on the button itself, not as the browser's grey flash.
 */
export function pageTop(title: string, css: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex"><meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f6f7f5"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0b0d0c">
<title>${esc(title)}</title>
<style>
:root{--bg:#f6f7f5;--card:#fff;--text:#131614;--dim:#5f6963;--line:#e2e6e3;--good:#3f6b12;--bad:#b3421a;--go:#131614;--goText:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0b0d0c;--card:#151917;--text:#f2f5f3;--dim:#8c9690;--line:#252b28;--good:#c6f24e;--bad:#ff8a5b;--go:#f2f5f3;--goText:#0b0d0c}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-size-adjust:100%;-webkit-tap-highlight-color:transparent}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif;overflow-wrap:break-word}
main{margin:0 auto;padding:calc(var(--top,20px) + env(safe-area-inset-top,0px)) calc(16px + env(safe-area-inset-right,0px)) calc(48px + env(safe-area-inset-bottom,0px)) calc(16px + env(safe-area-inset-left,0px))}
button{touch-action:manipulation;-webkit-user-select:none;user-select:none}
button:active{opacity:.7}
${css}
</style></head><body>`;
}
