// 稍后看-待办：设置、数据迁移与关于信息
const t = (key, subs) => chrome.i18n.getMessage(key, subs);
const AUTHOR_URL = "https://tonv.cc";
const COMMAND_NAME = "open-sidepanel";
let settings = { syncEnabled: true, autoClean: false };

function applyStaticI18n() {
  document.documentElement.lang = chrome.i18n.getUILanguage().startsWith("zh") ? "zh-CN" : "en";
  document.title = t("optTitle");
  document.querySelectorAll("[data-i18n]").forEach(el => {
    const message = t(el.dataset.i18n); if (message) el.textContent = message;
  });
  document.querySelectorAll("[data-i18n-ph]").forEach(el => {
    const message = t(el.dataset.i18nPh); if (message) el.placeholder = message;
  });
}

function fillAbout() {
  const manifest = chrome.runtime.getManifest();
  document.getElementById("about-name").textContent = manifest.name;
  document.getElementById("about-version").textContent = "v" + manifest.version;
  document.getElementById("about-desc").textContent = manifest.description;
  const author = document.getElementById("about-author");
  author.href = AUTHOR_URL;
  author.textContent = "tonv.cc";
  author.rel = "noopener noreferrer";
}

function shortcutsUrl() {
  return navigator.userAgent.includes("Edg") ? "edge://extensions/shortcuts" : "chrome://extensions/shortcuts";
}
function openShortcutsPage() {
  chrome.tabs.create({ url: shortcutsUrl() });
}

async function loadSettings() {
  settings = await DataStore.getSettings();
  document.getElementById("opt-sync").checked = settings.syncEnabled;
  document.getElementById("opt-autoclean").checked = settings.autoClean;
}

async function refreshHotkey() {
  const commands = await chrome.commands.getAll();
  const command = commands.find(item => item.name === COMMAND_NAME);
  document.getElementById("hotkey-input").value = command?.shortcut || t("hotkeyNotSet");
  const link = document.getElementById("link-shortcuts");
  link.textContent = shortcutsUrl();
}

document.getElementById("opt-sync").onchange = async event => {
  const checkbox = event.target;
  const requested = checkbox.checked;
  checkbox.disabled = true;
  try {
    settings = await DataStore.setSyncEnabled(requested);
    checkbox.checked = settings.syncEnabled;
  } catch (error) {
    checkbox.checked = settings.syncEnabled;
    alert(DataStore.isQuotaError(error) ? t("alertQuota") : t("alertMigrationFail"));
  } finally { checkbox.disabled = false; }
};

document.getElementById("opt-autoclean").onchange = async event => {
  const checkbox = event.target;
  const previous = settings.autoClean;
  checkbox.disabled = true;
  try { settings = await DataStore.setSettings({ autoClean: checkbox.checked }); }
  catch (_) { checkbox.checked = previous; alert(t("alertSaveFailed")); }
  finally { checkbox.disabled = false; }
};

document.getElementById("btn-open-shortcuts").onclick = openShortcutsPage;
document.getElementById("hotkey-input").onclick = openShortcutsPage;
document.getElementById("link-shortcuts").onclick = event => {
  event.preventDefault();
  openShortcutsPage();
};

fillAbout();
applyStaticI18n();
loadSettings().catch(() => alert(t("alertSaveFailed")));
refreshHotkey().catch(() => {});
