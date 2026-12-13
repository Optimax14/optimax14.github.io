// node view.mjs GLB OUT.png "clip=walk,sit_idle&t=0.2,1"
import { createRequire } from "module"; import fs from "fs"; import http from "http"; import path from "path";
const require = createRequire("/home/itaykadosh/Projects/optimax14.github.io/package.json");
const { chromium } = require("playwright-core");
const [glb, out, qs] = process.argv.slice(2);
const root = path.dirname(new URL(import.meta.url).pathname);
const types = { ".html": "text/html", ".js": "text/javascript", ".glb": "model/gltf-binary" };
const srv = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split("?")[0]); const f = p === "/cat.glb" ? glb : path.join(root, p === "/" ? "index.html" : p);
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" }); res.end(d); } }); });
await new Promise(r => srv.listen(0, "127.0.0.1", r)); const port = srv.address().port;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--headless=new", "--use-gl=angle", "--enable-gpu", "--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist"] });
try {
const page = await (await browser.newContext({ viewport: { width: 1600, height: 1200 } })).newPage();
 page.on("pageerror", e => console.log("ERR", String(e).slice(0, 300)));
await page.route("**/__cat.glb", r => r.fulfill({ body: fs.readFileSync(glb), contentType: "model/gltf-binary" }));
await page.goto("http://127.0.0.1:5180/about", { waitUntil: "domcontentloaded" });
await page.evaluate(q => { window.__qs = q + "&glb=/__cat.glb"; }, qs);
await page.addScriptTag({ type: "module", content: fs.readFileSync(path.join(root, "viewer.js"), "utf8") });
await page.waitForFunction(() => window.__ready, null, { timeout: 20000 });
const sz = await page.evaluate(() => [window.__canvas.width, window.__canvas.height]); await page.waitForTimeout(300); await page.screenshot({ path: out, clip: { x: 0, y: 0, width: sz[0], height: sz[1] } });
} finally { await browser.close(); srv.close(); }
