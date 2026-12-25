# 文史划词 · WenShi Lookup

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](./LICENSE)
[![Offline First](https://img.shields.io/badge/100%25%20离线-零网络请求-brightgreen)](#核心特性)
[![Browsers](https://img.shields.io/badge/支持浏览器-Chrome%20%7C%20Edge%20%7C%20Firefox%20(MV3)-blue)](#安装与使用)
[![Architecture](https://img.shields.io/badge/核心引擎-%40wenshi--lookup%2Fcore%20(可复用至%20Obsidian)-orange)](#架构与二次开发)

**纯离线中国历代人物（CBDB）、古地名（CHGIS）、年号干支纪年与佛学专名（DILA）划词速查浏览器插件。**

阅读维基百科、中国哲学书电子化计划（ctext）、维基文库、古籍扫描文稿、豆瓣书评或文史论文时，鼠标轻轻一划，**< 10 ms 离线弹出宣纸墨韵考据卡片**——无需联网、无需注册 API Key、繁简通查，并支持卡片内点击亲属/师友与籍贯继续跳转考据。

---

## 核心特性

- **100% 纯离线、零外部请求**：内置精选编译的 **64 分片 Gzip 离线数据包（约 20 MB）** 与 128 KB 布隆过滤器，使用浏览器原生 `DecompressionStream` 按需解压单个分片（均值 ~310 KB），冷启动查询耗时 **< 10 ms**，MV3 Service Worker 内存占用极低。
- **四大权威开源数据源一次集齐**：
  | 数据域 | 数据来源 | 内置覆盖规模 | 卡片呈现内容 |
  | --- | --- | ---: | --- |
  | **历代人物** | 哈佛 / 北大 / 中研院 **CBDB** | **65,000** 核心历史人物 | 正名（繁/简）、拼音、朝代、生卒年（含干支）、籍贯、字号谥号、历任官职、主要著述、**可点击跳转的亲属与师友关系** |
  | **历史古地名** | 哈佛 & 复旦 **CHGIS v6 / TGAZ** | **40,000** 历代政区地名 | 政区级别（郡/府/州/县等）、存续起止年代、隶属上级、**今地名高亮对照**、经纬度坐标、历史沿革简注 |
  | **年号与干支纪年** | **CBDB `NIAN_HAO`** + **DILA `authority_time`** | **753** 历代年号 + 干支引擎 | 支持「`熙宁三年`」「`乾隆四十五年`」「`宋神宗熙宁三年`」「`贞观`」「`公元1082年`」「`甲午`」双向精确换算与同期政权并列对照 |
  | **佛学规范资料** | 法鼓文理学院 **DILA Authority Databases** | **20,559** 高僧·寺院·大藏经 | 高僧法号与简明传记、梵文/巴利文原名、名山古刹方位与坐标、大藏经藏别/卷数/译者 |
- **繁简通用与智能防干扰**：
  - 内置文史专用的简繁归一化映射（保护 `乾隆`/`乾兴` 等历史用字不被误转为 `干`），划选「`蘇軾`」「`苏轼`」「`苏东坡`」「`東坡居士`」「`會稽郡`」「`鳩摩羅什`」均可精准命中；
  - 划词自动弹卡模式下**仅在命中史料词条时弹出**，日常浏览现代网页划选普通文字零打扰；
  - 支持多选纠错（如划选「`北宋苏轼`」自动识别核心词条「`苏轼`」）。
- **克制、优雅的阅读交互**：
  - **Shadow DOM 完全样式隔离**：不污染网页排版，也不受网站 CSS 影响；
  - **宣纸浅色 / 墨砚深色**双主题（自动跟随系统或手动切换）；
  - 支持 **固定卡片、拖拽定位、一键复制 Markdown 笔记摘要、卡片内点击人物/籍贯递归跳转并返回**；
  - 工具栏弹窗内置**离线即时检索与自动补全**，不划词也能随手考据；同时支持右键菜单「文史划词查询」。
- **核心引擎解耦（为 Obsidian 插件预留）**：底层查询引擎 `@wenshi-lookup/core` 不依赖任何浏览器扩展 API，仅需实现一个 `DataProvider.getBinary()` 接口即可直接复用于 **Obsidian 插件、Node.js CLI、静态网页或 Electron 桌面端**。

---

## 安装与使用

### 方式一：直接下载发布包（推荐，开箱即用）

前往本仓库的 [**Releases 页面**](https://github.com/crbanana1/wenshi-lookup/releases/latest) 下载对应浏览器压缩包并解压：

- **Chrome / Edge / Brave / Arc 等 Chromium 内核浏览器**：
  1. 下载 `wenshi-lookup-chrome-v1.0.0.zip` 并解压到本地目录；
  2. 地址栏打开 `chrome://extensions/`（Edge 打开 `edge://extensions/`），开启右上角 **开发者模式**；
  3. 点击 **加载已解压的扩展程序**，选择解压后的目录即可使用。
- **Firefox（113+）**：
  1. 下载 `wenshi-lookup-firefox-v1.0.0.zip` 并解压；
  2. 地址栏打开 `about:debugging#/runtime/this-firefox` → 点击 **临时载入附加组件**，选择解压目录中的 `manifest.json`。

### 方式二：从源码本地构建

```bash
git clone https://github.com/crbanana1/wenshi-lookup.git
cd wenshi-lookup
npm install
npm test        # 运行 @wenshi-lookup/core 离线查询与历法单元测试
npm run package # 编译 Chrome/Edge 与 Firefox MV3 产物并生成发布 ZIP
```

构建产物位于：
- `packages/extension/dist/chrome/`（Chrome / Edge 直接加载目录）
- `packages/extension/dist/firefox/`（Firefox 直接加载目录）
- 插件内置离线划词体验页：点击工具栏弹窗底部的 **「打开划词体验页 ↗」** 即可体验。

---

## 架构与二次开发

```text
wenshi-lookup/
├── data-pipeline/                 # Python 离线数据包编译管线（一键复现/更新上游学术数据）
│   ├── download_sources.sh        # 自动下载 CBDB SQLite + CHGIS/TGAZ + DILA Authority
│   ├── opencc_utils.py            # 文史安全简繁归一化 + FNV-1a 32-bit 确定性分片哈希
│   └── build_pack.py              # 编译 64 分片 gzip + Bloom Filter + 年号表 + 自动补全索引
└── packages/
    ├── core/                      # @wenshi-lookup/core：零平台依赖的纯离线查询引擎
    │   ├── src/engine.ts          # WenShiEngine（主查询、干/乾容错、智能子串识别、自动补全）
    │   ├── src/era-engine.ts      # 历代年号、公元纪年、六十干支双向换算引擎
    │   ├── src/pack-loader.ts     # Web 标准 DecompressionStream + LRU 分片缓存
    │   └── test/engine.test.ts    # 真实离线数据包全链路单元测试
    └── extension/                 # Manifest V3 浏览器插件（Chrome / Edge / Firefox）
        ├── src/background.ts      # Service Worker 托管离线引擎与右键菜单
        ├── src/content.ts         # Shadow DOM 浮窗控制器（自动/图标/Alt 三模式、拖拽/固定/历史栈）
        ├── src/card-ui.ts         # 宣纸/墨砚双主题卡片渲染器与 Markdown 摘要导出
        ├── src/popup.ts           # 工具栏离线速查与设置面板
        └── public/data/           # 预编译的 64 分片离线数据包（约 20 MB）
```

### 重新编译最新上游数据（可选）

```bash
pip install -r data-pipeline/requirements.txt
./data-pipeline/download_sources.sh .raw-data
python3 data-pipeline/build_pack.py \
  --raw-dir .raw-data \
  --out-dir packages/extension/public/data
```

---

## 数据来源与许可协议

- **原创代码、分片编译管线、历法引擎与 UI 设计**：采用 **[MIT + No Capture License (MITNC-1.1)](./LICENSE)**（`SPDX-License-Identifier: LicenseRef-MITNC-1.1`），对普通用户、个人开发者与科研团队免费开放使用、修改与分发，保留文本与数据挖掘权利并排除受限 AI 实体抓取训练。
- **底层学术数据集（遵循各自上游开源许可）**：
  - **CBDB**（China Biographical Database）：哈佛大学费正清中国研究中心、中央研究院历史语言研究所、北京大学中国古代史研究中心/数字人文研究中心（[CBDB Data Licensing Terms](https://cbdb.hsites.harvard.edu/cbdb-data-licensing-terms)，CC BY-NC-SA 4.0）
  - **CHGIS v6 / TGAZ**：哈佛大学与复旦大学中国历史地理信息系统（via [kltng/tgaz-sqlite](https://github.com/kltng/tgaz-sqlite)）
  - **DILA Authority Databases**：法鼓文理学院佛学规范资料库（[DILA-edu/Authority-Databases](https://github.com/DILA-edu/Authority-Databases)，CC BY-SA 3.0）
