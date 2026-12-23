# BIN物理虚拟实验平台 · 品牌 Logo 素材（v4 BIN-LAB 立方体版）

品牌名改为 **BIN物理虚拟实验平台**，标识用字母 **BIN-LAB**，整体参考等轴测立方体几何风格（HE-LAB 式）。
图标主体为白色等轴测立方体：左面 **B**、中间棱 **I**、右面 **N**，顶面刻着原子轨道（可选四芒星），简洁硬朗；横幅字标为 `BIN-LAB` + 副标 `BIN物理虚拟实验平台`。

## 文件清单

| 文件 | 用途 |
| --- | --- |
| `logo-icon-1024.png` | 主图标 · 白色版（透明底，深色背景用） |
| `logo-icon-dark-1024.png` | 同款图标 · 深藏蓝版（浅色背景用） |
| `logo-horizontal-dark.png` | 横版组合 · 深色底用（透明底，1150×297） |
| `logo-horizontal-light.png` | 横版组合 · 浅色底用（透明底，1150×296） |
| `logo-watermark.png` | 实验画面角落署名水印 · 白色版（深色画布用，透明底，719×195） |
| `logo-watermark-dark.png` | 同款水印 · 深藏蓝版（浅色画布用） |
| `watermark.js` | 实验画布角标脚本：自动挑主画布，按画面深浅选白色/深色水印 |
| `logo-avatar-1024.png` | 自媒体头像 1:1（1024×1024） |
| `favicon-32.png` / `favicon-64.png` / `apple-touch-icon-180.png` | 站点图标 |
| `preview-logo-dark-light.png` | 深/浅底横版组合预览 |
| `mockup-experiment.png` | 融入实验画面效果图（真实页面 + 导航 Logo + 画布右下角署名水印） |
| `closeup-watermark.png` | 画布右下角水印局部图 |
| `candidates-v4/` | 本版候选：L BIN立方星 / M BIN立方原子（主推）/ N BIN立方透镜（仅本地） |
| `archive-v3-手托透镜/` | 上一版（手托透镜）全部素材 |
| `archive-v2-手托烧瓶/` | 更早一版（手托烧瓶）全部素材 |
| `archive-v1-彬字光棱/` | 第一版（彬字光棱 / 凸透镜焦点 / 实验印章）全部素材 |
| `src/` | 生成横版组合、水印、头像所用的 HTML 源文件 |

## 品牌色

- 主蓝 `#3b82f6` · 青 `#06b6d4`（字标里的连字符 `-` 用 `#38bdf8`）
- 深底 `#0f172a` / `#0b1220`，浅底文字 `#0f172a`

## 已接入站点

- 页头 `.logo` 全部换成 `logo-horizontal-dark.png`（`机械停表.html` 浅色页头用 `logo-horizontal-light.png`；`车内后视镜…` 的 34×34 方标用 `logo-icon-1024.png`），高度 `clamp(30px, 3.1vw, 44px)`。
- 站点 `favicon.svg`、`icon-192.png`、`icon-512.png`、`apple-touch-icon.png`、`manifest.webmanifest` 已换成 BIN 立方体图标；站点名改为「BIN物理虚拟实验平台」。
- 实验页 `</body>` 前引入 `<script src="brand/watermark.js" defer></script>`，自动在主实验画布右下角叠水印（深色画面白色版，浅色画面深藏蓝版）。

## 实验画面融入方式

- 实验画布右下角放 `logo-watermark.png`，不透明度约 60%，不挡实验内容（见 `mockup-experiment.png`）。
- 站点 `header` 的 `.logo` 换成 `logo-horizontal-dark.png`，高度约 44px；favicon 用 `favicon-32.png` / `favicon-64.png` / `apple-touch-icon-180.png`。
- 候选稿 / 旧版归档 / 截图 / HTML 源文件不入库（见 `.gitignore`），仅本地保留。