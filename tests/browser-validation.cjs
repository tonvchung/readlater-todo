const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const root = path.resolve(__dirname, "..");
const artifacts = path.join(__dirname, "artifacts");
fs.mkdirSync(artifacts, { recursive: true });

const browsers = [
  { name: "edge", executable: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", scheme: "edge" },
  { name: "chrome", executable: "C:\\Users\\tonvc\\AppData\\Local\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe", scheme: "chrome" }
];

function startVideoServer() {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html><head><title>视频检测测试</title></head><body><video id="video" controls></video></body></html>`);
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => {
    resolve({ server, url: `http://127.0.0.1:${server.address().port}/` });
  }));
}

async function createVideo(page) {
  return page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 160; canvas.height = 90;
    const context = canvas.getContext("2d");
    let frame = 0;
    const draw = () => {
      context.fillStyle = `hsl(${frame++ * 20}, 60%, 60%)`;
      context.fillRect(0, 0, 160, 90);
    };
    draw();
    const stream = canvas.captureStream(15);
    setInterval(draw, 60);
    const video = document.getElementById("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise(resolve => {
      if (video.readyState >= 1) resolve();
      else video.onloadedmetadata = resolve;
    });
    return { duration: video.duration, currentTime: video.currentTime, readyState: video.readyState };
  });
}

async function validateBrowser(browser, videoServer) {
  const profile = path.join(__dirname, `.profile-${browser.name}`);
  fs.rmSync(profile, { recursive: true, force: true });
  const errors = [];
  const report = { browser: browser.name, checks: [] };
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: browser.executable,
    headless: false,
    viewport: { width: 1280, height: 900 },
    args: [
      `--disable-extensions-except=${root}`, `--load-extension=${root}`,
      "--disable-features=DisableLoadExtensionCommandLineSwitch",
      "--no-first-run", "--no-default-browser-check", "--disable-session-crashed-bubble"
    ]
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 15000 });
    const extensionId = new URL(worker.url()).hostname;
    const info = await worker.evaluate(() => ({
      version: chrome.runtime.getManifest().version,
      name: chrome.runtime.getManifest().name,
      hasSidePanel: !!chrome.sidePanel,
      hasCommandsUpdate: typeof chrome.commands.update
    }));
    assert.equal(info.version, "1.1.0");
    assert.equal(info.hasSidePanel, true);
    report.checks.push({ name: "manifest-and-service-worker", detail: info });
    await worker.evaluate(async () => {
      await chrome.storage.sync.clear();
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ settings: { syncEnabled: true, autoClean: false } });
    });

    const popup = await context.newPage();
    popup.on("pageerror", error => errors.push(error.message));
    await popup.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await popup.locator("#input-todo").fill(`${browser.name} 发布验证`);
    await popup.locator("#input-todo").press("Enter");
    await popup.waitForFunction(() => document.querySelectorAll("#item-list .item").length === 1);
    assert.match(await popup.locator("#item-list").textContent(), /发布验证/);
    assert.match(await popup.locator("#item-list").textContent(), /待办/);
    report.checks.push({ name: "sidebar-add-and-render" });

    await popup.locator("#item-list .item-checkbox").check();
    await popup.waitForFunction(() => document.querySelector("#item-list .item")?.classList.contains("done"));
    const completed = await worker.evaluate(async () => (await DataStore.read()).items[0].done);
    assert.equal(completed, true);
    await popup.locator("#input-search").fill("没有匹配");
    await popup.waitForFunction(() => document.getElementById("empty").style.display === "block");
    await popup.locator("#input-search").fill("发布验证");
    await popup.waitForFunction(() => document.querySelectorAll("#item-list .item").length === 1);
    await popup.locator("#input-search").fill("");
    report.checks.push({ name: "completion-filter-search" });

    await popup.locator(".tag-manage").click();
    await popup.locator("#input-new-tag").fill("浏览器验证");
    await popup.locator("#btn-add-tag").click();
    await popup.waitForFunction(() => document.getElementById("custom-tags").textContent.includes("浏览器验证"));
    await popup.locator("#btn-close-tag-panel").click();
    assert.ok((await worker.evaluate(async () => (await DataStore.read()).customTags)).includes("浏览器验证"));
    report.checks.push({ name: "custom-tags" });

    const downloadPromise = popup.waitForEvent("download");
    await popup.locator("#btn-export").click();
    const download = await downloadPromise;
    const downloadPath = path.join(artifacts, `${browser.name}-backup.json`);
    await download.saveAs(downloadPath);
    const exported = JSON.parse(fs.readFileSync(downloadPath, "utf8"));
    assert.equal(exported.version, 2);
    assert.equal(exported.items.length, 1);
    assert.ok(exported.customTags.includes("浏览器验证"));

    exported.items.push({ id: "browser-import", type: "manual", title: "真实浏览器导入", tags: ["待办"], done: false, createdAt: Date.now() });
    const importPath = path.join(artifacts, `${browser.name}-import.json`);
    fs.writeFileSync(importPath, JSON.stringify(exported));
    await popup.locator("#file-import").setInputFiles(importPath);
    await popup.locator("#modal-ok").waitFor({ state: "visible" });
    await popup.locator("#modal-ok").click();
    await popup.waitForFunction(() => document.querySelectorAll("#item-list .item").length === 2);
    report.checks.push({ name: "json-export-import" });

    const options = await context.newPage();
    options.on("pageerror", error => errors.push(error.message));
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    assert.equal(await options.locator("#about-version").textContent(), "v1.1.0");
    const actualShortcut = await options.locator("#hotkey-input").inputValue();
    assert.ok(["Alt+Shift+R", "未设置"].includes(actualShortcut), `意外快捷键状态：${actualShortcut}`);
    const nativePagePromise = context.waitForEvent("page", { timeout: 5000 });
    await options.locator("#btn-open-shortcuts").click();
    const nativePage = await nativePagePromise;
    assert.ok([`${browser.scheme}://extensions/shortcuts`, `${browser.scheme}://extensions/shortcuts/`].includes(nativePage.url()));
    await nativePage.close();
    report.checks.push({ name: "options-and-native-shortcuts" });

    const videoPage = await context.newPage();
    videoPage.on("pageerror", error => errors.push(error.message));
    await videoPage.goto(videoServer.url);
    const video = await createVideo(videoPage);
    assert.ok(video.duration > 0);
    const videoState = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) throw new Error("找不到活动标签页");
      const response = await chrome.tabs.sendMessage(tab.id, { action: "GET_VIDEO_STATE" });
      return { response, menuState: videoTabs.get(tab.id) };
    });
    assert.equal(videoState.response.hasVideo, true);
    assert.equal(videoState.menuState, true);
    report.checks.push({ name: "real-video-detection", detail: videoState });

    const large = await worker.evaluate(async () => {
      await DataStore.update(data => {
        for (let i = 0; i < 6; i++) {
          data.items.push({
            id: `large-${i}`, type: "selection", title: `大容量 ${i}`, url: "https://example.com",
            text: "摘".repeat(4000), tags: ["摘录"], done: false, createdAt: Date.now()
          });
        }
      });
      const raw = await chrome.storage.sync.get(null);
      const sizes = [];
      for (const key of Object.keys(raw)) {
        if (key.startsWith(DataStore.ITEM_PREFIX) || key.startsWith(DataStore.INDEX_PREFIX)) {
          sizes.push({ key, bytes: await chrome.storage.sync.getBytesInUse(key) });
        }
      }
      return { count: (await DataStore.read()).items.length, maxBytes: Math.max(...sizes.map(item => item.bytes)), chunks: sizes.length };
    });
    assert.equal(large.count, 8);
    assert.ok(large.maxBytes <= 8192, `单项配额超限：${large.maxBytes}`);
    assert.ok(large.chunks >= 12);
    report.checks.push({ name: "real-sync-chunk-quota", detail: large });

    const syncCheckbox = options.locator("#opt-sync");
    await syncCheckbox.uncheck();
    await options.waitForFunction(() => !document.getElementById("opt-sync").disabled);
    let state = await worker.evaluate(async () => ({
      settings: await DataStore.getSettings(), local: (await DataStore.readArea("local")).items.length
    }));
    assert.equal(state.settings.syncEnabled, false);
    assert.equal(state.local, 8);
    await syncCheckbox.check();
    await options.waitForFunction(() => !document.getElementById("opt-sync").disabled);
    state = await worker.evaluate(async () => ({
      settings: await DataStore.getSettings(), sync: (await DataStore.readArea("sync")).items.length
    }));
    assert.equal(state.settings.syncEnabled, true);
    assert.equal(state.sync, 8);
    report.checks.push({ name: "real-sync-toggle-migration" });

    await popup.setViewportSize({ width: 380, height: 800 });
    await popup.bringToFront();
    await popup.waitForTimeout(300);
    await popup.screenshot({ path: path.join(artifacts, `${browser.name}-sidebar.png`), fullPage: true });
    assert.deepEqual(errors, []);
    report.checks.push({ name: "no-page-errors" });
    report.ok = true;
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  return report;
}

(async () => {
  const { server, url } = await startVideoServer();
  const reports = [];
  try {
    for (const browser of browsers) {
      if (!fs.existsSync(browser.executable)) throw new Error(`${browser.name} 不存在：${browser.executable}`);
      console.log(`Validating ${browser.name}...`);
      reports.push(await validateBrowser(browser, { url }));
      console.log(`${browser.name}: OK`);
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  fs.writeFileSync(path.join(artifacts, "browser-validation-report.json"), JSON.stringify(reports, null, 2));
  if (process.exitCode) process.exit();
  console.log(`Real browser validation passed: ${reports.map(report => report.browser).join(", ")}`);
})();
