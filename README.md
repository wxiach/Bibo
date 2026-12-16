<p align="center">
  <img src="docs/banner.png" alt="Bibo — Keep your bookmarks bar tidy." width="100%" />
</p>

<p align="center">
  <a href="https://github.com/wxiach/Bibo/releases"><img src="https://img.shields.io/github/package-json/v/wxiach/Bibo?style=flat&label=version&color=1d1d1f" alt="Version" /></a>
  <img src="https://img.shields.io/badge/-Edge%20%7C%20Chrome-4285F4?style=flat&logo=googlechrome&logoColor=white&labelColor=555" alt="Edge | Chrome" />
  <a href="LICENSE"><img src="https://img.shields.io/github/license/wxiach/Bibo?style=flat&color=1d1d1f" alt="License" /></a>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

Bibo is a Chrome and Edge extension for saving and organizing your native bookmarks bar. It checks for duplicates and suggests a title and folder when you save a page, and lets you review batch cleanups on one page before anything is changed. Local duplicate and empty-folder scans work without an API key.

## Features

- **Quick save popup**: Detects whether the active tab is already saved, strips trailing `#` anchors when needed, and suggests a clean title and target folder with one-click toggle back to the original title.
- **Two-stage batch organize**: Confirms folder renames and merges first, then reviews title cleanups and moves. Root bookmarks bar shortcuts stay in place and are never auto-moved into folders. Applying changes automatically sorts folders first and pins Read Later last.
- **Local page summaries**: Fetches missing site icons and distills public pages into short local summaries for faster follow-up runs. Browse, filter, edit, or delete cached summaries anytime in the Page cache tab.
- **Automatic snapshots**: Saves a local snapshot before every batch apply or restore (up to 10 snapshots) so you can roll back in one click.

## Installation

Requires Chrome or Edge 110+.

1. Download and extract the latest zip from [Releases](https://github.com/wxiach/Bibo/releases), or build locally with `pnpm install && pnpm run build` to generate `dist/`.
2. Open your browser's extensions page, turn on **Developer mode**, and click **Load unpacked** to select the extracted folder (or `dist/`).
3. To enable AI title suggestions, folder diagnosis, and batch recategorization, open Bibo's settings and enter your own DeepSeek API key.

## Privacy

Bookmarks, cached summaries, snapshots, and your API key stay on your device, and browsing history is never read. External requests only happen after you grant permission, either to the configured model API or as cookie-free read-only fetches for public pages.

## License

[MIT](LICENSE)
