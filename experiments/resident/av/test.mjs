import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
process.chdir(import.meta.dir + "/..");
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", chromiumSandbox: true });
try {
  const page = await browser.newPage({ viewport: { width: 1344, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(resolve(process.argv[2] || "out/av/index.html")).href);
  await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
  await page.click("#play");
  await page.waitForFunction(() => playing && now() > 0.25);
  await page.keyboard.press("b");
  await page.waitForTimeout(120);
  assert(
    await page.evaluate(
      () => side === 1 && g[0].gain.value === 0 && g[1].gain.value === 1 && src.length === 2 && playing,
    ),
  );
  await page.keyboard.press("a");
  await page.waitForTimeout(250);
  assert(await page.evaluate(() => side === 0 && g[0].gain.value === 1 && g[1].gain.value === 0 && now() > 0.5));
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(160);
  await page.screenshot({ path: ".lab/av/desktop.jpg" });
  await page.evaluate(() => {
    seek(dur - 0.25);
    play();
  });
  await page.waitForFunction(() => playing && now() < 1);
  await page.click("#play");
  const n = await page.locator("option").count();
  console.log(n, "cases");
  for (let i = 0; i < n; i++) {
    await page.selectOption("#choose", { index: i });
    await page.waitForFunction(() => v.readyState >= 2 && Math.abs(v.duration - dur) < 0.002);
    assert(await page.evaluate(() => tracks.every((t) => Math.abs(t.duration - dur) < 0.00001)));
    await page.evaluate(() => seek(dur * 0.52));
    await page.waitForFunction(() => !v.seeking && v.readyState >= 2);
    if (await page.evaluate(() => examples[idx].key === "prism"))
      await page.screenshot({ path: ".lab/av/prism.jpg" });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.selectOption("#choose", "flight");
  await page.waitForFunction(() => v.readyState >= 2);
  await page.evaluate(() => seek(3.15));
  await page.waitForFunction(() => !v.seeking && v.readyState >= 2);
  await page.screenshot({ path: ".lab/av/phone.jpg", fullPage: true });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log("Offline playback, A/B, loop, frame step, seek and mobile passed.");
} finally {
  await browser.close();
}
