const test = require("node:test");
const assert = require("node:assert/strict");
const { createHarness } = require("./helpers.cjs");

function record(id, text = "正文", done = false, completedAt = 0) {
  return {
    id, type: "selection", title: id, url: "https://example.com", text,
    tags: ["摘录"], done, createdAt: 1, completedAt: done ? completedAt : undefined
  };
}

test("超过旧版 8KB 单项限制的数据可分块保存并完整读回", async () => {
  const h = createHarness({ background: false });
  const store = h.background.DataStore;
  await store.update(data => {
    for (let i = 0; i < 20; i++) data.items.push(record(`item-${i}`, "a".repeat(4000)));
  });
  const meta = h.data.sync.itemsMeta;
  assert.equal(meta.version, 3);
  assert.ok(meta.indexChunks >= 1);
  const chunkKeys = Object.keys(h.data.sync).filter(key => key.startsWith(store.ITEM_PREFIX));
  assert.ok(chunkKeys.length > 10, "每条记录应独立分块");
  for (const key of chunkKeys) {
    assert.ok(h.data.sync[key].length <= store.CHUNK_SIZE);
    assert.ok(key.length + JSON.stringify(h.data.sync[key]).length <= 8192);
  }
  assert.equal(h.data.sync.items, undefined);
  const result = await store.read();
  assert.equal(result.items.length, 20);
  assert.equal(result.items[0].text.length, 4000);
  assert.equal(result.items[19].id, "item-19");
});

test("后台和侧边栏跨上下文并发写入使用同一把锁", async () => {
  const h = createHarness();
  const popup = h.openPopup();
  await h.settle();
  const foreground = popup.window.DataStore;
  const background = h.background.DataStore;
  await Promise.all(Array.from({ length: 30 }, (_, index) => {
    const store = index % 2 ? foreground : background;
    return store.update(data => data.items.push(record(`parallel-${index}`)));
  }));
  await h.settle();
  const result = await background.read();
  assert.equal(result.items.length, 30);
  assert.equal(new Set(Array.from(result.items, item => item.id)).size, 30);
  assert.deepEqual(h.controls.asyncErrors, []);
  popup.window.close();
});

test("配额不足且开启自动清理时优先删除最早完成的记录", async () => {
  const h = createHarness({ background: false, settings: { autoClean: true } });
  const store = h.background.DataStore;
  await store.update(data => {
    data.items.push(record("done-oldest", "a".repeat(4000), true, 100));
    data.items.push(record("done-newer", "b".repeat(4000), true, 200));
    for (let i = 0; i < 10; i++) data.items.push(record(`undone-${i}`, "c".repeat(4000)));
  });
  for (let i = 0; i < 8; i++) h.data.sync[`filler-${i}`] = "x".repeat(6300);

  await store.update(data => data.items.unshift(record("new-item", "d".repeat(4000))));
  const result = await store.read();
  assert.ok(result.items.some(item => item.id === "new-item"));
  assert.ok(!result.items.some(item => item.id === "done-oldest"));
  assert.ok(result.items.some(item => item.id === "done-newer"));
  assert.equal(result.items.filter(item => item.id.startsWith("undone-")).length, 10);
});

test("未开启自动清理时写入失败不会破坏上一版数据", async () => {
  const h = createHarness({ background: false, settings: { autoClean: false } });
  const store = h.background.DataStore;
  await store.update(data => {
    for (let i = 0; i < 12; i++) data.items.push(record(`old-${i}`, "a".repeat(4000)));
  });
  const before = JSON.stringify(await store.read());
  for (let i = 0; i < 8; i++) h.data.sync[`filler-${i}`] = "x".repeat(6500);
  await assert.rejects(store.update(data => data.items.push(record("should-fail", "b".repeat(4000)))), /QUOTA/);
  assert.equal(JSON.stringify(await store.read()), before);
});

test("关闭和重新开启同步会迁移数据，迁移失败不改变设置", async () => {
  const h = createHarness({ background: false, initialSync: { items: [record("sync-old")], customTags: ["工作"] } });
  const store = h.background.DataStore;
  await store.setSyncEnabled(false);
  assert.equal((await store.getSettings()).syncEnabled, false);
  assert.equal((await store.readArea("local")).items[0].id, "sync-old");
  assert.equal((await store.readArea("local")).customTags[0], "工作");
  await store.update(data => data.items.push(record("local-new")));

  for (let i = 0; i < 15; i++) h.data.sync[`filler-${i}`] = "x".repeat(6800);
  await assert.rejects(store.setSyncEnabled(true), /QUOTA/);
  assert.equal((await store.getSettings()).syncEnabled, false);
  assert.equal((await store.readArea("local")).items.length, 2);

  await h.chrome.storage.sync.remove(Object.keys(h.data.sync).filter(key => key.startsWith("filler-")));
  await store.setSyncEnabled(true);
  assert.equal((await store.getSettings()).syncEnabled, true);
  const migrated = await store.readArea("sync");
  assert.equal(migrated.items.length, 2);
  assert.ok(migrated.items.some(item => item.id === "local-new"));
});

test("云端分块不完整时读取报错且界面保留当前列表", async () => {
  const h = createHarness({ initialSync: { items: [record("visible")] } });
  const popup = h.openPopup();
  await h.settle();
  await h.background.DataStore.update(() => {});
  await h.settle();
  assert.equal(popup.document.querySelectorAll("#item-list .item").length, 1);
  const chunk = Object.keys(h.data.sync).find(key => key.startsWith(h.background.DataStore.ITEM_PREFIX));
  delete h.data.sync[chunk];
  await assert.rejects(h.background.DataStore.read(), error => error.code === "SYNC_INCOMPLETE");
  await popup.window.eval("load()");
  assert.equal(popup.document.querySelectorAll("#item-list .item").length, 1);
  assert.match(popup.document.getElementById("sync-status").textContent, /等待同步/);
  popup.window.close();
});

test("导入前标准化会拦截危险 URL、异常类型和超长字段", async () => {
  const h = createHarness({ background: false });
  const store = h.background.DataStore;
  const item = store.normalizeItem({
    id: "x", type: "unknown", title: "  标题  ", url: "javascript:alert(1)",
    text: `  ${"a".repeat(5000)}  `, tags: ["a", "a", "b", "c", "d"], done: "yes"
  });
  assert.equal(item.url, "");
  assert.equal(item.title, "标题");
  assert.equal(item.text.length, 4000);
  assert.equal(item.done, false);
  assert.deepEqual(Array.from(item.tags), ["a", "b", "c"]);
  const pair = store.normalizeItems([record("same"), record("same")]);
  assert.notEqual(pair[0].id, pair[1].id);
});


test("中文长摘录按 UTF-8 字节安全分块且内容不丢失", async () => {
  const h = createHarness({ background: false });
  const store = h.background.DataStore;
  await store.update(data => data.items.push(record("cjk", "中".repeat(4000))));
  const result = await store.read();
  assert.equal(result.items[0].text, "中".repeat(4000));
  const chunks = Object.entries(h.data.sync).filter(([key]) => key.startsWith(store.ITEM_PREFIX));
  assert.ok(chunks.length >= 2);
  for (const [key, value] of chunks) {
    assert.ok(Buffer.byteLength(JSON.stringify(value), "utf8") <= store.CHUNK_SIZE);
    assert.ok(Buffer.byteLength(key + JSON.stringify(value), "utf8") < 8192);
  }
});
