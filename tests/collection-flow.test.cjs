const test = require("node:test");
const assert = require("node:assert/strict");
const { createHarness, clickStorageSave } = require("./helpers.cjs");

const oldItem = { id: "old", type: "page", title: "旧记录", url: "https://old.example", tags: ["网页"], done: false, createdAt: 1 };

test("右键收藏网页：旧数据迁移、存储、列表刷新和角标完整联动", async () => {
  const h = createHarness({ initialSync: { items: [oldItem], customTags: [] } });
  const popup = h.openPopup();
  await h.settle();
  assert.equal(popup.document.querySelectorAll("#item-list .item").length, 1);

  await clickStorageSave(h, "save-page", {}, { title: "新收藏", url: "https://example.com" });
  await h.settle();

  assert.equal(popup.document.querySelectorAll("#item-list .item").length, 2);
  assert.match(popup.document.querySelector("#item-list .item-title").textContent, /新收藏/);
  assert.equal(h.controls.badgeText, "2");
  assert.equal(h.data.sync.items, undefined, "旧版大数组应被移除");
  assert.equal(h.data.sync.itemsMeta.version, 3);
  const stored = await h.background.DataStore.read();
  assert.equal(stored.items.length, 2);
  assert.deepEqual(Array.from(stored.items[0].tags), ["网页"]);
  assert.equal(stored.items[0].type, "page");
  assert.ok(stored.items[0].id, "记录 ID 应自动生成");
  assert.deepEqual(h.controls.asyncErrors, []);
  popup.window.close();
});

test("网页、摘录、视频和无视频回退均按正确类型收藏", async () => {
  const h = createHarness();
  await h.chrome.runtime.onInstalled.emit();
  await h.settle();
  assert.deepEqual(h.chrome.contextMenus.created.map(menu => menu.id), ["save-page", "save-selection", "save-video", "open-settings"]);

  await clickStorageSave(h, "save-page");
  await clickStorageSave(h, "save-selection", { selectionText: "  选中的正文  " });
  h.controls.videoResponse = { hasVideo: true, currentTime: 65.8, duration: 120 };
  await clickStorageSave(h, "save-video", {}, { title: "视频标题", url: "https://www.bilibili.com/video/BV1?p=3" });
  h.controls.videoResponse = { hasVideo: false };
  await clickStorageSave(h, "save-video", {}, { title: "无视频页面" });
  h.controls.videoError = true;
  await clickStorageSave(h, "save-video", {}, { title: "通信失败页面" });
  await h.settle();

  const { items } = await h.background.DataStore.read();
  assert.equal(items.length, 5);
  assert.deepEqual(Array.from(items, item => item.type), ["page", "page", "video", "selection", "page"]);
  assert.equal(items[2].videoTime, 65.8);
  assert.equal(items[3].text, "选中的正文");
  assert.deepEqual(Array.from(items[2].tags), ["视频"]);
  assert.equal(h.controls.notifications.length, 0);
  await h.chrome.contextMenus.onClicked.emit({ menuItemId: "open-settings" }, { id: 1 });
  assert.equal(h.controls.optionsOpened, 1);
});

test("快速连续右键收藏不会相互覆盖", async () => {
  const h = createHarness();
  await Promise.all(Array.from({ length: 20 }, (_, index) =>
    clickStorageSave(h, "save-page", {}, { title: `并发收藏 ${index}`, url: `https://example.com/${index}` })));
  await h.settle();
  const { items } = await h.background.DataStore.read();
  assert.equal(items.length, 20);
  assert.equal(new Set(items.map(item => item.title)).size, 20);
  assert.deepEqual(h.controls.asyncErrors, []);
});

test("英文界面下旧中文内置标签正确迁移显示且不会重复", async () => {
  const h = createHarness({
    lang: "en",
    initialSync: { items: [Object.assign({}, oldItem, { tags: ["网页", "保留标签"] })], customTags: ["保留标签"] }
  });
  const popup = h.openPopup();
  await h.settle();
  const text = popup.document.querySelector("#item-list .item").textContent;
  assert.match(text, /Page/);
  assert.doesNotMatch(text, /网页/);
  assert.match(text, /保留标签/);
  assert.equal(popup.document.querySelectorAll("#item-list .item-tag").length, 3, "两个标签加添加入口");
  const typeFilter = [...popup.document.querySelectorAll("#tag-filters .tag-chip")].find(el => el.textContent === "Page");
  typeFilter.click();
  assert.equal(popup.document.querySelectorAll("#item-list .item").length, 1);
  assert.deepEqual(h.controls.asyncErrors, []);
  popup.window.close();
});

test("配额彻底不足时收藏失败会通知且旧数据保持可读", async () => {
  const h = createHarness({ initialSync: { items: [oldItem], customTags: [] } });
  for (let i = 0; i < 15; i++) h.data.sync[`filler${i}`] = "x".repeat(6800);
  await clickStorageSave(h, "save-page", {}, { title: "不应保存" });
  await h.settle();
  const { items } = await h.background.DataStore.read();
  assert.equal(items.length, 1);
  assert.equal(items[0].id, "old");
  assert.equal(h.controls.notifications.length, 1);
  assert.match(h.controls.notifications[0].message, /空间不足/);
  assert.equal(h.controls.asyncErrors.length, 0);
});

test("快捷键命令在当前标签页打开侧边栏", async () => {
  const h = createHarness();
  await h.chrome.commands.onCommand.emit("open-sidepanel");
  await h.settle();
  assert.equal(h.controls.panelOpened.length, 1);
  assert.equal(h.controls.panelOpened[0].tabId, 1);
  assert.deepEqual(h.controls.asyncErrors, []);
});
