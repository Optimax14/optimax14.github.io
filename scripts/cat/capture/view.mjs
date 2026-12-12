// model viewer screenshot: node view.mjs OUT.png "glb=/cat/cat.glb&clip=walk&t=0.2"
import { createRequire } from "module";
const require = createRequire("/home/itaykadosh/Projects/optimax14.github.io/package.json");
const { chromium } = require("playwright-core");
const [out, qs] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
page.on("console", m => console.log("C:", m.text().slice(0, 200))); page.on("pageerror", e => console.log("ERR", String(e).slice(0, 300)));
await page.goto(`http://127.0.0.1:${process.env.PORT || 5182}/catview.html?${qs}`);
await page.waitForFunction(() => window.__ready, null, { timeout: 20000 });
const url = await page.evaluate(() => { const c = window.__canvas; const gl = c.getContext("webgl2"); return (gl && gl.isContextLost() ? "LOST" : "") + c.toDataURL("image/png"); });
if (url.startsWith("LOST")) console.log("context lost");
(await import("fs")).writeFileSync(out, Buffer.from(url.replace(/^(LOST)?data:image\/png;base64,/, ""), "base64"));
} finally { await browser.close(); }
