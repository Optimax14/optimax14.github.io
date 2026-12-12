import { createRequire } from "module"; import fs from "fs";
const require = createRequire("/home/itaykadosh/Projects/optimax14.github.io/package.json");
const { chromium } = require("playwright-core");
const E = process.env;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--headless=new", "--use-gl=angle", "--use-angle=vulkan", "--enable-features=Vulkan", "--enable-gpu", "--ignore-gpu-blocklist"] });
try {
const ctx = await browser.newContext({ viewport: { width: +(E.VW||1440), height: 900 }, deviceScaleFactor: +(E.DPR||1), colorScheme: "dark", reducedMotion: E.REDUCE ? "reduce" : "no-preference" });
await ctx.addInitScript(t => { localStorage.setItem("site-mode", "terminal"); localStorage.setItem("site-theme", t); }, E.THEME || "dark");
const page = await ctx.newPage();
page.on("pageerror", e => console.log("ERR", String(e).slice(0, 300))); page.on("console", m => { if (m.type() === "error" || m.text().startsWith("DBG")) console.log("C:", m.text().slice(0, 300)); });
await page.goto(`http://127.0.0.1:${E.PORT || 5181}${E.PATHN || "/about"}?cat=${E.CONCEPT || "desk"}${E.Q || ""}`, { waitUntil: "networkidle" });
if (!E.PROD) { await page.waitForFunction(() => window.__yarncat, null, { timeout: 20000 });
await page.evaluate(fs.readFileSync(new URL("./put.js", import.meta.url), "utf8")); }
const code = fs.readFileSync(E.SCRIPT, "utf8");
await (new Function("page", "process", "return (async()=>{" + code + "})()"))(page, process);
} finally { await browser.close(); }
