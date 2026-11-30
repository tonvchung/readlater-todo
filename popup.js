// 稍后看-待办：侧边栏界面与全部数据操作
const t = (key, subs) => chrome.i18n.getMessage(key, subs);

const TYPE_TAG = { page: t("tagPage"), selection: t("tagClip"), video: t("tagVideo"), manual: t("tagTodo") };
const FIXED_TAGS = Object.values(TYPE_TAG);
const TYPE_ALIASES = {
  page: ["网页", "Page"], selection: ["摘录", "Clip"],
  video: ["视频", "Video"], manual: ["待办", "Todo"]
};

let items = [];
let customTags = [];
let removedFixed = [];
let activeFilter = "all";
let keyword = "";
let loadSequence = 0;

function applyStaticI18n() {
  document.documentElement.lang = chrome.i18n.getUILanguage().startsWith("zh") ? "zh-CN" : "en";
  document.title = t("appName");
  document.querySelectorAll("[data-i18n]").forEach(el => {
    const message = t(el.dataset.i18n); if (message) el.textContent = message;
  });
  document.querySelectorAll("[data-i18n-ph]").forEach(el => {
    const message = t(el.dataset.i18nPh); if (message) el.placeholder = message;
  });
  document.querySelectorAll("[data-i18n-title]").forEach(el => {
    const message = t(el.dataset.i18nTitle); if (message) el.title = message;
  });
  document.querySelectorAll("[data-i18n-aria]").forEach(el => {
    const message = t(el.dataset.i18nAria); if (message) el.setAttribute("aria-label", message);
  });
}

function showModal({ message, okText, alertOnly = false, withInput = false, defaultValue = "" }) {
  return new Promise(resolve => {
    const overlay = document.getElementById("modal-overlay");
    const text = document.getElementById("modal-text");
    const input = document.getElementById("modal-input");
    const okBtn = document.getElementById("modal-ok");
    const cancelBtn = document.getElementById("modal-cancel");
    text.textContent = message;
    input.hidden = !withInput;
    if (withInput) input.value = defaultValue;
    okBtn.textContent = okText || t("btnOk");
    cancelBtn.textContent = t("btnCancel");
    cancelBtn.hidden = alertOnly;
    overlay.classList.remove("hidden");
    const close = value => {
      overlay.classList.add("hidden");
      cancelBtn.hidden = false;
      okBtn.onclick = cancelBtn.onclick = overlay.onkeydown = null;
      resolve(value);
    };
    okBtn.onclick = () => close(withInput ? (input.value.trim() || null) : true);
    cancelBtn.onclick = () => close(null);
    overlay.onkeydown = event => {
      if (event.key === "Escape") close(null);
      if (event.key === "Enter" && !event.shiftKey) okBtn.click();
    };
    if (withInput) { input.focus(); input.select(); } else okBtn.focus();
  });
}
const showConfirm = message => showModal({ message });
const showPrompt = (message, value) => showModal({ message, withInput: true, defaultValue: value });
const showAlert = message => showModal({ message, alertOnly: true }).then(() => {});

function applyData(data) {
  items = data.items || [];
  customTags = data.customTags || [];
  removedFixed = data.removedFixed || [];
}

async function load() {
  const sequence = ++loadSequence;
  try {
    const data = await DataStore.read();
    if (sequence !== loadSequence) return;
    applyData(data);
    render();
  } catch (error) {
    // 云端分块可能尚未全部到达，保留当前列表，绝不以空数组覆盖。
    console.warn("[ReadLater] Load deferred", error);
    setSyncStatus(t("syncWaiting"), "busy");
  }
}

async function commit(mutator) {
  try {
    const data = await DataStore.update(mutator);
    applyData(data);
    render();
    refreshSyncStatus();
    return true;
  } catch (error) {
    console.error("[ReadLater] Update failed", error);
    await showAlert(DataStore.isQuotaError(error) ? t("alertQuota") : t("alertSaveFailed"));
    await load();
    return false;
  }
}

function itemTagParts(item) {
  const fixed = TYPE_TAG[item.type] || TYPE_TAG.page;
  const ownAliases = TYPE_ALIASES[item.type] || [];
  const custom = [...new Set((item.tags || []).filter(tag => tag !== fixed && !ownAliases.includes(tag)))];
  return { fixed, custom };
}

function allTags() {
  return [...FIXED_TAGS, ...customTags.filter(tag => !FIXED_TAGS.includes(tag))];
}

function render() {
  renderFilters();
  renderList();
}

function addFilterChip(box, id, label, deletable = false) {
  const chip = document.createElement("span");
  chip.className = "tag-chip" + (id === activeFilter ? " active" : "") + (deletable ? " deletable" : "");
  chip.setAttribute("role", "button");
  chip.tabIndex = 0;
  const text = document.createElement("span");
  text.textContent = label;
  chip.appendChild(text);
  if (deletable) {
    const del = document.createElement("button");
    del.className = "tag-del";
    del.textContent = "✕";
    del.title = t("deleteTag", label);
    del.setAttribute("aria-label", del.title);
    del.onclick = event => { event.stopPropagation(); deleteTag(label); };
    chip.appendChild(del);
  }
  const activate = () => { activeFilter = id; render(); };
  chip.onclick = activate;
  chip.onkeydown = event => { if (event.key === "Enter" || event.key === " ") activate(); };
  box.appendChild(chip);
}

function renderFilters() {
  const box = document.getElementById("tag-filters");
  box.innerHTML = "";
  addFilterChip(box, "all", t("tagAll"));
  addFilterChip(box, "undone", t("tagUndone"));
  addFilterChip(box, "done", t("tagDone"));
  for (const [type, label] of Object.entries(TYPE_TAG)) addFilterChip(box, `type:${type}`, label);
  for (const tag of customTags) {
    if (!FIXED_TAGS.includes(tag)) addFilterChip(box, `custom:${tag}`, tag, true);
  }
  const manage = document.createElement("span");
  manage.className = "tag-chip tag-manage";
  manage.textContent = t("tagManage");
  manage.setAttribute("role", "button");
  manage.tabIndex = 0;
  manage.onclick = openTagPanel;
  manage.onkeydown = event => { if (event.key === "Enter" || event.key === " ") openTagPanel(); };
  box.appendChild(manage);
}

function renderList() {
  const list = document.getElementById("item-list");
  const empty = document.getElementById("empty");
  list.innerHTML = "";

  let shown = items;
  if (activeFilter === "undone") shown = items.filter(item => !item.done);
  else if (activeFilter === "done") shown = items.filter(item => item.done);
  else if (activeFilter.startsWith("type:")) {
    const type = activeFilter.slice(5);
    shown = items.filter(item => item.type === type);
  } else if (activeFilter.startsWith("custom:")) {
    const tag = activeFilter.slice(7);
    shown = items.filter(item => itemTagParts(item).custom.includes(tag));
  }

  if (keyword) {
    const needle = keyword.toLocaleLowerCase();
    shown = shown.filter(item =>
      (item.title || "").toLocaleLowerCase().includes(needle) ||
      (item.text || "").toLocaleLowerCase().includes(needle));
  }

  empty.style.display = shown.length ? "none" : "block";
  if (!shown.length) empty.textContent = (keyword || activeFilter !== "all") ? t("emptyNoMatch") : t("emptyList");

  for (const item of shown) list.appendChild(renderItem(item));
}

function renderItem(item) {
  const li = document.createElement("li");
  li.className = "item" + (item.done ? " done" : "");
  li.dataset.itemId = item.id;

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "item-checkbox";
  checkbox.checked = !!item.done;
  checkbox.setAttribute("aria-label", t("toggleDone", item.title));
  checkbox.onchange = async () => {
    checkbox.disabled = true;
    await commit(data => {
      const target = data.items.find(entry => entry.id === item.id);
      if (!target) return;
      target.done = checkbox.checked;
      if (target.done) target.completedAt = Date.now();
      else delete target.completedAt;
    });
    checkbox.disabled = false;
  };

  const main = document.createElement("div");
  main.className = "item-main";
  const title = document.createElement("div");
  title.className = "item-title";
  title.textContent = item.title || "(untitled)";
  title.title = item.url || item.title;
  title.setAttribute("role", item.url ? "link" : "text");
  if (item.url) {
    title.tabIndex = 0;
    const open = () => {
      const url = buildItemUrl(item);
      if (url) chrome.tabs.create({ url });
    };
    title.onclick = open;
    title.onkeydown = event => { if (event.key === "Enter") open(); };
  }
  main.appendChild(title);

  if (item.text) {
    const text = document.createElement("div");
    text.className = "item-text";
    text.textContent = item.text;
    text.title = item.text;
    main.appendChild(text);
  }

  const meta = document.createElement("div");
  meta.className = "item-meta";
  if (item.type === "video" && item.videoTime != null) {
    const videoTime = document.createElement("span");
    videoTime.className = "item-time";
    videoTime.textContent = "▶ " + fmtTime(item.videoTime);
    meta.appendChild(videoTime);
  }

  const parts = itemTagParts(item);
  appendItemTag(meta, parts.fixed, item.type, false, item);
  for (const tag of parts.custom) {
    const colorType = Object.keys(TYPE_ALIASES).find(type => TYPE_ALIASES[type].includes(tag));
    appendItemTag(meta, tag, colorType || "", true, item);
  }
  if (parts.custom.length < 2) {
    const add = document.createElement("button");
    add.className = "item-tag tag-add";
    add.textContent = "＋";
    add.title = t("addItemTag");
    add.setAttribute("aria-label", add.title);
    add.onclick = event => { event.stopPropagation(); addTagToItem(item); };
    meta.appendChild(add);
  }

  const time = document.createElement("span");
  time.className = "item-time";
  time.textContent = new Date(item.createdAt).toLocaleDateString();
  meta.appendChild(time);
  main.appendChild(meta);

  const del = document.createElement("button");
  del.className = "item-del";
  del.textContent = "✕";
  del.title = t("deleteItem");
  del.setAttribute("aria-label", del.title);
  del.onclick = async () => {
    if (!await showConfirm(t("confirmDelItem"))) return;
    await commit(data => { data.items = data.items.filter(entry => entry.id !== item.id); });
  };

  li.appendChild(checkbox);
  li.appendChild(main);
  li.appendChild(del);
  return li;
}

function appendItemTag(meta, label, colorType, removable, item) {
  const tag = document.createElement("span");
  tag.className = "item-tag" + (removable ? "" : " tag-fixed");
  tag.textContent = label;
  if (colorType) tag.dataset.tagKey = colorType;
  if (removable) {
    tag.title = t("removeTag", label);
    tag.setAttribute("role", "button");
    tag.tabIndex = 0;
    const remove = event => {
      event.stopPropagation();
      commit(data => {
        const target = data.items.find(entry => entry.id === item.id);
        if (target) target.tags = (target.tags || []).filter(value => value !== label);
      });
    };
    tag.onclick = remove;
    tag.onkeydown = event => { if (event.key === "Enter") remove(event); };
  }
  meta.appendChild(tag);
}

function buildItemUrl(item) {
  if (!item.url) return "";
  try {
    const url = new URL(item.url);
    if (item.type === "video" && Number(item.videoTime) > 0) {
      const seconds = Math.floor(Number(item.videoTime));
      const host = url.hostname.toLowerCase();
      if (host === "bilibili.com" || host.endsWith(".bilibili.com")) {
        url.searchParams.set("t", String(seconds));
      } else if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be") {
        url.searchParams.set("t", `${seconds}s`);
      } else {
        url.hash = `t=${seconds}`;
      }
    }
    return url.href;
  } catch (_) { return ""; }
}

function fmtTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}

async function addTagToItem(item) {
  const parts = itemTagParts(item);
  if (parts.custom.length >= 2) { await showAlert(t("alertTagLimit2")); return; }
  const choices = allTags().filter(tag => tag !== parts.fixed && !parts.custom.includes(tag));
  const choice = await showPrompt(t("promptAddTag") + (choices.length ? "\n" + choices.join(" / ") : ""), choices[0] || "");
  if (!choice) return;
  const tag = choice.trim().slice(0, 20);
  if (!tag) return;
  if (!allTags().includes(tag) && customTags.length >= 8) { await showAlert(t("alertCustomMax")); return; }
  await commit(data => {
    if (!allTags().includes(tag) && !data.customTags.includes(tag) && !FIXED_TAGS.includes(tag)) data.customTags.push(tag);
    const target = data.items.find(entry => entry.id === item.id);
    if (!target) return;
    const current = itemTagParts(target);
    if (current.custom.length >= 2 || current.custom.includes(tag)) return;
    target.tags = [...new Set([TYPE_TAG[target.type], ...current.custom, tag])];
  });
}

async function deleteTag(tag) {
  if (!customTags.includes(tag)) return;
  if (!await showConfirm(t("confirmDelTag", tag))) return;
  const ok = await commit(data => {
    data.customTags = data.customTags.filter(value => value !== tag);
    for (const item of data.items) item.tags = (item.tags || []).filter(value => value !== tag);
  });
  if (ok && activeFilter === `custom:${tag}`) { activeFilter = "all"; render(); }
}

let addingTodo = false;
document.getElementById("input-todo").addEventListener("keydown", async event => {
  if (event.key !== "Enter" || addingTodo) return;
  const input = event.target;
  const value = input.value.trim();
  if (!value) return;
  addingTodo = true;
  input.disabled = true;
  const ok = await commit(data => {
    data.items.unshift({
      type: "manual", title: value.slice(0, 200), tags: [TYPE_TAG.manual],
      done: false, createdAt: Date.now()
    });
  });
  if (ok) input.value = "";
  input.disabled = false;
  addingTodo = false;
  input.focus();
});

document.getElementById("input-search").addEventListener("input", event => {
  keyword = event.target.value.trim();
  renderList();
});

document.getElementById("btn-export").onclick = async () => {
  try {
    const data = await DataStore.read();
    const payload = {
      app: "readlater-todo", version: 2, exportedAt: new Date().toISOString(),
      items: data.items, customTags: data.customTags
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `readlater-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } catch (error) {
    await showAlert(t("alertExportFail"));
  }
};

document.getElementById("btn-import").onclick = () => document.getElementById("file-import").click();
document.getElementById("file-import").addEventListener("change", event => {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const parsed = JSON.parse(reader.result);
      const array = Array.isArray(parsed) ? parsed : parsed.items;
      if (!Array.isArray(array)) throw new Error("format");
      const imported = DataStore.normalizeItems(array);
      const importedTags = Array.isArray(parsed.customTags)
        ? [...new Set(parsed.customTags.filter(tag => typeof tag === "string").map(tag => tag.trim().slice(0, 20)).filter(Boolean))]
        : [];
      let added = 0;
      const ok = await commit(data => {
        const ids = new Set(data.items.map(item => item.id));
        for (const item of imported) {
          if (ids.has(item.id)) continue;
          ids.add(item.id);
          data.items.push(item);
          added++;
        }
        data.customTags = [...new Set([...data.customTags, ...importedTags])]
          .filter(tag => !FIXED_TAGS.includes(tag)).slice(0, 8);
      });
      if (ok) await showAlert(t("alertImportDone", String(added)));
    } catch (error) {
      await showAlert(t("alertImportFail", error.message));
    }
    input.value = "";
  };
  reader.onerror = () => showAlert(t("alertImportFail", "file"));
  reader.readAsText(file);
});

function openTagPanel() {
  document.getElementById("tag-panel").classList.remove("hidden");
  renderCustomTags();
  document.getElementById("input-new-tag").focus();
}
function closeTagPanel() {
  document.getElementById("tag-panel").classList.add("hidden");
  render();
}
function renderCustomTags() {
  const box = document.getElementById("custom-tags");
  box.innerHTML = "";
  if (!customTags.length) {
    const span = document.createElement("span");
    span.className = "no-custom-tags";
    span.textContent = t("noCustomTags");
    box.appendChild(span);
    return;
  }
  for (const tag of customTags) {
    const chip = document.createElement("span");
    chip.className = "tag-chip";
    const label = document.createElement("span");
    label.textContent = tag;
    chip.appendChild(label);
    const del = document.createElement("button");
    del.className = "tag-del";
    del.textContent = "✕";
    del.title = t("deleteTag", tag);
    del.setAttribute("aria-label", del.title);
    del.onclick = async event => {
      event.stopPropagation();
      await deleteTag(tag);
      renderCustomTags();
    };
    chip.appendChild(del);
    box.appendChild(chip);
  }
}

document.getElementById("btn-add-tag").onclick = async () => {
  const input = document.getElementById("input-new-tag");
  const tag = input.value.trim().slice(0, 20);
  if (!tag) return;
  if (FIXED_TAGS.includes(tag) || customTags.includes(tag)) { await showAlert(t("alertTagExists")); return; }
  if (customTags.length >= 8) { await showAlert(t("alertCustomMax")); return; }
  const ok = await commit(data => {
    if (!data.customTags.includes(tag) && data.customTags.length < 8) data.customTags.push(tag);
  });
  if (ok) { input.value = ""; renderCustomTags(); }
  input.focus();
};
document.getElementById("input-new-tag").addEventListener("keydown", event => {
  if (event.key === "Enter") document.getElementById("btn-add-tag").click();
});
document.getElementById("btn-close-tag-panel").onclick = closeTagPanel;

const syncStatusEl = document.getElementById("sync-status");
function fmtSyncTime(timestamp) {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
function setSyncStatus(text, className) {
  syncStatusEl.textContent = text;
  syncStatusEl.className = "sync-status" + (className ? " " + className : "");
}
async function refreshSyncStatus() {
  try {
    const settings = await DataStore.getSettings();
    if (settings.syncEnabled === false) { setSyncStatus(t("syncClosed"), ""); return; }
    const area = await DataStore.getArea();
    const { lastSync } = await chrome.storage[area].get("lastSync");
    if (lastSync) setSyncStatus(t("syncSynced", fmtSyncTime(lastSync)), "ok");
    else setSyncStatus(t("syncWaiting"), "");
  } catch (_) { setSyncStatus(t("syncWaiting"), ""); }
}
async function manualSync() {
  const settings = await DataStore.getSettings();
  if (settings.syncEnabled === false) { await showAlert(t("alertSyncOff")); return; }
  const button = document.getElementById("btn-sync");
  button.disabled = true;
  setSyncStatus(t("syncBusy"), "busy");
  try {
    const now = await DataStore.touch();
    setSyncStatus(t("syncSynced", fmtSyncTime(now)), "ok");
  } catch (error) {
    setSyncStatus(t("syncFailed"), "error");
    await showAlert(t("alertSyncFailed"));
  } finally { button.disabled = false; }
}
document.getElementById("btn-sync").onclick = manualSync;

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (changes.settings) {
    await load();
    refreshSyncStatus();
    return;
  }
  if (area !== await DataStore.getArea()) return;
  if (changes.items || changes[DataStore.META_KEY] || changes.customTags) load();
  if (changes.lastSync) refreshSyncStatus();
});

const listEl = document.getElementById("item-list");
const btnTop = document.getElementById("btn-top");
function updateTopButton() {
  btnTop.classList.toggle("show", listEl.scrollTop > 300);
  btnTop.hidden = listEl.scrollTop <= 300;
}
listEl.addEventListener("scroll", updateTopButton);
btnTop.onclick = () => listEl.scrollTo({ top: 0, behavior: "smooth" });
updateTopButton();

applyStaticI18n();
refreshSyncStatus();
load();
