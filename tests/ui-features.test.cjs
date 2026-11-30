const test = require("node:test");
const assert = require("node:assert/strict");
const { createHarness, keydown, settle } = require("./helpers.cjs");

const baseItem = { id: "old", type: "page", title: "旧网页", url: "https://example.com", tags: ["网页"], done: false, createdAt: 1 };
function chip(document, text) {
  return [...document.querySelectorAll("#tag-filters .tag-chip")].find(element => element.textContent === text);
}
async function addTodo(h, document, value) {
  const input = document.getElementById("input-todo");
  input.value = value;
  await keydown(h.openPopupWindow || input.ownerDocument.defaultView, input, "Enter");
}
async function closeModal(document) {
  document.getElementById("modal-ok").click();
  await settle();
}
async function setInput(window, element, value, eventName = "input") {
  element.value = value;
  element.dispatchEvent(new window.Event(eventName, { bubbles: true }));
  await settle();
}

test("手动待办、完成状态、筛选、搜索和删除确认全流程", async () => {
  const h = createHarness({ initialSync: { items: [baseItem], customTags: [] } });
  const popup = h.openPopup();
  const { window, document } = popup;
  await settle();
  const input = document.getElementById("input-todo");
  input.value = "准备生产发布";
  await keydown(window, input, "Enter");
  assert.equal((await h.background.DataStore.read()).items[0].title, "准备生产发布");
  assert.equal(input.value, "");

  const first = document.querySelector("#item-list .item");
  const checkbox = first.querySelector(".item-checkbox");
  checkbox.checked = true;
  checkbox.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  assert.equal((await h.background.DataStore.read()).items[0].done, true);
  assert.ok((await h.background.DataStore.read()).items[0].completedAt > 0);

  chip(document, "已完成").click();
  assert.equal(document.querySelectorAll("#item-list .item").length, 1);
  assert.match(document.querySelector("#item-list .item-title").textContent, /准备生产发布/);
  chip(document, "未完成").click();
  assert.equal(document.querySelectorAll("#item-list .item").length, 1);
  assert.match(document.querySelector("#item-list .item-title").textContent, /旧网页/);
  chip(document, "全部").click();

  await setInput(window, document.getElementById("input-search"), "不存在的关键词");
  assert.equal(document.querySelectorAll("#item-list .item").length, 0);
  assert.equal(document.getElementById("empty").textContent, "没有匹配的内容");
  await setInput(window, document.getElementById("input-search"), "旧网页");
  assert.equal(document.querySelectorAll("#item-list .item").length, 1);
  await setInput(window, document.getElementById("input-search"), "");

  document.querySelector("#item-list .item-del").click();
  await settle();
  assert.ok(!document.getElementById("modal-overlay").classList.contains("hidden"));
  document.getElementById("modal-cancel").click();
  await settle();
  assert.equal((await h.background.DataStore.read()).items.length, 2, "取消删除不应修改数据");
  document.querySelector("#item-list .item-del").click();
  await settle();
  await closeModal(document);
  assert.equal((await h.background.DataStore.read()).items.length, 1);
  assert.equal(document.querySelectorAll("#item-list .item").length, 1);
  assert.deepEqual(h.controls.asyncErrors, []);
  window.close();
});

test("自定义标签添加、两个上限、移除恢复按钮和导航删除", async () => {
  const h = createHarness({ initialSync: { items: [baseItem], customTags: [] } });
  const { window, document } = h.openPopup();
  await settle();

  document.querySelector(".tag-manage").click();
  document.getElementById("input-new-tag").value = "工作";
  document.getElementById("btn-add-tag").click();
  await settle();
  document.getElementById("btn-close-tag-panel").click();
  assert.deepEqual(Array.from((await h.background.DataStore.read()).customTags), ["工作"]);

  async function addItemTag(name) {
    document.querySelector("#item-list .tag-add").click();
    await settle();
    document.getElementById("modal-input").value = name;
    await closeModal(document);
  }
  await addItemTag("工作");
  await addItemTag("摘录");
  assert.equal(document.querySelectorAll("#item-list .item-tag:not(.tag-add)").length, 3);
  assert.equal(document.querySelector("#item-list .tag-add"), null, "两个自定义标签后应隐藏添加按钮");

  const removable = [...document.querySelectorAll("#item-list .item-tag")].find(el => el.textContent === "工作");
  removable.click();
  await settle();
  assert.ok(document.querySelector("#item-list .tag-add"), "删除一个后应恢复添加按钮");
  assert.equal(document.querySelector("#item-list .item-tag.tag-fixed").onclick, null, "内置标签不可移除");

  const customFilter = [...document.querySelectorAll("#tag-filters .tag-chip.deletable")].find(el => el.textContent.includes("工作"));
  customFilter.querySelector(".tag-del").click();
  await settle();
  await closeModal(document);
  assert.deepEqual(Array.from((await h.background.DataStore.read()).customTags), []);
  assert.ok(!(await h.background.DataStore.read()).items[0].tags.includes("工作"));

  document.querySelector(".tag-manage").click();
  for (let i = 0; i < 8; i++) {
    document.getElementById("input-new-tag").value = `标签${i}`;
    document.getElementById("btn-add-tag").click();
    await settle();
  }
  document.getElementById("input-new-tag").value = "第九个";
  document.getElementById("btn-add-tag").click();
  await settle();
  assert.match(document.getElementById("modal-text").textContent, /最多 8 个/);
  await closeModal(document);
  assert.equal((await h.background.DataStore.read()).customTags.length, 8);
  assert.deepEqual(h.controls.asyncErrors, []);
  window.close();
});

test("导出包含自定义标签，导入去重并拒绝损坏文件", async () => {
  const h = createHarness({ initialSync: { items: [baseItem], customTags: ["工作"] } });
  const { window, document } = h.openPopup();
  await settle();
  document.getElementById("btn-export").click();
  await settle();
  assert.equal(h.controls.downloads.length, 1);
  assert.match(h.controls.downloads[0].name, /^readlater-backup-.*\.json$/);
  const exported = JSON.parse(await h.controls.exportBlob.text());
  assert.equal(exported.version, 2);
  assert.deepEqual(exported.customTags, ["工作"]);
  assert.equal(exported.items.length, 1);

  const payload = {
    version: 2, customTags: ["阅读", "工作"],
    items: [baseItem, { id: "imported", type: "manual", title: "导入待办", tags: ["待办", "阅读"], createdAt: 2 }]
  };
  const input = document.getElementById("file-import");
  const file = new window.File([JSON.stringify(payload)], "backup.json", { type: "application/json" });
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  await closeModal(document);
  const result = await h.background.DataStore.read();
  assert.equal(result.items.length, 2, "相同 ID 应去重");
  assert.ok(result.items.some(item => item.id === "imported"));
  assert.ok(result.customTags.includes("阅读"));

  const bad = new window.File(["{bad json"], "bad.json", { type: "application/json" });
  Object.defineProperty(input, "files", { configurable: true, value: [bad] });
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  assert.match(document.getElementById("modal-text").textContent, /导入失败/);
  await closeModal(document);
  assert.equal((await h.background.DataStore.read()).items.length, 2);
  assert.deepEqual(h.controls.asyncErrors, []);
  window.close();
});

test("视频跳转保留原参数并支持回到顶部", async () => {
  const videos = [
    { id: "b", type: "video", title: "B站", url: "https://www.bilibili.com/video/BV1?p=3", tags: ["视频"], videoTime: 65.9, createdAt: 1 },
    { id: "y", type: "video", title: "YouTube", url: "https://youtu.be/abc?list=xyz", tags: ["视频"], videoTime: 65.9, createdAt: 2 }
  ];
  const h = createHarness({ initialSync: { items: videos } });
  const { window, document } = h.openPopup();
  await settle();
  const titles = document.querySelectorAll("#item-list .item-title");
  titles[0].click();
  titles[1].click();
  const b = new URL(h.controls.createdTabs[0].url);
  assert.equal(b.searchParams.get("p"), "3");
  assert.equal(b.searchParams.get("t"), "65");
  const y = new URL(h.controls.createdTabs[1].url);
  assert.equal(y.searchParams.get("list"), "xyz");
  assert.equal(y.searchParams.get("t"), "65s");

  const list = document.getElementById("item-list");
  list.scrollTop = 400;
  list.dispatchEvent(new window.Event("scroll"));
  assert.equal(document.getElementById("btn-top").hidden, false);
  document.getElementById("btn-top").click();
  assert.equal(list.scrollTop, 0);
  window.close();
});

test("手动同步、同步关闭提示和失败恢复", async () => {
  const h = createHarness({ initialSync: { items: [baseItem] } });
  const { window, document } = h.openPopup();
  await settle();
  document.getElementById("btn-sync").click();
  await settle();
  assert.ok(h.data.sync.lastSync > 0);
  assert.equal(document.getElementById("btn-sync").disabled, false);

  await h.background.DataStore.setSettings({ syncEnabled: false });
  await settle();
  assert.equal(document.getElementById("sync-status").textContent, "仅存本机");
  document.getElementById("btn-sync").click();
  await settle();
  assert.match(document.getElementById("modal-text").textContent, /同步已关闭/);
  await closeModal(document);

  await h.background.DataStore.setSettings({ syncEnabled: true });
  h.controls.failNextSet.sync = "network unavailable";
  document.getElementById("btn-sync").click();
  await settle();
  assert.match(document.getElementById("modal-text").textContent, /无法写入同步存储/);
  await closeModal(document);
  assert.equal(document.getElementById("btn-sync").disabled, false);
  assert.deepEqual(h.controls.asyncErrors, []);
  window.close();
});

test("设置页显示快捷键并进入原生设置，开关状态可保存", async () => {
  const h = createHarness({ initialSync: { items: [baseItem], customTags: ["工作"] } });
  const { window, document } = h.openOptions();
  await settle();
  assert.equal(document.getElementById("hotkey-input").value, "Alt+Shift+R");
  assert.equal(document.getElementById("about-version").textContent, "v1.1.0");
  assert.equal(document.getElementById("about-author").textContent, "tonv.cc");
  document.getElementById("btn-open-shortcuts").click();
  assert.equal(h.controls.createdTabs[0].url, "chrome://extensions/shortcuts");

  const sync = document.getElementById("opt-sync");
  sync.checked = false;
  sync.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  assert.equal((await h.background.DataStore.getSettings()).syncEnabled, false);
  assert.equal((await h.background.DataStore.readArea("local")).items.length, 1);
  const clean = document.getElementById("opt-autoclean");
  clean.checked = true;
  clean.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  assert.equal((await h.background.DataStore.getSettings()).autoClean, true);
  assert.equal(typeof h.chrome.commands.update, "undefined");
  assert.deepEqual(h.controls.asyncErrors, []);
  window.close();
});
