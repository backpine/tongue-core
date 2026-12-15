import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
process.chdir(import.meta.dir + "/..");
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", chromiumSandbox: true });
try {
  const page = await browser.newPage({ viewport: { width: 1420, height: 910 } });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.warn(e.message);
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 170));
  });
  page.setDefaultTimeout(12000);
  const arg = process.argv[2] || "out/p3/phase-3.html";
  if (!arg.startsWith("https:")) await page.context().setOffline(true);
  await page.goto(arg.startsWith("https:") ? arg : pathToFileURL(resolve(arg)).href, { timeout: 120000 });
  await page.waitForFunction(() => video.readyState >= 2 && !document.querySelector("#play").disabled);
  assert.equal(await page.locator("#scene option").count(), 14);
  await page.click("#play");
  await page.waitForFunction(() => playing && time() > 0.25);
  for (const k of ["a", "b", "c"]) {
    await page.keyboard.press(k);
    await page.waitForTimeout(120);
    assert(
      await page.evaluate(
        (letter) =>
          side === modes.indexOf(letter) &&
          sources.length === 3 &&
          playing &&
          gains.every((n, i) => n.gain.value === +(side === i)),
        k,
      ),
    );
  }
  await page.keyboard.press("Space");
  const t = await page.evaluate(() => time());
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => !video.seeking);
  assert(Math.abs((await page.evaluate(() => time())) - t - 1 / 30) < 0.018);
  await page.screenshot({ path: ".lab/p3/desktop.jpg" });
  await page.evaluate(() => {
    seek(lengthSec - 0.2);
    play();
  });
  await page.waitForFunction(() => playing && time() < 0.9);
  await page.click("#play");
  for (let i = 0; i < 14; i++) {
    await page.selectOption("#scene", { index: i });
    await page.waitForFunction(() => video.readyState >= 2 && Math.abs(video.duration - lengthSec) < 0.002);
    assert(await page.evaluate(() => tracks.every((t) => Math.abs(t.duration - lengthSec) < 0.00001)));
    await page.evaluate(() => seek(lengthSec * 0.47));
    await page.waitForFunction(() => !video.seeking && video.readyState >= 2);
    assert(
      await page.evaluate(() =>
        paint.getImageData(0, 0, canvas.width, canvas.height).data.some((p, i) => i % 4 !== 3 && p > 50),
      ),
    );
    if (i === 1) {
      await page.selectOption("#view", "bcw");
      await page.locator("#wipe").fill("32");
      assert.equal(await page.evaluate(() => $("wipe").value), "32");
      await page.screenshot({ path: ".lab/p3/prism.jpg" });
      for (const mode of ["acw", "ac", "bc", "c", "abc"]) await page.selectOption("#view", mode);
    }
  }
  await page.click("summary");
  assert.equal(await page.locator("#rows tr").count(), 14);
  await page.locator("#rows button").first().click();
  await page.waitForFunction(() => index === 0 && video.readyState >= 2);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.selectOption("#view", "ac");
  await page.evaluate(() => seek(3.1));
  await page.waitForFunction(() => !video.seeking && video.readyState >= 2);
  await page.screenshot({ path: ".lab/p3/mobile.jpg", fullPage: true });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log("Playback, 14 timelines, audio A/B/C, loop, frame step, all layouts, wipe, table and mobile passed.");
} finally {
  await browser.close();
}
