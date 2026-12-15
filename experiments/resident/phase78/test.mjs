import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { readFileSync as read, writeFileSync as write } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const url = process.argv[2] || pathToFileURL(resolve("out/p78/offline.html")).href;
const online = url.startsWith("https:");
const expected = JSON.parse(read("phase78/results/audit.json")).films;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", chromiumSandbox: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 930 } });
  page.setDefaultTimeout(30000);
  const errors = [],
    downloads = [];
  page.on("pageerror", (err) => {
    errors.push(err.message);
    console.log(err.message.slice(0, 160));
  });
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status() + " " + r.url().slice(0, 150));
    if (r.request().resourceType() === "fetch" && r.url().startsWith("https://idea.backpine.com/files/")) {
      downloads.push(
        r
          .body()
          .then((bytes) => createHash("sha256").update(bytes).digest("hex"))
          .catch(() => null),
      );
    }
  });
  if (!online) await page.context().setOffline(true);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  const ready = async (key) =>
    page.waitForFunction((k) => {
      const v = document.querySelector("video");
      return v?.dataset.key === k && v.readyState >= 2 && v.videoWidth === 960 && v.videoHeight === 540;
    }, key);
  await ready("air");
  assert.equal(await page.locator(".card").count(), 51);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((i) => i.decode()));
  });
  const snap = async (name) => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: ".lab/p78/" + name + ".jpg", quality: 86 });
  };
  await page.waitForFunction(() => document.querySelector("video").readyState === 4);
  await page.waitForTimeout(700);
  await snap("desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await snap("mobile");
  await page.locator("#info").click();
  assert(await page.locator("#checks").isVisible());
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 930 });
  for (const tab of ["Type", "Motion", "Voice", "Montage", "Data", "Sound", "Benchmarks", "All"]) {
    await page.locator("#filters button").getByText(tab, { exact: true }).click();
    assert.equal(await page.locator(".card:visible").count(), tab === "Benchmarks" ? 15 : tab === "All" ? 51 : 6);
  }
  await page.fill("#search", "coherent thought");
  assert(await page.locator("#flight-card").isVisible());
  await page.fill("#search", "nonexistent");
  assert(await page.locator("#empty").isVisible());
  await page.fill("#search", "");
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector("video").currentTime > 0.03);
  await page.click("#playAll");
  await page.waitForFunction(() => document.querySelector("video").currentTime > 0.09);
  assert(await page.evaluate(() => !document.querySelector("video").muted));
  await page.evaluate(() => {
    const v = document.querySelector("video");
    v.currentTime = v.duration - 0.13;
  });
  await ready("margin");
  await page.waitForFunction(() => document.querySelector("video").currentTime > 0.09);
  await page.click("#playAll");
  assert(await page.evaluate(() => document.querySelector("video").paused));
  await page.click("#back");
  await ready("air");
  await page.click("#next");
  await ready("margin");
  const keys = await page.locator(".card").evaluateAll((els) => els.map((b) => b.id.slice(0, -5)));
  let count = 0;
  for (const key of keys) {
    await page.locator("#" + key + "-card").evaluate((el) => el.click());
    await ready(key);
    const r = await page.evaluate(async () => {
      const v = document.querySelector("video");
      v.pause();
      await new Promise((resolve, reject) => {
        v.onseeked = () => resolve();
        v.onerror = () => reject(Error("seek failed"));
        v.currentTime = v.duration * 0.6;
      });
      const c = document.createElement("canvas");
      c.width = 48;
      c.height = 27;
      const paint = c.getContext("2d");
      paint.drawImage(v, 0, 0, 48, 27);
      const pixels = paint.getImageData(0, 0, 48, 27).data;
      const colors = new Set();
      for (let i = 0; i < pixels.length; i += 4) colors.add(pixels[i] + pixels[i + 1] + pixels[i + 2]);
      const data = await (await fetch(v.src)).arrayBuffer();
      const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
      return { hash: location.hash, duration: v.duration, colors: colors.size, sha };
    });
    assert.equal(r.hash, "#" + key);
    assert.equal(r.sha, expected[key].preview, key);
    assert(Math.abs(r.duration - expected[key].frames / 30) < 0.002, key + " " + r.duration);
    assert(r.colors > 4, key + " blank frame");
    count++;
    if (count % 10 === 0) console.log(count, key);
  }
  assert.deepEqual(errors, []);
  if (online) assert((await Promise.all(downloads)).filter(Boolean).length >= 51);
  const result = {
    location: online ? url : "offline",
    checked: count,
    sha256Matches: count,
    loadedImages: 51,
    widths: [1440, 390],
    frameStep: true,
    filters: 8,
    playlist: true,
    seek: true,
    errors,
  };
  write("phase78/results/" + (online ? "online" : "offline") + ".json", JSON.stringify(result, null, 2) + "\n");
  console.log(result);
} finally {
  await browser.close();
}
