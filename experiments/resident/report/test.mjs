import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const site = process.argv[2] || pathToFileURL(resolve("out/index.html")).href;
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  chromiumSandbox: true,
});
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (msg) => {
    if (msg.type() === "error") console.log("browser", msg.location().url.slice(0, 100), msg.text().slice(0, 126));
  });
  p.on("requestfailed", (r) => {
    if (!r.failure()?.errorText.includes("ERR_ABORTED")) console.log(r.url().slice(0, 100), r.failure());
  });
  await p.goto(site, { waitUntil: "domcontentloaded", timeout: 60000 });
  const ready = () =>
    p.waitForFunction(() => [...document.querySelectorAll("video")].every((v) => v.readyState >= 2 && !v.seeking), null, {
      timeout: 45000,
    });
  await p.waitForSelector("#tab0", { timeout: 10000 });
  await p.waitForTimeout(550);
  await p.screenshot({ path: ".lab/desktop.png", fullPage: true });
  for (let i = 0; i < 4; i++) {
    if (i) await p.click("#tab" + i);
    await ready();
    await p.click("#play");
    await p.waitForFunction(
      () => [...document.querySelectorAll("video")].every((v) => v.currentTime > 0.4 && !v.paused),
      null,
      { timeout: 40000 },
    );
    await p.click("#play");
    await ready();
    const before = await p.locator("#seek").inputValue();
    await p.click("#next");
    await ready();
    assert.equal(Number(await p.locator("#seek").inputValue()), Number(before) + 1);
    await p.click("#audioB");
    await p.click("#wipe");
    await p.locator("#slider").fill("32");
    const stats = await p.evaluate(() =>
      [...document.querySelectorAll("video")].map((v) => ({
        time: v.currentTime,
        width: v.videoWidth,
        height: v.videoHeight,
        muted: v.muted,
      })),
    );
    console.log(i, stats.map((x) => x.time).join(" "), await p.locator("#message").innerText());
    assert(stats[0].muted && !stats[1].muted);
    assert(stats.every((v) => v.width === 1920 && v.height === 1080));
    assert(Math.abs(stats[0].time - stats[1].time) < 0.015);
    if (i === 2) await p.screenshot({ path: ".lab/wipe.png" });
    await p.click("#lowest");
    await ready();
    const lowest = Number((await p.locator("#lowest").innerText()).split(" ").at(-1));
    assert.equal(Number(await p.locator("#seek").inputValue()), lowest - 1);
    assert(await p.evaluate(() => document.querySelector("#stage").classList.contains("wipe")));
    await p.click("#pair");
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.screenshot({ path: ".lab/mobile.png", fullPage: true });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log("Playback and layout passed");
} finally {
  await browser.close();
}
