await page.waitForTimeout(2500);
console.log("reduced motion:", JSON.stringify(await page.evaluate(() => { const c = __yarncat.cat, p = c.pt(); return { act: c.activity + "/" + c.act, clip: __yarncat.anim.clipTime().name, x: p.x | 0, y: p.y - scrollY | 0, entered: sessionStorage.getItem("yarncat-entered") }; })));
