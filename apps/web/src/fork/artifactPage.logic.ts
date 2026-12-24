import { HTML_RENDER_ESCAPE_SCRIPT, injectHtmlRenderBootstrap } from "@t3tools/shared/htmlRender";

// The app's frame gives the page an opaque origin. Opened any other way, as by the browser's own
// "open frame in new tab", a blob address has the app's origin: the page stops before it starts.
const SANDBOX_ONLY =
  '<script>if(self.origin!=="null"){window.stop();location.replace("about:blank")}</script>';

/** A version's HTML as the app's isolated frame shows it: in the app's theme, and only there. */
export function artifactPageHtml(html: string): string {
  const page = injectHtmlRenderBootstrap(html);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(page)?.[0] ?? "";
  return `${doctype || "<!doctype html>"}${SANDBOX_ONLY}${HTML_RENDER_ESCAPE_SCRIPT}${page.slice(doctype.length)}`;
}
