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
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status() + " " + r.url().slice(0, 170));
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 170), m.location().url.slice(0, 150));
  });
  page.setDefaultTimeout(12000);
  const arg = process.argv[2] || pathToFileURL(resolve("out/p6/index.html")).href;
  if (!arg.startsWith("https:")) await page.context().setOffline(true);
  const res = await page.goto(arg, { timeout: 180000 });
  if (arg.startsWith("https:")) assert(res.ok());
  await page.waitForFunction(() => movie.readyState >= 2);
  assert.equal(await page.locator("#scene option").count(), 15);
  assert.equal(await page.locator("#rows tr").count(), 15);
  await page.click("#play");
  await page.waitForFunction(() => !movie.paused && movie.currentTime > 0.5);
  await page.click("#play");
  await page.click("#mute");
  assert(await page.evaluate(() => movie.muted));
  await page.click("#mute");
  await page.click("#loop");
  assert(await page.evaluate(() => !movie.loop && !movie.muted));
  await page.click("#loop");
  const t = await page.evaluate(() => movie.currentTime);
  await page.click("#step");
  await page.waitForFunction(() => !movie.seeking);
  assert(Math.abs((await page.evaluate(() => movie.currentTime)) - t - 1 / 30) < 0.018);
  await page.locator("#seek").fill("1.6");
  await page.waitForFunction(() => !movie.seeking && Math.abs(movie.currentTime - 1.6) < 0.002);
  await page.locator("#pointer").fill("18");
  assert.match(await page.innerText("#packet"), /^19 \/ 244/);
  await page.screenshot({ path: ".lab/p6/desktop.jpg" });
  await page.click("#next");
  await page.waitForFunction(() => scene.key === "cadence" && movie.readyState >= 2);
  for (let i = 0; i < 15; i++) {
    await page.selectOption("#scene", { index: i });
    await page.waitForFunction(() => movie.readyState >= 2);
    const info = await page.evaluate(() => [scene.key, movie.duration, scene.frames / 30, movie.videoWidth]);
    console.log(...info);
    assert(Math.abs(info[1] - info[2]) < 0.002);
    assert.equal(info[3], 1024);
    await page.evaluate(() => {
      movie.currentTime = movie.duration * 0.48;
    });
    await page.waitForFunction(() => !movie.seeking && movie.readyState >= 2);
    if (["flight", "iris", "broadcast", "ladder"].includes(info[0])) {
      const stamp = await page.evaluate(() => movie.currentTime);
      await page.click("#mask");
      await page.waitForFunction(() => maskView && !movie.seeking && movie.readyState >= 2);
      assert(Math.abs((await page.evaluate(() => movie.currentTime)) - stamp) < 0.02);
      await page.screenshot({ path: ".lab/p6/" + info[0] + "-mask.jpg" });
      await page.click("#mask");
      await page.waitForFunction(() => !maskView && !movie.seeking && movie.readyState >= 2);
      assert(Math.abs((await page.evaluate(() => movie.currentTime)) - stamp) < 0.02);
    } else assert(!(await page.isVisible("#mask")));
    const tracks = await page.locator("#track option").count();
    for (let j = 0; j < tracks; j++) {
      await page.selectOption("#track", { index: j });
      assert(
        await page.evaluate(
          () => src.timeline.length === src.count && src.count > 0 && +$("pointer").max === src.count - 1,
        ),
      );
    }
    await page.locator("#pointer").fill("31");
    await page.waitForFunction(
      () => !movie.seeking && Math.abs(movie.currentTime - 31 / 30) < 0.002 && packet === 31,
    );
    assert(await page.evaluate(() => document.querySelectorAll("#proof code")[0].textContent === scene.sha256));
  }
  await page.click("#proofLink");
  await page.waitForFunction(() => $("checks").open);
  await page.locator("#rows button").first().click();
  await page.waitForFunction(() => index === 0 && movie.readyState >= 2);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    movie.currentTime = 3.1;
  });
  await page.waitForFunction(() => !movie.seeking && movie.readyState >= 2 && scrollY === 0);
  await page.screenshot({ path: ".lab/p6/mobile.jpg", fullPage: true });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log(
    "Passed 15 scenes, metadata, seek, step, playback, audio controls, mask switches, packet inspection, table, hashes and mobile.",
  );
} finally {
  await browser.close();
}
