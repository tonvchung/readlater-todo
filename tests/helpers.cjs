const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM, VirtualConsole } = require("jsdom");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const quietConsole = { log() {}, warn() {}, error() {}, debug() {} };
const clone = value => value === undefined ? undefined : structuredClone(value);

function chromeEvent(controls) {
  const listeners = [];
  return {
    listeners,
    addListener(listener) { listeners.push(listener); },
    async emit(...args) {
      const results = [];
      for (const listener of listeners) {
        try {
          const result = listener(...args);
          results.push(result);
          if (result?.then) result.catch(error => controls.asyncErrors.push(error));
        } catch (error) { controls.asyncErrors.push(error); }
      }
      await Promise.all(results);
    }
  };
}

function createChrome(controls) {
  const data = { local: { settings: { syncEnabled: true, autoClean: false } }, sync: {} };
  const changed = chromeEvent(controls);

  function bytes(key, value) {
    return Buffer.byteLength(String(key), "utf8") + Buffer.byteLength(JSON.stringify(value), "utf8");
  }
  function total(areaData) { return Object.entries(areaData).reduce((sum, [key, value]) => sum + bytes(key, value), 0); }

  function area(name) {
    return {
      async get(keys) {
        const source = data[name];
        if (keys == null) return clone(source);
        if (typeof keys === "string") return { [keys]: clone(source[keys]) };
        if (Array.isArray(keys)) {
          const result = {};
          for (const key of keys) result[key] = clone(source[key]);
          return result;
        }
        const result = {};
        for (const [key, fallback] of Object.entries(keys)) {
          result[key] = source[key] === undefined ? clone(fallback) : clone(source[key]);
        }
        return result;
      },
      async set(values) {
        if (controls.failNextSet[name]) {
          const message = controls.failNextSet[name];
          delete controls.failNextSet[name];
          throw new Error(message);
        }
        const next = Object.assign(clone(data[name]), clone(values));
        if (controls.quota && name === "sync") {
          for (const key of Object.keys(values)) {
            if (bytes(key, next[key]) > 8192) throw new Error("QUOTA_BYTES_PER_ITEM quota exceeded");
          }
          if (total(next) > 102400) throw new Error("QUOTA_BYTES quota exceeded");
          if (Object.keys(next).length > 512) throw new Error("MAX_ITEMS quota exceeded");
        }
        const changes = {};
        for (const [key, value] of Object.entries(values)) {
          changes[key] = { oldValue: clone(data[name][key]), newValue: clone(value) };
        }
        data[name] = next;
        await changed.emit(changes, name);
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const key of list) {
          if (!(key in data[name])) continue;
          changes[key] = { oldValue: clone(data[name][key]), newValue: undefined };
          delete data[name][key];
        }
        if (Object.keys(changes).length) await changed.emit(changes, name);
      },
      async getBytesInUse(keys) {
        if (keys == null) return total(data[name]);
        const list = Array.isArray(keys) ? keys : [keys];
        return list.reduce((sum, key) => sum + (key in data[name] ? bytes(key, data[name][key]) : 0), 0);
      }
    };
  }

  const messages = JSON.parse(fs.readFileSync(path.join(root, `_locales/${controls.lang}/messages.json`), "utf8"));
  const chrome = {
    i18n: {
      getMessage(key, subs) {
        let message = messages[key]?.message || "";
        if (subs !== undefined) message = message.replace("$1", String(subs));
        return message;
      },
      getUILanguage() { return controls.lang === "en" ? "en-US" : "zh-CN"; }
    },
    storage: { local: area("local"), sync: area("sync"), onChanged: changed },
    runtime: {
      onInstalled: chromeEvent(controls), onMessage: chromeEvent(controls), onStartup: chromeEvent(controls),
      getURL: path => `chrome-extension://test/${path}`,
      openOptionsPage() { controls.optionsOpened++; },
      getManifest() {
        return Object.assign({}, manifest, {
          name: chrome.i18n.getMessage("appName"), description: chrome.i18n.getMessage("appDesc")
        });
      }
    },
    sidePanel: {
      async setPanelBehavior(value) { controls.panelBehavior = value; },
      async open(value) { controls.panelOpened.push(value); }
    },
    commands: {
      onCommand: chromeEvent(controls),
      async getAll() { return [{ name: "open-sidepanel", shortcut: controls.shortcut }]; }
    },
    contextMenus: {
      onClicked: chromeEvent(controls), created: [],
      removeAll(callback) { this.created = []; callback?.(); },
      create(value) { this.created.push(value); },
      update(id, value) { controls.menuUpdates.push({ id, value }); return Promise.resolve(); }
    },
    tabs: {
      onActivated: chromeEvent(controls), onRemoved: chromeEvent(controls),
      query(_query, callback) { callback([{ id: 1 }]); },
      async sendMessage() {
        if (controls.videoError) throw new Error("No receiver");
        return clone(controls.videoResponse);
      },
      async create(value) { controls.createdTabs.push(value); }
    },
    action: {
      async setBadgeBackgroundColor(value) { controls.badgeColor = value.color; },
      async setBadgeText(value) { controls.badgeText = value.text; }
    },
    notifications: {
      async create(value) { controls.notifications.push(value); }
    }
  };
  return { chrome, data };
}

async function settle() {
  for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));
}

function createLockManager() {
  let queue = Promise.resolve();
  return {
    request(_name, _options, task) {
      const result = queue.then(task);
      queue = result.catch(() => {});
      return result;
    }
  };
}

function createHarness(options = {}) {
  const controls = {
    lang: options.lang || "zh_CN", quota: options.quota !== false,
    asyncErrors: [], notifications: [], menuUpdates: [], panelOpened: [], createdTabs: [],
    badgeText: "", badgeColor: "", optionsOpened: 0, shortcut: "Alt+Shift+R",
    videoResponse: { hasVideo: false }, videoError: false,
    failNextSet: { local: null, sync: null }, downloads: [], alerts: []
  };
  const { chrome, data } = createChrome(controls);
  if (options.initialSync) Object.assign(data.sync, clone(options.initialSync));
  if (options.initialLocal) Object.assign(data.local, clone(options.initialLocal));
  if (options.settings) data.local.settings = Object.assign({}, data.local.settings, clone(options.settings));
  const locks = createLockManager();

  const background = vm.createContext({ chrome, console: quietConsole, navigator: { locks }, URL, TextEncoder, setTimeout, clearTimeout });
  background.importScripts = (...files) => {
    for (const file of files) vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), background, { filename: file });
  };
  if (options.background !== false) {
    vm.runInContext(fs.readFileSync(path.join(root, "background.js"), "utf8"), background, { filename: "background.js" });
  } else {
    background.importScripts("storage.js");
  }

  function makeDom(file) {
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", error => controls.asyncErrors.push(error));
    const dom = new JSDOM(fs.readFileSync(path.join(root, file), "utf8"), {
      url: `chrome-extension://test/${file}`, runScripts: "outside-only", pretendToBeVisual: true, virtualConsole
    });
    const { window } = dom;
    window.chrome = chrome;
    window.TextEncoder = TextEncoder;
    Object.defineProperty(window.navigator, "locks", { value: locks });
    window.addEventListener("unhandledrejection", event => {
      controls.asyncErrors.push(event.reason);
      event.preventDefault();
    });
    window.URL.createObjectURL = blob => { controls.exportBlob = blob; return "blob:mock"; };
    window.URL.revokeObjectURL = () => {};
    window.HTMLElement.prototype.scrollTo = function (options) { this.scrollTop = options.top || 0; };
    window.HTMLAnchorElement.prototype.click = function () {
      if (this.download) controls.downloads.push({ name: this.download, href: this.href, blob: controls.exportBlob });
    };
    window.alert = message => controls.alerts.push(message);
    return { dom, window, document: window.document };
  }

  function openPopup() {
    const page = makeDom("sidepanel.html");
    page.window.eval(fs.readFileSync(path.join(root, "storage.js"), "utf8"));
    page.window.eval(fs.readFileSync(path.join(root, "popup.js"), "utf8"));
    return page;
  }

  function openOptions() {
    const page = makeDom("options.html");
    page.window.eval(fs.readFileSync(path.join(root, "storage.js"), "utf8"));
    page.window.eval(fs.readFileSync(path.join(root, "options.js"), "utf8"));
    return page;
  }

  return { chrome, data, controls, background, openPopup, openOptions, settle, root };
}

async function keydown(window, element, key) {
  element.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  await settle();
}

function clickStorageSave(harness, menuItemId, info = {}, tab = {}) {
  return harness.chrome.contextMenus.onClicked.emit(
    Object.assign({ menuItemId }, info),
    Object.assign({ id: 1, title: "测试页面", url: "https://example.com/article?p=2" }, tab)
  );
}

module.exports = { createHarness, settle, keydown, clickStorageSave, root };
