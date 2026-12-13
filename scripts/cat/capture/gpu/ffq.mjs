import { createRequire } from "module";
const require = createRequire("/home/itaykadosh/Projects/optimax14.github.io/package.json");
const pw = require("playwright-core");
const browser = await pw.firefox.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await ctx.addInitScript(() => { localStorage.setItem("site-theme", "dark"); localStorage.setItem("cat-dev", "desk"); sessionStorage.setItem("yarncat-entered", "1"); });
  const page = await ctx.newPage();
  page.on("pageerror", e => console.log("ERR", String(e).slice(0, 300)));
  page.on("console", m => { if (m.type() !== "log") console.log("C:", m.type(), m.text().slice(0, 600)); });
  await page.goto("http://127.0.0.1:5183/about?cat=desk&catprof", { waitUntil: "load" });
  await page.waitForFunction(() => window.__catprof && window.__catprof.frames > 3, null, { timeout: 20000 }).catch(() => console.log("no frames"));
  await page.waitForTimeout(3000);
  console.log(await page.evaluate(() => { const p = window.__catprof; const c = document.createElement("canvas").getContext("webgl2"); const d = c.getExtension("WEBGL_debug_renderer_info"); return JSON.stringify({ gpu: p.gpu(), act: p.act, cells: p.cells, frames: p.frames, renderer: c.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : c.RENDERER) }); }));
} finally { await browser.close(); }
