const { chromium } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const profile = path.join(__dirname, ".chrome-diagnostic");
fs.rmSync(profile, { recursive: true, force: true });
(async () => {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    headless: false,
    args: ["--no-first-run", "--no-default-browser-check", "--enable-unsafe-extension-debugging"]
  });
  try {
    const page = context.pages()[0] || await context.newPage();
    const cdp = await context.browser().newBrowserCDPSession();
    const loaded = await cdp.send("Extensions.loadUnpacked", { path: root });
    console.log("load", loaded);
    await page.goto(`chrome-extension://${loaded.id}/sidepanel.html`);
    console.log("page", await page.title(), await page.locator("body").innerText());
    await page.evaluate(() => chrome.runtime.sendMessage({ action: "PING" }).catch(() => {}));
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 10000 });
    console.log("worker", worker.url());
    console.log("manifest", await worker.evaluate(() => chrome.runtime.getManifest().version));
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
