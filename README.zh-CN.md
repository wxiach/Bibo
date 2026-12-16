<p align="center">
  <img src="docs/banner.png" alt="Bibo — Keep your bookmarks bar tidy." width="100%" />
</p>

<p align="center">
  <a href="https://github.com/wxiach/Bibo/releases"><img src="https://img.shields.io/github/package-json/v/wxiach/Bibo?style=flat&label=version&color=1d1d1f" alt="Version" /></a>
  <img src="https://img.shields.io/badge/-Edge%20%7C%20Chrome-4285F4?style=flat&logo=googlechrome&logoColor=white&labelColor=555" alt="Edge | Chrome" />
  <a href="LICENSE"><img src="https://img.shields.io/github/license/wxiach/Bibo?style=flat&color=1d1d1f" alt="License" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>

Bibo 是一个整理浏览器原生书签栏的扩展，支持 Chrome 和 Edge。收藏网页时自动查重并推荐名称与目录；批量整理时在一页里审阅所有改动再写入。不配置 API Key 也能先在本地扫描重复书签和空文件夹。

## 主要功能

- **弹窗收藏**：打开即检测当前网页是否已收藏，按需去掉多余的 `#` 锚点；结合页面内容推荐名称与目录，支持一键切回原标题。
- **两阶段批量整理**：先确认文件夹合并与改名，再审阅书签标题清理和跨目录归类。书签栏根目录的快捷书签只做去重和改名，不会自动挪进子目录；写入时自动按「文件夹置顶、稍后阅读置底」排好顺序。
- **本地网页摘要**：补齐缺失网站图标，并把公开网页内容提炼成简短摘要存在本机，供后续整理复用；可在「网页摘要」页中筛选、手动微调或删除。
- **自动备份快照**：每次批量写入或恢复前自动保存本地快照（最多保留 10 份），随时一键还原。

## 安装与使用

需要 Chrome 或 Edge 110 及以上版本。

1. 前往 [Releases](https://github.com/wxiach/Bibo/releases) 下载最新压缩包并解压，或在本地执行 `pnpm install && pnpm run build` 生成 `dist/` 目录。
2. 在浏览器扩展管理页开启「开发人员模式」，点击「加载解压缩的扩展」并选择解压后的目录（或 `dist/`）。
3. 如需启用自动命名、目录诊断与批量归类，打开 Bibo 设置页填入自备的 DeepSeek API Key 即可。

## 隐私说明

书签数据、网页摘要、快照和 API Key 均只保存在本地，不读取浏览历史。仅在你主动授权后，才会向模型接口发请求，或以无 Cookie 只读方式抓取公开网页的标题与简介。

## 许可协议

[MIT](LICENSE)
