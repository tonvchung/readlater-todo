// 稍后看-待办：统一数据访问、增量分块、旧数据迁移与配额清理
(() => {
  const META_KEY = "itemsMeta";
  const LEGACY_ITEMS_KEY = "items";
  const CHUNK_PREFIX = "itemsData."; // v2 整组数据分块，保留读取兼容
  const INDEX_PREFIX = "itemsIndex."; // v3 索引分块
  const ITEM_PREFIX = "itemData."; // v3 单条记录分块
  const CHUNK_SIZE = 6000;
  const DEFAULT_SETTINGS = Object.freeze({ syncEnabled: true, autoClean: false });
  const ITEM_TYPES = new Set(["page", "selection", "video", "manual"]);
  let fallbackQueue = Promise.resolve();

  function makeId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function cleanText(value, max) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  }
  function cleanTags(value, limit = Infinity) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.map(tag => cleanText(tag, 20)).filter(Boolean))].slice(0, limit);
  }
  function normalizeItem(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    let url = cleanText(input.url, 8000);
    if (url && !/^(https?|file):\/\//i.test(url)) url = "";
    const title = cleanText(input.title, 500) || url || cleanText(input.text, 80);
    const text = cleanText(input.text, 4000);
    if (!title && !url && !text) return null;
    const type = ITEM_TYPES.has(input.type) ? input.type : (url ? "page" : "manual");
    const createdAt = Number.isFinite(Number(input.createdAt)) && Number(input.createdAt) > 0
      ? Number(input.createdAt) : Date.now();
    const done = input.done === true;
    const item = {
      id: cleanText(input.id, 100) || makeId(), type, title: title || "(untitled)", url,
      tags: cleanTags(input.tags, 3), done, createdAt
    };
    if (text) item.text = text;
    if (Number.isFinite(Number(input.videoTime)) && Number(input.videoTime) >= 0) item.videoTime = Number(input.videoTime);
    if (Number.isFinite(Number(input.duration)) && Number(input.duration) >= 0) item.duration = Number(input.duration);
    if (done) {
      item.completedAt = Number.isFinite(Number(input.completedAt)) && Number(input.completedAt) > 0
        ? Number(input.completedAt) : createdAt;
    }
    return item;
  }
  function normalizeItems(value) {
    if (!Array.isArray(value)) return [];
    const ids = new Set();
    const result = [];
    for (const raw of value) {
      const item = normalizeItem(raw);
      if (!item) continue;
      if (ids.has(item.id)) item.id = makeId();
      ids.add(item.id);
      result.push(item);
    }
    return result;
  }
  function isQuotaError(error) {
    return /quota|quota_bytes|max_items|storage.*full/i.test(String(error?.message || error));
  }
  const utf8 = new TextEncoder();
  function splitString(serialized) {
    const chunks = [];
    let start = 0;
    // Chrome 按 JSON 编码后的 UTF-8 字节计量；中文、引号和反斜杠都不能按字符数估算。
    while (start < serialized.length) {
      let low = start + 1;
      let high = Math.min(serialized.length, start + CHUNK_SIZE);
      let best = start;
      while (low <= high) {
        const end = Math.floor((low + high) / 2);
        const candidate = serialized.slice(start, end);
        if (utf8.encode(JSON.stringify(candidate)).length <= CHUNK_SIZE) {
          best = end;
          low = end + 1;
        } else {
          high = end - 1;
        }
      }
      if (best === start) throw new Error("Unable to split stored data safely");
      chunks.push(serialized.slice(start, best));
      start = best;
    }
    return chunks;
  }
  function joinedChunks(raw, prefix, revision, count) {
    if (!Number.isInteger(count) || count < 0) {
      throw Object.assign(new Error("Invalid chunk metadata"), { code: "DATA_INVALID" });
    }
    const keys = Array.from({ length: count }, (_, index) => `${prefix}${revision}.${index}`);
    if (keys.some(key => typeof raw[key] !== "string")) {
      throw Object.assign(new Error("Synchronized data chunks are not complete"), { code: "SYNC_INCOMPLETE" });
    }
    return keys.map(key => raw[key]).join("");
  }
  function parseJson(text) {
    try { return JSON.parse(text); }
    catch (error) { throw Object.assign(new Error("Cannot decode stored data"), { code: "DATA_INVALID", cause: error }); }
  }
  function readV3Entries(raw, meta) {
    const count = meta.indexChunks;
    const entries = parseJson(joinedChunks(raw, INDEX_PREFIX, meta.revision, count));
    if (!Array.isArray(entries)) throw Object.assign(new Error("Invalid item index"), { code: "DATA_INVALID" });
    return entries;
  }

  async function getSettings() {
    const { settings } = await chrome.storage.local.get("settings");
    return Object.assign({}, DEFAULT_SETTINGS, settings || {});
  }
  async function setSettings(patch) {
    const settings = Object.assign(await getSettings(), patch || {});
    await chrome.storage.local.set({ settings });
    return settings;
  }
  async function getArea() {
    return (await getSettings()).syncEnabled === false ? "local" : "sync";
  }

  async function readArea(area) {
    const raw = await chrome.storage[area].get(null);
    let items;
    const meta = raw[META_KEY];
    if (meta?.version === 3 && typeof meta.revision === "string") {
      const entries = readV3Entries(raw, meta);
      items = entries.map(entry => {
        if (!Array.isArray(entry) || entry.length !== 3) {
          throw Object.assign(new Error("Invalid item entry"), { code: "DATA_INVALID" });
        }
        const [, revision, chunks] = entry;
        return parseJson(joinedChunks(raw, ITEM_PREFIX, revision, chunks));
      });
    } else if (meta?.version === 2 && typeof meta.revision === "string") {
      items = meta.chunks ? parseJson(joinedChunks(raw, CHUNK_PREFIX, meta.revision, meta.chunks)) : [];
    } else {
      items = raw[LEGACY_ITEMS_KEY] || [];
    }
    return {
      items: normalizeItems(items), customTags: cleanTags(raw.customTags, 8),
      removedFixed: cleanTags(raw.removedFixed), lastSync: Number(raw.lastSync) || 0
    };
  }

  async function removeKeys(area, keys) {
    if (!keys.length) return;
    try { await chrome.storage[area].remove(keys); }
    catch (error) { console.warn("[ReadLater] Stale chunk cleanup failed", error); }
  }

  async function writeArea(area, data) {
    const items = normalizeItems(data.items);
    const raw = await chrome.storage[area].get(null);
    const oldMeta = raw[META_KEY];
    const oldEntries = new Map();
    if (oldMeta?.version === 3 && typeof oldMeta.revision === "string") {
      for (const entry of readV3Entries(raw, oldMeta)) {
        if (Array.isArray(entry) && entry.length === 3) oldEntries.set(entry[0], entry);
      }
    }

    const values = {};
    const activeItemKeys = new Set();
    const entries = [];
    for (const item of items) {
      const serialized = JSON.stringify(item);
      const previous = oldEntries.get(item.id);
      let entry = previous;
      let unchanged = false;
      if (previous) {
        try { unchanged = joinedChunks(raw, ITEM_PREFIX, previous[1], previous[2]) === serialized; }
        catch (_) { unchanged = false; }
      }
      if (!unchanged) {
        const revision = makeId();
        const chunks = splitString(serialized);
        entry = [item.id, revision, chunks.length];
        chunks.forEach((chunk, index) => {
          const key = `${ITEM_PREFIX}${revision}.${index}`;
          values[key] = chunk;
          activeItemKeys.add(key);
        });
      } else {
        for (let index = 0; index < previous[2]; index++) activeItemKeys.add(`${ITEM_PREFIX}${previous[1]}.${index}`);
      }
      entries.push(entry);
    }

    const revision = makeId();
    const indexChunks = splitString(JSON.stringify(entries));
    const indexKeys = new Set();
    indexChunks.forEach((chunk, index) => {
      const key = `${INDEX_PREFIX}${revision}.${index}`;
      values[key] = chunk;
      indexKeys.add(key);
    });
    const now = Date.now();
    const newKeys = Object.keys(values);

    try {
      // 只写新增或变化的记录，未变化的记录直接复用，避免整库双份占空间。
      if (newKeys.length) await chrome.storage[area].set(values);
      await chrome.storage[area].set({
        [META_KEY]: { version: 3, revision, indexChunks: indexChunks.length },
        customTags: cleanTags(data.customTags, 8), removedFixed: cleanTags(data.removedFixed), lastSync: now
      });
    } catch (error) {
      await removeKeys(area, newKeys);
      throw error;
    }

    data.items = items;
    data.lastSync = now;
    try {
      const all = await chrome.storage[area].get(null);
      const stale = Object.keys(all).filter(key =>
        key === LEGACY_ITEMS_KEY || key.startsWith(CHUNK_PREFIX) ||
        (key.startsWith(ITEM_PREFIX) && !activeItemKeys.has(key)) ||
        (key.startsWith(INDEX_PREFIX) && !indexKeys.has(key)));
      await removeKeys(area, stale);
    } catch (error) {
      console.warn("[ReadLater] Post-commit cleanup deferred", error);
    }
    return data;
  }

  async function writeWithCleanup(area, data) {
    try { return await writeArea(area, data); }
    catch (error) {
      const settings = await getSettings();
      if (area !== "sync" || !settings.autoClean || !isQuotaError(error)) throw error;
      let latestError = error;
      while (isQuotaError(latestError)) {
        const completed = data.items.filter(item => item.done)
          .sort((a, b) => (a.completedAt || a.createdAt) - (b.completedAt || b.createdAt));
        if (!completed.length) throw latestError;
        const oldestId = completed[0].id;
        const remaining = data.items.filter(item => item.id !== oldestId);
        try {
          // 先提交“仅删除旧记录”的版本并释放旧分块，再重试包含新增记录的版本。
          const existingIds = new Set((await readArea(area)).items.map(item => item.id));
          const cleanupData = Object.assign({}, data, { items: remaining.filter(item => existingIds.has(item.id)) });
          await writeArea(area, cleanupData);
          data.items = remaining;
          return await writeArea(area, data);
        } catch (retryError) {
          data.items = remaining;
          latestError = retryError;
        }
      }
      throw latestError;
    }
  }

  function withWriteLock(task) {
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      return navigator.locks.request("readlater-todo-data-write", { mode: "exclusive" }, task);
    }
    const result = fallbackQueue.then(task, task);
    fallbackQueue = result.catch(() => {});
    return result;
  }
  async function read() { return readArea(await getArea()); }
  async function update(mutator) {
    return withWriteLock(async () => {
      const area = await getArea();
      const data = await readArea(area);
      await mutator(data);
      data.items = normalizeItems(data.items);
      data.customTags = cleanTags(data.customTags, 8);
      return writeWithCleanup(area, data);
    });
  }
  async function setSyncEnabled(enabled) {
    return withWriteLock(async () => {
      const settings = await getSettings();
      const from = settings.syncEnabled === false ? "local" : "sync";
      const to = enabled === false ? "local" : "sync";
      if (from === to) return settings;
      const data = await readArea(from);
      await writeWithCleanup(to, data);
      await chrome.storage.local.set({ settings: Object.assign({}, settings, { syncEnabled: to === "sync" }) });
      // 原区域保留为备份，避免迁移成功后的清理失败造成数据丢失。
      return getSettings();
    });
  }
  async function migrate() {
    const area = await getArea();
    const raw = await chrome.storage[area].get([META_KEY, LEGACY_ITEMS_KEY]);
    if (raw[META_KEY]?.version === 3 || (!raw[META_KEY] && !Array.isArray(raw[LEGACY_ITEMS_KEY]))) return;
    await update(() => {});
  }
  async function touch() {
    const area = await getArea();
    const now = Date.now();
    await chrome.storage[area].set({ lastSync: now });
    return now;
  }

  globalThis.DataStore = Object.freeze({
    read, readArea, update, getArea, getSettings, setSettings, setSyncEnabled, migrate, touch,
    normalizeItem, normalizeItems, isQuotaError,
    CHUNK_SIZE, CHUNK_PREFIX, INDEX_PREFIX, ITEM_PREFIX, META_KEY
  });
})();
