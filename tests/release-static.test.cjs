const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { root } = require("./helpers.cjs");

const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const zh = JSON.parse(fs.readFileSync(path.join(root, "_locales/zh_CN/messages.json"), "utf8"));
const en = JSON.parse(fs.readFileSync(path.join(root, "_locales/en/messages.json"), "utf8"));
const scripts = ["background.js", "popup.js", "options.js", "content.js"];

test("中英语言包键集合一致且所有引用均存在", () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  const used = new Set();
  for (const script of scripts) {
    const source = fs.readFileSync(path.join(root, script), "utf8");
    for (const match of source.matchAll(/\bt\("([^"]+)"/g)) used.add(match[1]);
  }
  for (const html of ["sidepanel.html", "options.html"]) {
    const source = fs.readFileSync(path.join(root, html), "utf8");
    for (const match of source.matchAll(/data-i18n(?:-ph|-title|-aria)?="([^"]+)"/g)) used.add(match[1]);
  }
  for (const key of used) {
    assert.ok(zh[key]?.message, `中文缺少 ${key}`);
    assert.ok(en[key]?.message, `英文缺少 ${key}`);
  }
  for (const placeholder of manifest.name.matchAll(/__MSG_(\w+)__/g)) assert.ok(zh[placeholder[1]]);
  assert.ok(zh[manifest.commands["open-sidepanel"].description.match(/__MSG_(\w+)__/)[1]]);
});

test("Manifest、脚本引用和图标尺寸符合发布结构", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, "1.1.0");
  assert.equal(manifest.default_locale, "zh_CN");
  assert.ok(Number(manifest.minimum_chrome_version) >= 114);
  for (const file of [
    manifest.background.service_worker, manifest.options_page, manifest.side_panel.default_path,
    "storage.js", ...manifest.content_scripts[0].js
  ]) assert.ok(fs.existsSync(path.join(root, file)), `${file} 不存在`);
  for (const [size, relative] of Object.entries(manifest.icons)) {
    const bytes = fs.readFileSync(path.join(root, relative));
    assert.equal(bytes.toString("ascii", 1, 4), "PNG");
    assert.equal(bytes.readUInt32BE(16), Number(size));
    assert.equal(bytes.readUInt32BE(20), Number(size));
  }
});

test("生产代码不包含已移除的快捷键写入接口或原生侧边栏弹窗", () => {
  const options = fs.readFileSync(path.join(root, "options.js"), "utf8");
  assert.doesNotMatch(options, /chrome\.commands\.(update|reset)/);
  const popup = fs.readFileSync(path.join(root, "popup.js"), "utf8");
  assert.doesNotMatch(popup, /(^|\W)(alert|confirm|prompt)\s*\(/);
  assert.match(popup, /DataStore\.update/);
  assert.match(fs.readFileSync(path.join(root, "sidepanel.html"), "utf8"), /storage\.js/);
});

test("版本号与测试工程一致，依赖仅用于开发", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.version, manifest.version);
  assert.ok(pkg.devDependencies["playwright-core"]);
  assert.equal(pkg.dependencies, undefined);
});
