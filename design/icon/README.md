# DSH 随行图标

一只原创的圆胖鲸鱼，喷出的水柱是安菲翁标志里的「A」和声音条，青色圆点是安菲翁的点，底色是安菲翁深青 `#102D35`（256 网格，圆角 60）。不是 DeepSeek 的商标图形。

| 文件 | 用途 |
| --- | --- |
| `dsh-mobile-icon.svg` | 主图标（圆角方块）：网站图标、页面 logo，复制到 `packages/app/public/icon.svg` |
| `dsh-mobile-icon-square.svg` | 满底方块，iOS 主屏幕图标（系统自己切圆角）→ `icon-180.png` |
| `dsh-mobile-icon-maskable.svg` | 图案缩到 80% 安全区，PWA maskable 图标 → `icon-maskable-512.png` |
| `android/res/drawable/ic_launcher_fg.xml` / `ic_launcher_bg.xml` | Android 自适应图标前景（图案缩到 66dp 安全区）与背景 |

颜色：鲸鱼 `#5B8CFF`，肚子 `#DCE8FF`，腮红 `#FF9EB5`，「A」`#F4F4E9`，声音条和圆点 `#4DD8BD`。
重新生成位图：`node scripts/icons.mjs`（用本机 Chrome 渲染 SVG）。
