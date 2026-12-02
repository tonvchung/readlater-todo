<div align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="稍后看-待办图标">

  # 稍后看-待办 · ReadLater-Todo

  **把网页、摘录、视频时间点和待办，统一收进浏览器侧边栏**

  一款基于 Manifest V3 的中英双语浏览器扩展，支持右键收藏、待办管理、自定义标签、浏览器同步和 JSON 备份。

  <p>
    <a href="https://microsoftedge.microsoft.com/addons/detail/admenphfgjkbnlffpndblmfiihnjfgdm">
      <img src="https://img.shields.io/badge/Microsoft_Edge-扩展商店-0078D7?logo=microsoftedge&logoColor=white" alt="Microsoft Edge 扩展商店">
    </a>
    <a href="https://chromewebstore.google.com/detail/%E7%A8%8D%E5%90%8E%E7%9C%8B-%E5%BE%85%E5%8A%9E/iidcponojnialninegbjioafhhilgkka">
      <img src="https://img.shields.io/badge/Chrome_Web_Store-扩展商店-4285F4?logo=googlechrome&logoColor=white" alt="Chrome Web Store">
    </a>
    <a href="https://github.com/tonvchung/readlater-todo/blob/main/LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License">
    </a>
    <img src="https://img.shields.io/badge/Manifest-V3-blueviolet" alt="Manifest V3">
    <img src="https://img.shields.io/badge/Runtime_Dependencies-0-success" alt="Zero Runtime Dependencies">
  </p>
</div>

## 功能特性

| 模块 | 功能 |
| --- | --- |
| 网页收藏 | 右键保存当前页面，保留标题、链接和收藏时间 |
| 文字摘录 | 选中网页文字后右键保存，记录摘录及其来源页面 |
| 视频时间点 | 保存 HTML5 视频当前播放位置，再次打开时恢复播放 |
| 待办管理 | 添加、完成、删除和搜索待办，按完成状态筛选 |
| 内容组织 | 按网页、摘录、视频和待办筛选，支持自定义标签 |
| 数据存储 | 使用浏览器本地存储，或切换为浏览器账号同步存储 |
| 导入导出 | 导出完整 JSON 备份，导入时去重并校验异常内容 |
| 使用体验 | 中英双语、窄侧边栏适配、操作通知和默认快捷键 |

## 安装

### 方式一：从扩展商店安装（推荐）

- **Microsoft Edge**：打开 [稍后看-待办 - Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/admenphfgjkbnlffpndblmfiihnjfgdm)，点击 **获取**。
- **Google Chrome**：打开 [稍后看-待办 - Chrome Web Store](https://chromewebstore.google.com/detail/%E7%A8%8D%E5%90%8E%E7%9C%8B-%E5%BE%85%E5%8A%9E/iidcponojnialninegbjioafhhilgkka)，点击 **添加至 Chrome**。

安装完成后，点击浏览器工具栏中的扩展图标即可打开侧边栏。

### 方式二：从源代码安装

```bash
git clone https://github.com/tonvchung/readlater-todo.git
```

1. 在 Edge 或 Chrome 中打开扩展管理页（`edge://extensions/` 或 `chrome://extensions/`）。
2. 开启 **开发人员模式**。
3. 点击 **加载解压缩的扩展**。
4. 选择克隆下来的 `readlater-todo` 目录，即包含 `manifest.json` 的这一层。
5. 点击浏览器工具栏中的 **稍后看-待办** 图标。

扩展本身无需安装依赖或执行构建命令，修改后可在扩展管理页点击“重新加载”。

## 快速开始

1. 在任意网页上右键，选择收藏当前页面；选中文字后可收藏摘录。
2. 在包含 HTML5 视频的页面中，将视频播放到目标位置，再通过右键菜单收藏时间点。
3. 点击工具栏中的扩展图标，在侧边栏添加待办、搜索或筛选内容。
4. 点击视频记录可跳回原页面，并恢复保存的播放位置。
5. 在侧边栏或设置页导出 JSON 备份，也可按需开启浏览器同步。

默认快捷键为 `Alt + Shift + R`，可在浏览器的扩展快捷键设置中修改。

## 权限与隐私

| 权限 | 用途 |
| --- | --- |
| `storage` | 保存收藏、待办、标签和设置 |
| `contextMenus` | 提供由用户主动触发的网页、摘录、视频收藏和设置入口 |
| `activeTab` | 在用户执行扩展操作后读取当前标签页标题、地址及视频状态 |
| `sidePanel` | 在浏览器侧边栏展示和管理内容 |
| `notifications` | 显示收藏成功或失败的操作反馈 |
| `<all_urls>` | 内容脚本检测可播放的 HTML5 视频，并仅在用户请求时返回当前播放位置 |

扩展没有第三方账号体系、广告或跟踪代码，不加载或执行远程代码，也不会把用户内容传输给开发者。数据仅保存在 `chrome.storage.local` 或 `chrome.storage.sync` 中，具体取决于用户的存储设置。

隐私政策：[https://www.tonv.cc/privacy/readlater-todo.html](https://www.tonv.cc/privacy/readlater-todo.html)

## 开发与测试

项目使用 HTML、CSS 和原生 JavaScript，无第三方运行时依赖。自动化测试仅用于开发验证，需要 Node.js 18 或更高版本。

```bash
npm ci
npm test
```

浏览器端验证需要本机已安装 Chrome 或 Edge：

```bash
npm run test:browser
```

测试覆盖网页与视频收藏、并发写入、UTF-8 分块存储、同步迁移、失败恢复、自定义标签、导入导出、待办流程、本地化及发布结构。

## 项目结构

```text
readlater-todo/
├── _locales/                 # 中英文扩展信息
├── icons/                    # 扩展图标
├── tests/                    # 单元、界面和浏览器验证
├── background.js             # 右键菜单、收藏命令和通知
├── content.js                # HTML5 视频检测与播放位置读取
├── storage.js                # 数据模型、分块存储、同步和备份
├── popup.js                  # 侧边栏状态与交互
├── popup.css                 # 侧边栏和设置页样式
├── sidepanel.html            # 侧边栏页面
├── options.html              # 设置页面
├── options.js                # 设置交互
└── manifest.json             # Manifest V3 配置
```

## 参与贡献

欢迎通过 [Issues](https://github.com/tonvchung/readlater-todo/issues) 反馈问题，或提交 Pull Request。

1. Fork 本仓库并创建功能分支。
2. 保持零第三方运行时依赖和无需构建的使用方式。
3. 修改存储、收藏或导入逻辑时补充对应测试，并运行 `npm test`。
4. 在 Chrome 或 Edge 开发者模式中实际验证界面和浏览器交互。
5. 不要提交真实账号、个人收藏、浏览记录或其他隐私数据。

## 开源协议

本项目采用 [MIT License](LICENSE)。你可以自由使用、复制、修改和分发，但需保留原作者的版权与许可证声明；软件按“原样”提供，不附带担保。

---

<div align="center">
  由 <a href="https://github.com/tonvchung">tonvchung</a> 维护 · 如果这个项目对你有帮助，欢迎点亮 Star ⭐
</div>
