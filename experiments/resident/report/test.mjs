import { chromium } from "playwright-core";
import { existsSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const site = process.argv[2] || pathToFileURL(resolve("out/index.html")).href;
const offline = process.argv.includes("--offline");
if (offline) assert(site.startsWith("file:"));
mkdirSync(".lab/alpha", { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  chromiumSandbox: true,
});
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  if (offline) await p.context().setOffline(true);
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
    p.waitForFunction(
      () => [...document.querySelectorAll("video")].every((v) => v.readyState >= 2 && !v.seeking),
      null,
      {
        timeout: 45000,
      },
    );
  await p.waitForSelector("#tab0", { timeout: 10000 });
  await p.waitForTimeout(550);
  await p.screenshot({ path: ".lab/desktop.png", fullPage: true });
  const total = await p.locator("#films button").count();
  assert(total === 3 || total === 4 || total === 5);
  const transparency = await p.locator("#webm").count();
  for (let i = 0; i < total; i++) {
    if (i) await p.click("#tab" + i);
    await ready();
    if (transparency) {
      const link = await p.locator("#webm").getAttribute("href");
      if (offline) {
        assert.match(link, /^[a-z]+\.webm$/);
        assert(existsSync(new URL(link, site)));
      } else assert.match(link, /^https:\/\/media\.tongue\.dev\/[a-z0-9]+$/);
      assert((await p.locator("#checks").textContent()).includes("11,648"));
    }
    if (transparency && total === 4 && i === 0) {
      assert.equal(await p.locator("#playbackInfo button").count(), 4);
      for (const [index, tick] of [21, 47, 113, 167].entries()) {
        await p.locator("#playbackInfo button").nth(index).click();
        await ready();
        assert.equal(Number(await p.locator("#seek").inputValue()), tick);
        assert(
          await p.evaluate(
            (expected) =>
              [...document.querySelectorAll("video")].every(
                (v) => v.paused && Math.floor(v.currentTime * 30) === expected,
              ),
            tick,
          ),
        );
        if (index === 1) await p.screenshot({ path: ".lab/alpha/behind.png", fullPage: true });
      }
      await p.click("#tab0");
      await ready();
    }
    if (i === 3 && total === 5) {
      const info = await p.locator("#playbackInfo").innerText();
      console.log(info);
      assert(info.includes("HEVC"));
      if (info.includes("original HEVC files")) {
        await p.click("#playbackInfo button");
        await ready();
        assert((await p.locator("#playbackInfo").innerText()).includes("H.264 copies"));
      }
    }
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
