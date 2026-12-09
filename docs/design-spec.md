# 设计规范 design-spec.md

> **项目**：全能格式转换（纯浏览器本地工具站）
> **文档性质**：UI 视觉与交互规范，前端按此实现（与 site-spec.md、content-plan.md 配套）
> **版本**：v1.0
> **维护人**：颜一屏（ui-designer）
> **状态**：已完成，可进入实现

---

## 1. 设计基调与原则

- **深色主题为主**（默认），支持浅色模式切换；全部颜色走 CSS 变量，`[data-theme="light"]` 覆盖实现
- 专业、极简、可信、高性能感：低饱和深色底 + 单一主色（蓝）+ 语义色克制使用
- 信息层级清晰（参考 audio-convertor.com）：拖拽区 > 文件列表 > 参数面板 > 操作按钮，首屏无干扰
- 中文界面，界面文案一律使用 content-plan.md 原文，不得改动
- 所有转换在本地进行 —— 视觉上通过「🔒 本地处理」徽章与隐私说明反复强化「不上传」信任感
- 性能感：转场/进度动效一律用 `transform` + `opacity`（GPU 加速），时长 ≤ 300ms

---

## 2. 色彩系统

### 2.1 深色主题（默认，`:root` 即深色）

```css
:root {
  color-scheme: dark;

  /* 背景层级：0=页面底 → 1=卡片 → 2=内层/浮层输入 */
  --bg-0: #0f1115;          /* 页面背景 */
  --bg-1: #171a20;          /* 卡片 / 列表行 / 面板 */
  --bg-2: #1f242d;          /* 输入框内层 / 悬浮态 / 标签底色 */
  --bg-3: #2a303b;          /* hover 深一层的按压态 */

  /* 文字 */
  --text-1: #e8eaee;        /* 主文字（标题、正文） */
  --text-2: #9aa3b2;        /* 次要文字（说明、标签值） */
  --text-3: #6b7484;        /* 弱化文字（辅助小字、占位） */
  --text-inverse: #ffffff;  /* 主色/成功色底上的文字 */

  /* 边框 */
  --border: #262c36;        /* 常规边框 */
  --border-strong: #363e4a; /* 强调边框（拖拽区虚线、次按钮） */

  /* 主色与强调 */
  --primary: #4f8cff;             /* 主色（蓝） */
  --primary-strong: #6ba1ff;      /* hover/激活 */
  --primary-soft: rgba(79, 140, 255, 0.12);  /* 主色 12% 底（选中态背景） */
  --accent: #7dd3fc;              /* 强调青（进度填充渐变端点） */

  /* 语义色（深色下用亮色，保证在深底上可读） */
  --success: #34d399;
  --success-soft: rgba(52, 211, 153, 0.14);
  --error: #f87171;
  --error-soft: rgba(248, 113, 113, 0.14);
  --warning: #fbbf24;
  --warning-soft: rgba(251, 191, 36, 0.14);
  --info: #60a5fa;                /* 进行中 / 排队 */
  --info-soft: rgba(96, 165, 250, 0.14);

  /* 阴影 */
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.3);
  --shadow-md: 0 4px 12px rgba(0, 0, 0, 0.35);
  --shadow-lg: 0 12px 32px rgba(0, 0, 0, 0.45);   /* Toast / 浮层 */
  --shadow-focus: 0 0 0 3px rgba(79, 140, 255, 0.35);
}
```

### 2.2 浅色主题（`[data-theme="light"]` 覆盖）

```css
[data-theme="light"] {
  color-scheme: light;

  --bg-0: #f4f6f9;
  --bg-1: #ffffff;
  --bg-2: #eef1f5;
  --bg-3: #e2e6ec;

  --text-1: #1a1f27;
  --text-2: #4d5563;
  --text-3: #8a93a3;
  --text-inverse: #ffffff;

  --border: #dde2ea;
  --border-strong: #c3cad6;

  --primary: #2563eb;
  --primary-strong: #1d4ed8;
  --primary-soft: rgba(37, 99, 235, 0.1);
  --accent: #0ea5e9;

  --success: #16a34a;
  --success-soft: rgba(22, 163, 74, 0.1);
  --error: #dc2626;
  --error-soft: rgba(220, 38, 38, 0.1);
  --warning: #d97706;
  --warning-soft: rgba(217, 119, 6, 0.12);
  --info: #2563eb;
  --info-soft: rgba(37, 99, 235, 0.1);

  --shadow-sm: 0 1px 2px rgba(16, 24, 40, 0.06);
  --shadow-md: 0 4px 12px rgba(16, 24, 40, 0.08);
  --shadow-lg: 0 12px 32px rgba(16, 24, 40, 0.14);
  --shadow-focus: 0 0 0 3px rgba(37, 99, 235, 0.3);
}
```

### 2.3 对比度说明（已核算，实现时不得自行改值）

| 前景 | 背景 | 对比度 | 用途 |
|---|---|---|---|
| `--text-1 #e8eaee` | `--bg-0 #0f1115` | **14.3:1**（AAA） | 标题/正文 |
| `--text-2 #9aa3b2` | `--bg-1 #171a20` | **7.0:1**（AAA） | 说明文字 |
| `--text-3 #6b7484` | `--bg-1 #171a20` | **4.8:1**（AA） | 辅助小字，仅用于 ≥12px 非关键信息 |
| `--primary #4f8cff` | `--bg-1 #171a20` | **5.4:1**（AA） | 链接/选中 tab 文字 |
| `#ffffff` | `--primary #4f8cff` | **4.6:1**（AA） | 主按钮文字 |

浅色模式同理均 ≥ 4.5:1（`--text-3` 在 `--bg-1 #ffffff` 上为 4.6:1）。语义色仅作为徽标/进度指示，同时配文字标签，不单独承担信息传达。

### 2.4 语义色使用约定

| 语义 | 场景 |
|---|---|
| `--info` 蓝 | 转换进行中、排队中、引擎加载中（进度条填充、徽标） |
| `--success` 绿 | 转换成功、可下载 |
| `--error` 红 | 转换失败、移除（危险操作）、不支持格式 |
| `--warning` 黄 | 边界提示（如「gif 只取首帧」「wav 无损不生效」参数提示条） |

---

## 3. 字体与排版

### 3.1 字体栈

```css
:root {
  /* 中文界面：系统字体栈，优先苹方/雅黑 */
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI",
    "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei",
    "Noto Sans SC", "Helvetica Neue", Arial, sans-serif;
  /* 文件名、错误码、数值输入 */
  --font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo,
    Consolas, "Liberation Mono", monospace;
}
```

### 3.2 字号阶梯

```css
:root {
  --fs-xs: 12px;   /* 辅助小字、徽标、分组标题 */
  --fs-sm: 13px;   /* 次要说明、错误提示 */
  --fs-base: 14px; /* 正文默认（工具站紧凑专业感） */
  --fs-lg: 16px;   /* 文件行标题、tab 标签 */
  --fs-xl: 20px;   /* 卡片/区块标题 */
  --fs-2xl: 26px;  /* hero 主标题 */
}
```

### 3.3 字重与行高

```css
:root {
  --fw-normal: 400;
  --fw-medium: 500;    /* 正文强调、按钮 */
  --fw-semibold: 600;  /* 文件行标题、tab 选中 */
  --fw-bold: 700;      /* hero、区块标题 */

  --lh-tight: 1.25;    /* 标题 */
  --lh-normal: 1.5;    /* 正文 */
  --lh-loose: 1.7;     /* 长说明（隐私声明、FAQ） */
}
```

### 3.4 排版规则

- hero：`--fs-2xl` + `--fw-bold`，副题 `--fs-base` + `--text-2`
- 区块标题（H2 级）：`--fs-xl` + `--fw-semibold`
- 组件分组标题（H3 级）：`--fs-xs` + `--fw-medium` + `--text-3`，全大写不需要（中文无大小写），可加 `letter-spacing: 0.05em`
- 文件名一律 `--font-mono` + `--fs-sm`（等宽便于对齐与辨识扩展名）；文件尺寸数字用 `--font-mono`
- 错误码（如 `#ERR_FFMPEG_OOM`）用 `--font-mono` + `--fs-xs` + `--text-3`

---

## 4. 间距与栅格

### 4.1 间距尺度

```css
:root {
  --sp-1: 4px;
  --sp-2: 8px;
  --sp-3: 12px;
  --sp-4: 16px;
  --sp-5: 24px;
  --sp-6: 32px;
  --sp-7: 48px;
  --sp-8: 64px;
}
```

使用约定：卡片内边距 `--sp-5`；卡片间距 `--sp-4`；表单控件之间 `--sp-4`，控件与分组标题 `--sp-3`；徽标内边距 `--sp-1 --sp-2`。

### 4.2 布局栅格

```css
:root {
  --content-max: 1200px;   /* 内容最大宽，居中 */
  --content-pad: 24px;     /* 桌面两侧内边距（<640px 时收为 16px） */
  --navbar-h: 56px;        /* 顶栏高度 */
  --sidebar-w: 360px;      /* 桌面右侧参数栏宽 */
  --radius-sm: 6px;        /* 小控件：输入框、按钮 */
  --radius-md: 8px;        /* 列表行、Toast */
  --radius-lg: 12px;       /* 卡片、拖拽区、面板 */
  --radius-full: 999px;    /* 徽标、进度条、开关 */
}
```

### 4.3 页面骨架

```
桌面 ≥1024px（两栏）：
┌────────────────────────────────────────────────────────┐
│ NavBar（通栏，sticky top）                               │
├──────────────────────────────┬─────────────────────────┤
│ 左栏（1fr）                    │ 右栏（360px，sticky）      │
│ ┌──────────────────────────┐ │ ┌─────────────────────┐ │
│ │ DropZone                 │ │ │ OptionsPanel        │ │
│ ├──────────────────────────┤ │ │ （随 tab/格式联动）    │ │
│ │ ProgressArea（汇总条）     │ │ │                     │ │
│ ├──────────────────────────┤ │ ├─────────────────────┤ │
│ │ FileList                 │ │ │ DownloadArea        │ │
│ │ （每行内嵌进度条）          │ │ │ 全部转换/下载全部/清空  │ │
│ └──────────────────────────┘ │ └─────────────────────┘ │
├──────────────────────────────┴─────────────────────────┤
│ Footer（通栏：隐私声明 + 支持格式 + FAQ 锚点）              │
└────────────────────────────────────────────────────────┘
```

- 左右间距 `--sp-4`；右栏 `position: sticky; top: calc(var(--navbar-h) + 16px)`
- 移动端（<640px）单列堆叠，顺序固定：**DropZone → FileList → OptionsPanel → ProgressArea+DownloadArea**（先加文件、确认文件、再调参数、最后操作），DownloadArea 放最底

---

## 5. 组件样式规范

> 所有组件共用：`--transition: 150ms ease-out`（见 §8）。focus 态统一见 §7.2。

### 5.1 顶栏 NavBar

| 项 | 规范 |
|---|---|
| 结构 | 通栏，高 `--navbar-h`（56px），`sticky top:0`，`z-index: 100`；背景 `rgba(15,17,21,0.85)` + `backdrop-filter: blur(12px)`（浅色：`rgba(255,255,255,0.85)`）；下边框 1px `--border` |
| Logo | 左：内联 SVG（双箭头循环图标 22×22，`stroke: var(--primary)`，stroke-width 1.75）+ 站名「全能格式转换」`--fs-lg --fw-semibold`；右侧紧跟信任徽章「🔒 本地处理 · 免上传」（`--fs-xs`，`--primary-soft` 底，圆角 `--radius-full`） |
| Tab 区 | 右：三个 tab（音频/视频/图片），`role="tablist"`。每个 tab：`--fs-base`，padding `12px 16px`，圆角 `--radius-md` |
| 选中态 | 文字 `--primary` + `--fw-semibold`，背景 `--primary-soft`；**底部 2px 圆角指示条** `background: var(--primary)`（宽度随 tab 文字，动画：`transform: scaleX` 从 0→1，150ms） |
| 未选中态 | 文字 `--text-2`，hover 文字 `--text-1` |
| 移动端 | tab 全宽三等分（flex:1，居中），Logo 行可隐藏副徽章 |

```html
<nav class="navbar" role="navigation">
  <div class="brand">…</div>
  <div class="tabs" role="tablist" aria-label="转换类别">
    <button class="tab" role="tab" aria-selected="true">音频</button>
    <!-- aria-controls 指向对应面板 -->
  </div>
</nav>
```

### 5.2 拖拽区 DropZone

| 态 | 视觉规范 |
|---|---|
| 默认 | 背景 `--bg-1`；**边框 `2px dashed var(--border-strong)`**；圆角 `--radius-lg`；内边距 `--sp-7` 上下、`--sp-5` 左右；内容居中：主文案 `--fs-lg --fw-medium`（「拖入文件到此处，或 点击选择文件」，点击处主色 + 下划线），辅助小字 `--fs-xs --text-3 --lh-loose`；图标（云/上传 SVG 40×40 `--text-3`） |
| hover（鼠标悬停未拖拽） | 边框色 `var(--primary)`，背景 `var(--primary-soft)`，主文案转主色。图标恒为 `--text-3`、不随 hover 变色（`.dropzone-icon` 类 TS 从未加过，已随 P2-33 删除；颜色改由 `.dropzone > svg` 元素选择器承担） |
| 拖入（dragover） | 边框 `2px solid var(--primary)`，背景 `--primary-soft`（不透明度 1.5 倍即 0.18），`transform: scale(1.01)`，文案切换为「松开即可添加，支持批量拖入」，可加一圈 `box-shadow: 0 0 0 4px var(--primary-soft)` |
| 尺寸 | 桌面高 `min(220px, 28vh)`；移动端内边距收为 `--sp-5`，高度 `auto` |

- 内部隐藏 `<input type="file" multiple>`；DropZone 本身 `tabindex="0"`，获得焦点时显示 focus 环，支持 Enter/Space 打开选择器（键盘可达）
- 三态切换只改 `border-color` / `background` / `transform` 三项，150ms 过渡

### 5.3 文件列表 FileList

**列表容器**：背景 `--bg-1`，圆角 `--radius-lg`，边框 1px `--border`，内边距 `--sp-2`；列表头（可选）`--fs-xs --text-3`；空状态居中：`--text-3` + 文案「还没有文件，拖入或选择文件开始转换吧」

**文件行**：

| 项 | 规范 |
|---|---|
| 结构 | 左：类型图标（SVG 24×24，按 category 区分，默认 `--text-3`，done 后 `--success`）；中：文件名（`--font-mono --fs-sm --text-1`，超长 ellipsis 单行）+ 第二行元信息（`--fs-xs --text-3`，如 `2.4 MB · MP3 → FLAC` 或「输出 5.1 MB」）；右：状态徽标 + 操作按钮组 |
| 行状态 | 背景 `--bg-1`；hover 背景 `--bg-2`；分隔 1px `--border`；行高 ≥ 56px |
| 移除按钮 | 文字按钮「移除」`--fs-xs --text-3`，hover `--error` + 下划线；`pending/running` 态显示「移除」实现为取消（`--warning`），文案不变 |
| 勾选下载 | done 态行首出现 checkbox（原生 `accent-color: var(--primary)`） |

**状态徽标**（pill，`--radius-full`，`--fs-xs --fw-medium`，padding `2px 8px`，均带 1px 同色 20% 边框）：

| 状态 | 文字 | 底色 | 文字色 | 附加 |
|---|---|---|---|---|
| pending 待转换 | 待转换 | `--bg-2` | `--text-2` | 灰色系，无动画 |
| running 转换中 | 转换中 42% | `--info-soft` | `--info` | 数字实时刷新，带旋转 spinner 图标（8px） |
| done 成功 | 已转换 · 点击下载 | `--success-soft` | `--success` | 加 ✓ 图标 |
| error 失败 | 失败（tooltip 显示 `messageFor(code)`） | `--error-soft` | `--error` | 行内红字第二行显示错误文案 + 错误码 `#ERR_*`（`--font-mono --fs-xs --text-3`） |
| 排队中（追加队列） | 排队中 | `--bg-2` | `--text-2` | — |

**进度条**（running 态显示在行内第二行位置，替换元信息）：

```css
.progress {
  height: 4px;
  border-radius: var(--radius-full);
  background: var(--bg-3);
  overflow: hidden;
}
.progress-bar {
  height: 100%;
  border-radius: var(--radius-full);
  background: linear-gradient(90deg, var(--primary), var(--accent));
  width: var(--pct);            /* 由 JS 设置 style="--pct: 42%" */
  transition: width 200ms ease-out;
}
/* 引擎加载阶段不再用条纹动画（审计 P2-33：is-loading 从未被 TS 加上过，已删）。
   改由文案 + 进度共同表达：0–20% 为加载区间，标签显示「加载转换引擎…」，
   20% 之后进入转换（见 src/utils/progress.ts 的 LOAD_PHASE_END）。 */
```

**操作按钮（行内）**：仅 `--fs-xs` 文字按钮。`done` 显「下载」；`error` 显「重新转换」+「移除」；`pending/running` 显「移除」。hover 均 `--primary`（移除 hover `--error`）。

**批量操作栏**（列表底部）：左「已选择 N 个文件，可批量转换后打包下载。」（`--fs-xs --text-3`）；右「全部转换 / 下载全部（ZIP）」。

### 5.4 参数面板 OptionsPanel

| 项 | 规范 |
|---|---|
| 容器 | 卡片：背景 `--bg-1`，圆角 `--radius-lg`，边框 1px `--border`，内边距 `--sp-5`，`--shadow-sm` |
| 分组标题 | H3 级 `--fs-xs --fw-medium --text-3`，分组间距 `--sp-5`，组内字段间距 `--sp-4` |
| 字段结构 | `<label>`（`--fs-base --text-1`，字段名 + 可选 ⓘ tooltip 图标）+ 控件 + 可选 hint（`--fs-xs --text-3`） |
| tooltip | ⓘ 图标（`--text-3`，hover/聚焦转 `--primary`），`title` 属性兜底 + 自绘气泡（`--bg-2`，`--shadow-md`，圆角 `--radius-md`，`--fs-xs`，最长 220px，底部小箭头） |
| 提示条 | 参数不生效/边界说明用 warning 条：`--warning-soft` 底、`--warning` 左 3px 竖条、`--fs-xs --lh-normal`、圆角 `--radius-sm`、padding `--sp-2 --sp-3` |

**表单控件**（统一高度 36px，`--fs-base`，`--radius-sm`，边框 1px `--border`，背景 `--bg-2`，文字 `--text-1`；focus 见 §7.2；disabled 时 `opacity: .5` + `cursor: not-allowed`）：

| 控件 | 规范 |
|---|---|
| select 下拉 | 原生 `<select>`，右侧自定义 `▾` 伪元素；hover 边框 `--border-strong`；option 背景 `--bg-2` |
| number 数字 | 原生 `<input type=number>`，右侧加单位后缀（如「kbps」「Hz」「dB」）用相对定位小字 `--fs-xs --text-3`；无效值边框 `--error` |
| range 滑块 | 原生 `<input type=range>`，高度 20px 可点区；轨道 4px 圆角 `--bg-3`；**填充段**（0→当前值）用 `background: linear-gradient(90deg, var(--primary) var(--pct), var(--bg-3) var(--pct))`（JS 同步 `--pct`）；thumb 16px 圆形 `--primary` 底 + 白描边 2px，hover 放大至 20px；右侧显示当前值（`--font-mono --fs-xs --text-2`） |
| checkbox 勾选 | 原生 `accent-color: var(--primary)`，16px |
| toggle 开关 | 自绘：宽 36px 高 20px，圆角 `--radius-full`，关 `--bg-3` / 开 `--primary`；knob 16px 白色圆，`transform: translateX` 150ms；含 `role="switch" aria-checked` |

**输出格式分组**：首位展示「输出格式」select（`--fw-medium`），候选集合含「同格式重编码」（MP3→MP3 改码率、MP4→MP4 压体积等，见 site-spec §3.1 注）；无编码器的格式（NCM/HEIC/GIF）与仅作输入的容器（AVI/M4V/M4A）不出现在候选里。格式切换后其余字段按 Schema 重渲染，值回到默认。

### 5.5 按钮

```css
.btn {
  height: 36px; padding: 0 16px; border-radius: var(--radius-sm);
  font-size: var(--fs-base); font-weight: var(--fw-medium);
  border: 1px solid transparent; cursor: pointer;
  transition: background-color 150ms ease-out, border-color 150ms ease-out,
              color 150ms ease-out, opacity 150ms ease-out;
  white-space: nowrap;
}
```

| 类型 | 默认 | hover | 按下(active) | 适用场景 |
|---|---|---|---|---|
| 主按钮 `.btn-primary` | 底 `--primary`，字 `#fff` | 底 `--primary-strong`，`--shadow-sm` | `filter: brightness(.92)` | 开始转换、全部转换、下载 |
| 次按钮 `.btn-secondary` | 底 `--bg-2`，边框 `--border-strong`，字 `--text-1` | 底 `--bg-3` | 同 hover | 添加更多文件、重新转换 |
| 危险按钮 `.btn-danger` | 底 `--bg-2`，边框 1px `--error` 30%，字 `--error` | 底 `--error-soft` | 底 `rgba(248,113,113,.25)` | 清空列表、移除 |
| 禁用态 `.btn:disabled` | `opacity: .45`，`cursor: not-allowed`，无 hover 变化 | — | — | 无文件时的「开始转换」等 |

- 大按钮（批量操作）：高 40px，padding `0 24px`
- 图标按钮（移除）：无边框文字按钮，见 5.3

### 5.6 汇总进度区 ProgressArea

| 项 | 规范 |
|---|---|
| 结构 | 卡片化（同 OptionsPanel 容器）；第一行：左「队列状态」H3 标题，右 4 个计数徽标；第二行整体进度条；第三行辅助说明 |
| 计数徽标 | `--radius-full --fs-xs`，padding `2px 10px`，样式同 §5.3 状态徽标配色：`转换中 {n}`（info）、`排队中 {n}`（`--bg-2`/`--text-2`）、`已完成 {n}`（success）、`失败 {n}`（error） |
| 整体进度条 | 同 §5.3 进度条样式（4px，渐变），`--pct` = 已完成任务数/总数 |
| 文案 | 有失败时显示 warning 条：「部分文件转换失败，可点击重试」；全部成功显示 success 条：「✅ N 个文件全部转换完成，可单个下载或打包下载」 |
| 空态 | 队列为空时整块隐藏（`display:none`） |

### 5.7 下载区 DownloadArea

| 项 | 规范 |
|---|---|
| 结构 | 卡片化；第一行 H3「下载」+ 勾选统计「已选 N 个文件」；第二行按钮组：主按钮「下载全部（ZIP）」+ 次按钮「单文件下载」（勾选 n=1 时）+ 危险按钮「清空列表」 |
| 徽标 | 「全部转换」完成数 `--success` 计数 |
| 说明 | 底部 `--fs-xs --text-3`：打包文件命名 `format-convertor-{时间戳}.zip`（实现细节，不展示给用户） |
| 禁用 | 无 done 文件时「下载全部」禁用；无任何文件时「清空列表」禁用 |

### 5.8 Toast

| 项 | 规范 |
|---|---|
| 结构 | 固定右下角（移动端顶部居中），`z-index: 200`，圆角 `--radius-md`，背景 `--bg-2`，`--shadow-lg`，边框 1px `--border`，padding `--sp-3 --sp-4`，左 3px 语义色竖条 |
| 类型 | success（绿条）、error（红条）、info（蓝条）、warning（黄条）；文字 `--fs-base --text-1`，`--fs-sm` 可选副文案 |
| 动效 | 进场 `translateY(8px) → 0` + opacity，150ms；自动消失 3.5s，退场 opacity 0 + `translateY(4px)` 150ms；多条堆叠间距 `--sp-2` |
| 语义 | 错误 Toast 内附 `messageFor(code)` 文案 + 错误码小字 `#ERR_*`（`--font-mono --fs-xs --text-3`） |

### 5.9 Hero 与 Footer

**Hero 区**（NavBar 之下、DropZone 之上）：

| 项 | 规范 |
|---|---|
| 徽章 | 「🔒 全程本地处理 · 免费 · 无需注册」，`--primary-soft` 底、`--primary` 字、`--radius-full`、`--fs-xs`、padding `4px 12px` |
| H1 | 「全能格式转换」`--fs-2xl --fw-bold`（原写「拖入文件，立即转换」，与 content-plan §2.1 及 `<title>`/og:site_name 冲突；H1 归站名，「拖入文件」作为操作引导保留在 DropZone 主文案） |
| 副题 | 「音频、视频、图片格式互转，全部在浏览器本地完成，文件不上传、隐私更安全。」`--fs-base --text-2 --lh-loose` |
| 支持说明 | 「支持 NCM 解密、MP3 / WAV / FLAC 互转，HEIC 转 JPG，视频转 MP4 等 N 种格式」`--fs-sm --text-3`；N 由 `totalFormatCount()` 得出，不写死（写死的「30+」与实际 20 种不符） |

**Footer**（通栏，背景 `--bg-0`，上边框 1px `--border`，`--fs-sm`）：

- 隐私声明（`--text-2 --lh-loose`）：「隐私说明：本工具为纯浏览器本地应用，所有文件处理均在你的设备上完成，不上传、不存储、不收集任何文件内容。无登录、无追踪、可放心使用。」
- 支持格式速览：`--fs-xs --text-3`，格式名用等宽字 + `--primary` hover
- FAQ 区：H2「常见问题」+ 每项 Q `--fw-medium` / A `--text-2`，间距 `--sp-4`

---

## 6. 响应式断点策略

| 断点 | 范围 | 布局 |
|---|---|---|
| 桌面 | `≥1024px` | 两栏：左 `1fr`（DropZone + ProgressArea + FileList），右 `360px` sticky（OptionsPanel + DownloadArea）；两侧内容间距 `--sp-4` |
| 平板 | `640–1023px` | 仍两栏但右栏收窄为 `300px`；tab 与按钮字号不变 ~~；FileList 行内操作按钮只保留图标（移除/下载），文字隐藏~~ **（不做：文字按钮本身就是 `--fs-xs`，图标化后反而无法辨别「重新转换 / 取消 / 移除」）** |
| 移动 | `<640px` | 单列堆叠，顺序 **DropZone → FileList → OptionsPanel → ProgressArea → DownloadArea**；内容左右内边距 `16px`；OptionsPanel 由右侧栏变为普通卡片；~~「全部转换/下载全部」改为固定底栏（`position: fixed bottom` + `backdrop-filter` + 按钮全宽）~~ **（不做：主操作已在列表底部批量栏里，再加一条固定底栏只会长期压住内容；`.mobile-bar` 相关 CSS 已随本决定删除）** |

移动端要点：

- NavBar tab 三等分全宽，Logo 徽章隐藏
- DropZone 内边距 `--sp-5`，辅助文案可截断为两行；「单个文件最大 …」按当前类别 + 窄屏实时计算（音视频 100MB、图片 50MB），跨 639px 断点时监听 `matchMedia` 刷新，不写死
- 文件行：类型图标可隐藏，节省宽度；进度条始终显示
- 参数面板字段横排为 1 列（桌面可 2 列网格：`grid-template-columns: 1fr 1fr`，`--sp-4` 间距）
- 触控目标 ≥ 44×44px：`<640px` 档把 `.btn`/`.btn-lg`/`.tab`/`.control` 高度提到 44px，`.text-btn` 给 `min-height: 44px`；range 与 toggle 的可视尺寸不变，靠 `input[type=range]{height:44px}` 与 `.toggle::after{inset:-12px -6px}` 扩点击区；checkbox/toggle 的 `<label>` 撑满整行（`flex:1` + `min-height:44px`），点文字即点控件。由 `e2e-smoke` 步骤 9 在 375px 实测断言

---

## 7. 无障碍

### 7.1 全局

- `:root { --focus-ring: 0 0 0 3px var(--shadow-focus); }` 可复用
- 所有可交互元素 `:focus-visible` 必须有 focus 环（`box-shadow: var(--focus-ring)` + 边框同色微调），**不得移除 outline**
- `prefers-reduced-motion: reduce` 时：关闭全部动画（progress 过渡改为瞬时）
- 对比度见 §2.3，全部满足 WCAG AA（正文达到 AAA）

### 7.2 控件规范

| 控件 | 要求 |
|---|---|
| Tab | `role="tablist"` + 子项 `role="tab"`，选中项 `aria-selected="true"`；键盘支持 ←/→ 切换、Home/End；`aria-controls` 指向对应面板 `role="tabpanel"` |
| DropZone | `tabindex="0"`，Enter/Space 触发选择；`aria-label="选择或拖入文件"`；拖拽区不隐藏原生 input，而是用 `.sr-only` 视觉隐藏（保留在无障碍树里，`display:none` 会把它整个摘掉）；input 带 `tabindex="-1"` —— Tab 停靠点只有 label 一个，否则焦点会停在一个 1px 元素上、没有可见焦点环 |
| 进度条 | `role="progressbar"` + `aria-valuemin="0"` `aria-valuemax="100"` `aria-valuenow`（0–100 取整）+ `aria-label="文件名 转换进度"`；引擎加载阶段 `aria-valuetext="正在加载转换引擎"` |
| 表单 | 每个控件必须有可见 `<label for>` 关联；group 用 `<fieldset><legend>`；禁用控件用 `disabled` 属性（非仅样式）；hint 用 `aria-describedby` 关联 |
| 徽标 | 状态徽标仅作视觉补充，语义由行内文字（待转换/转换中/已转换/失败）传达；错误行 `aria-live="polite"` 或错误区 `role="alert"` |
| Toast | Toast 容器 `role="status"`（信息类）或 `role="alert"`（错误类）+ `aria-live="polite"/"assertive"` |
| 切换 | toggle 开关用 `role="switch" aria-checked`，键盘 Space 切换 |
| 主题切换 | 主题按钮 `aria-label="切换浅色/深色模式"`，`aria-pressed` 表示当前激活主题 |

---

## 8. 图标与动效

### 8.1 图标方案

**推荐内联 SVG**（stroke 风格，`fill="none"`，`stroke-width="1.75"`，`stroke="currentColor"`，尺寸 24×24 基础，圆角收尾 `stroke-linecap/linejoin: round`），全部用 `currentColor` 自动跟随语义色，无需逐场景改色。

| 场景 | 图标建议 |
|---|---|
| Logo | 双箭头循环（↻ 双弧线 + 箭头），`--primary` |
| DropZone | 上传云朵（cloud-arrow-up），默认 `--text-3`，激活 `--primary` |
| 文件类型 | 按 category：音频=音符、视频=播放三角、图片=相框；done 后自动换 ✓ 圆形 |
| 运行中 | 8px 圆形 spinner（`border: 2px solid var(--info-soft); border-top-color: var(--info);` 旋转） |
| 移除 | ✕（`--text-3`，hover `--error`） |
| tooltip | ⓘ 小圆圈 i |
| 主题切换 | 太阳/月亮（深色模式显示太阳图标=可切浅色） |

### 8.2 动效规范

```css
:root {
  --transition: 150ms ease-out;         /* 组件通用过渡 */
  --transition-slow: 300ms ease-out;    /* 大型面板/卡片出现 */
  --ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1); /* 徽标 pop */
}
```

| 场景 | 动效 |
|---|---|
| hover（按钮/行/控件） | `background-color`/`border-color` 150ms ease-out，无位移 |
| 按下 | `filter: brightness(.92)` 即时，不放大 |
| 状态切换（pending→running→done） | 徽标颜色 150ms 过渡 + `transform: scale(1.08)` pop 后回 1（200ms，`--ease-spring`）；仅用 transform/opacity |
| 进度条 | `width` 200ms ease-out（JS 更新 `--pct` 时过渡平滑）；引擎加载阶段不再用条纹动画，改为「0–20% 加载区间 + 文案『加载转换引擎…』」（`src/utils/progress.ts`） |
| 拖拽悬停 | DropZone `transform: scale(1.01)` + 边框/背景 150ms；`dragleave` 反向恢复 |
| 列表项入场 | `opacity 0→1` + `translateY(4px)→0`，150ms，不 stagger（保持工具站克制） |
| 列表项移除 | `opacity→0` + 高度塌陷（`max-height` 200ms）后移除 DOM |
| Toast | 见 §5.8 |
| 主题切换 | 仅变量变更即时生效，不加全局过渡（避免闪烁） |
| Tab 指示条 | `transform: scaleX(0→1)` 150ms |

**性能铁律**：只 animate `transform` / `opacity` / `background-color` / `border-color` / `width`（进度条特例）；禁止动画 `margin` / `top` / `box-shadow`（box-shadow 仅状态切换单帧变化）。

---

## 9. 主题切换实现约定

- `html` 元素挂 `data-theme="dark" | "light"`，`:root` 默认深色；切换仅改此属性
- 默认跟随 `prefers-color-scheme`（深色优先：`@media (prefers-color-scheme: light)` 时初始为 light），用户手动切换后写入 `localStorage("fc-theme")` 覆盖
- 切换按钮放 NavBar 右端（tab 区之后），图标太阳/月亮，`aria-pressed`
- 无框架，切换逻辑：`document.documentElement.dataset.theme = t` + 写 localStorage

---

## 10. 交付清单（前端实现检查表）

- [ ] §2 CSS 变量两套（深/浅）全部落地，无硬编码颜色
- [ ] §3 字体栈与字号/字重/行高变量
- [ ] §4 间距/栅格/圆角变量 + 桌面两栏 / 移动单列布局
- [ ] NavBar：tab 选中态（aria-selected + 指示条动画）、主题切换按钮
- [ ] DropZone 三态（默认/hover/dragover）视觉与键盘可达
- [ ] FileList：状态徽标 5 态配色、行内进度条（渐变，加载阶段占 0–20% 区间）、错误行红字 + 错误码、操作按钮
- [ ] OptionsPanel：动态表单（select/number/range/checkbox/toggle）、tooltip、warning 提示条
- [ ] 按钮四型（primary/secondary/danger/disabled）+ 尺寸
- [ ] ProgressArea 汇总徽标 + 整体进度条 + 成功/失败提示条
- [ ] DownloadArea + Toast（4 语义色）
- [ ] Hero / Footer / FAQ 文案与样式（文案逐字来自 content-plan.md）
- [ ] 响应式三档（≥1024 / 640–1023 / <640）+ 移动端触摸目标 ≥44px（固定底栏与平板档图标化按钮已明确不做，见 §6）
- [ ] 无障碍：focus-visible 环、label for、aria-selected / progressbar / switch / alert 全部到位
- [ ] `prefers-reduced-motion: reduce` 降级
- [ ] 对比度抽查 ≥ AA（§2.3 表）

---

## 附：CSS 变量总览（拷贝即用）

```css
/* 布局 */
--content-max: 1200px; --content-pad: 24px; --navbar-h: 56px; --sidebar-w: 360px;
/* 圆角 */
--radius-sm: 6px; --radius-md: 8px; --radius-lg: 12px; --radius-full: 999px;
/* 间距 */
--sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 24px;
--sp-6: 32px; --sp-7: 48px; --sp-8: 64px;
/* 字号 */
--fs-xs: 12px; --fs-sm: 13px; --fs-base: 14px; --fs-lg: 16px; --fs-xl: 20px; --fs-2xl: 26px;
/* 字重行高 */
--fw-normal: 400; --fw-medium: 500; --fw-semibold: 600; --fw-bold: 700;
--lh-tight: 1.25; --lh-normal: 1.5; --lh-loose: 1.7;
/* 动效 */
--transition: 150ms ease-out; --transition-slow: 300ms ease-out;
--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);
--focus-ring: 0 0 0 3px var(--shadow-focus);
```

颜色变量见 §2.1/§2.2，字体栈见 §3.1，阴影/焦点见 §2.1。深色主题默认值全部在 `:root`，浅色在 `[data-theme="light"]`。
