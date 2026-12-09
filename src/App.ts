// ─────────────────────────────────────────────────────────────
// 根组件 App：装配 NavBar / Hero / DropZone / FileList / OptionsPanel /
// ProgressArea / DownloadArea / Footer；持有全局状态（activeTab、
// files、queue、selected）；负责转换调度与 Toast。
// ─────────────────────────────────────────────────────────────
import type { Category, FileItem, TargetOptions } from './types';
import { h } from './utils/dom';
import { renderNavBar, type NavBarController, WORKSPACE_PANEL_ID } from './components/NavBar';
import { renderDropZone } from './components/DropZone';
import { FileListView } from './components/FileList';
import { OptionsPanel, defaultOptionsFor } from './components/OptionsPanel';
import { ProgressArea } from './components/ProgressArea';
import { DownloadArea } from './components/DownloadArea';
import { renderFooter } from './components/Footer';
import { Toast } from './components/Toast';
import { TaskQueue } from './engines/taskQueue';
import { loadEngine, preloadEngine } from './engines/registry';
import {
  categoryOf,
  extOf,
  MIME_MAP,
  isSupportedExt,
  maxFileSize,
  totalFormatCount,
} from './engines/formatRegistry';
import { downloadBlob, downloadZip, outputFilename, formatSize } from './utils/download';
import { buildDiagnostics, copyText } from './utils/diagnostics';
import { ErrorCodes, engineError, messageFor, isAbortError, errorCodeOf } from './utils/errorCodes';

// 三类 tab 说明
const TAB_INTRO: Record<Category, string> = {
  audio: '转换 MP3、WAV、FLAC、M4A、AAC、OGG、OPUS 等音频格式，可调比特率、采样率与音量增益',
  video: '视频格式互转、提取音频，支持调整分辨率、帧率与码率，导出 MP4、WebM、MOV 等',
  image: '将 HEIC 转为 JPG、PNG、WebP，支持常见图片格式互转与尺寸缩放',
};

const CATEGORY_LABEL: Record<Category, string> = { audio: '音频', video: '视频', image: '图片' };

/** 超过这个体积的视频，入队时给一次耗时预期 */
const SLOW_HINT_BYTES = 50 * 1024 * 1024;

/** 从 URL ?tab=video|image|audio 读取初始标签页，支持分享直达 */
function initialTabFromUrl(): Category {
  try {
    const raw = new URLSearchParams(window.location.search).get('tab');
    if (raw === 'audio' || raw === 'video' || raw === 'image') return raw;
  } catch {
    /* ignore */
  }
  return 'audio';
}

export function mountApp(root: HTMLElement): void {
  // ── 全局状态 ──────────────────────────────────────────
  let activeTab: Category = initialTabFromUrl();
  let files: FileItem[] = [];
  const selected = new Set<string>();
  let currentOptions: TargetOptions;

  const queue = new TaskQueue();
  const toast = new Toast();

  // ── 组件引用 ──────────────────────────────────────────
  // navRef 必须在骨架渲染前就位（applyTheme 会用到），且构造参数里要引用
  // 后面才定义的函数，因此单独用 let；其余四个都在装配完成后即可 const。
  let navRef: NavBarController | null = null;

  // ── 主题 ──────────────────────────────────────────────
  function applyTheme(light: boolean): void {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    try {
      localStorage.setItem('fc-theme', light ? 'light' : 'dark');
    } catch {
      /* ignore */
    }
    navRef?.setThemeIcon(light);
  }

  // ── 页面骨架 ──────────────────────────────────────────
  const navbarHost = h('div');
  const hero = h('section', { class: 'hero' }, [
    h('div', { class: 'hero-badge', text: '🔒 全程本地处理 · 免费 · 无需注册' }),
    // H1 用站名（content-plan §2.1）：design-spec §416 写的「拖入文件，立即转换」
    // 与 content-plan 冲突，且与 <title>/og:site_name 不一致，这里以 content-plan 为准。
    // 「拖入文件」作为操作引导留在 DropZone 主文案里。
    h('h1', { text: '全能格式转换' }),
    h('p', {
      class: 'hero-sub',
      text: '音频、视频、图片格式互转，全部在浏览器本地完成，文件不上传、隐私更安全。',
    }),
    h('p', {
      class: 'hero-formats',
      text: `支持 MP3 / WAV / FLAC 互转，HEIC 转 JPG，视频转 MP4 / 抽音频等 ${totalFormatCount()} 种格式`,
    }),
  ]);

  const tabHint = h('div', {
    class: 'hero-sub',
    style: 'font-size: var(--fs-sm); color: var(--text-3); margin-top: 0; text-align: left;',
  });
  const dropzoneHost = h('div');
  const progressHost = h('div');
  const listHost = h('div', { class: 'card' });

  const leftCol = h('div', { class: 'left-col' }, [dropzoneHost, progressHost, listHost]);

  const optionsHost = h('div', { class: 'card card-pad' });
  const downloadHost = h('div');
  const rightCol = h('div', { class: 'right-col' }, [optionsHost, downloadHost]);

  // 三个 tab 共用的工作区面板：NavBar 的 aria-controls 指向它（P2-31）。
  // id 必须引用同一个常量——两边各写一份字面量的话，改一处另一处静默失效。
  const grid = h(
    'div',
    {
      class: 'main-grid',
      id: WORKSPACE_PANEL_ID,
      role: 'tabpanel',
      'aria-label': '转换工作区',
    },
    [leftCol, rightCol]
  );
  const container = h('div', { class: 'container' }, [hero, tabHint, grid]);

  const footerHost = h('div');

  // 必须用 replaceChildren：index.html 里的 #boot 首屏骨架（P2-34）是 #app 的子节点，
  // 用 append 会把它留在真实 UI 上方永久转圈（全项目无任何移除逻辑）。
  root.replaceChildren(navbarHost, container, footerHost);

  // ── 组件装配 ──────────────────────────────────────────
  const initialOptions = defaultOptionsFor(activeTab);
  currentOptions = initialOptions;

  navRef = renderNavBar(navbarHost, {
    onTabChange: setTab,
    onThemeToggle: () => applyTheme(document.documentElement.dataset.theme !== 'light'),
  });
  // 初始 roving tabindex：不设的话三个 tab 全是 tabIndex 0，切过一次才变 0/-1/-1
  navRef.setActiveTab(activeTab);

  const dropZone = renderDropZone(dropzoneHost, activeTab, {
    onFiles: addFiles,
    onNotice: (message) => toast.show(message, 'info'),
    onRejected: (rejected, reason) => {
      const names = rejected
        .slice(0, 3)
        .map((f) => f.name)
        .join('、');
      if (reason === 'too-large') {
        toast.show(
          messageFor(ErrorCodes.ERR_TOO_LARGE, {
            name: names,
            detail: formatSize(maxFileSize(activeTab)),
          }),
          'error'
        );
      } else if (reason === 'wrong-category') {
        // 本站支持、只是不属于当前标签页 → 给切换指引，而不是「暂不支持」
        toast.show(switchTabHint(extOf(rejected[0]?.name ?? '')), 'warning');
      } else {
        toast.show(messageFor(ErrorCodes.ERR_UNSUPPORTED, { name: names }), 'warning');
      }
    },
  });

  const optionsPanel = new OptionsPanel(optionsHost, initialOptions, {
    onChange: (o) => {
      currentOptions = o;
    },
  });
  optionsPanel.setContext(activeTab, []);

  const progressArea = new ProgressArea(progressHost);
  const downloadArea = new DownloadArea(downloadHost, {
    onDownloadZip: () => downloadAll(),
    onDownloadSelected: () => downloadSelected(),
    onClear: () => clearList(),
  });

  const fileListView = new FileListView(
    listHost,
    {
      onRemove: (id) => removeFile(id),
      onDownload: (id) => downloadOne(id),
      onRetry: (id) => retryFile(id),
      onCopyDiagnostics: (id) => copyDiagnostics(id),
      onCancel: (id) => cancelFile(id),
      onSelect: (id, s) => {
        if (s) selected.add(id);
        else selected.delete(id);
        fileListView.updateSelectedCount(selected.size);
        refreshDownloadArea();
      },
      onSelectAll: (s) => {
        for (const f of filesInTab()) {
          if (f.status !== 'done') continue;
          if (s) selected.add(f.id);
          else selected.delete(f.id);
        }
        for (const f of filesInTab()) fileListView.updateRow(f);
        fileListView.updateSelectedCount(selected.size);
        refreshDownloadArea();
      },
      onConvertAll: () => convertAll(),
      onDownloadAll: () => downloadAll(),
    },
    selected
  );

  renderFooter(footerHost);
  applyTheme(document.documentElement.dataset.theme === 'light');

  queue.onUpdate((stats, item) => {
    // 队列里的 item 就是从 files 里传进去的同一个对象引用，无需再 find 一次。
    // 若该行已被移除，updateRow 查不到 ref 会直接返回。
    fileListView.updateRow(item);
    const allDone = stats.waiting === 0 && stats.running === 0;
    progressArea.update(stats, allDone, stats.failed > 0);
    refreshDownloadArea();
  });

  function setTab(tab: Category): void {
    if (tab === activeTab) return;
    activeTab = tab;
    try {
      const u = new URL(window.location.href);
      if (tab === 'audio') u.searchParams.delete('tab');
      else u.searchParams.set('tab', tab);
      window.history.replaceState(null, '', u.pathname + u.search + u.hash);
    } catch {
      /* ignore */
    }
    navRef?.setActiveTab(tab);
    tabHint.textContent = TAB_INTRO[tab];
    // 关键：拖拽区的过滤白名单必须与当前类别同步，否则视频/图片页无法添加文件
    dropZone.setCategory(tab);
    preloadEngine(tab); // 空闲时预拉该类别引擎，首转不用等下载
    // 参数面板重置为该类别默认
    optionsPanel.setContext(
      tab,
      filesInTab().map((f) => f.ext)
    );
    currentOptions = optionsPanel.getOptions();
    // 列表视觉不变（文件按类别过滤展示）
    fileListView.rebuild(filesInTab());
    refreshDownloadArea();
  }

  function filesInTab(): FileItem[] {
    return files.filter((f) => f.category === activeTab);
  }

  // ── 文件管理 ──────────────────────────────────────────
  /** 本站支持但类别不符时的引导文案；DropZone 拒绝路径与 addFiles 共用同一口径 */
  function switchTabHint(ext: string): string {
    const cat = categoryOf(ext);
    if (!cat) return messageFor(ErrorCodes.ERR_UNSUPPORTED, { name: `.${ext}` });
    const label = CATEGORY_LABEL[cat];
    return `.${ext.toUpperCase()} 属于${label}类别，请切换到「${label}」标签页后再试`;
  }

  function addFiles(incoming: File[]): void {
    const added: FileItem[] = [];
    const now = Date.now();
    for (const f of incoming) {
      const ext = extOf(f.name);
      const cat = categoryOf(ext);
      if (!cat) {
        toast.show(messageFor(ErrorCodes.ERR_UNSUPPORTED, { name: `.${ext}` }), 'warning');
        continue;
      }
      if (!isSupportedExt(activeTab, ext)) {
        toast.show(switchTabHint(ext), 'warning');
        continue;
      }
      // 去重：同名同大小
      if (files.some((x) => x.name === f.name && x.size === f.size)) {
        toast.show(`文件已存在：${f.name}`, 'info');
        continue;
      }
      const item: FileItem = {
        id: crypto.randomUUID(),
        name: f.name,
        size: f.size,
        type: MIME_MAP[ext] ?? 'application/octet-stream',
        ext,
        category: cat,
        status: 'pending',
        progress: 0,
        errorCode: null,
        errorDetail: null,
        input: f,
        output: null,
        targetOptions: { ...currentOptions },
        queuedAt: now,
        startedAt: null,
        finishedAt: null,
      };
      files.push(item);
      added.push(item);
    }
    fileListView.rebuild(filesInTab());
    // 输出格式候选依赖「当前类别 + 已加入文件的扩展名」，加文件后必须刷新，
    // 否则下拉里只有默认那一项
    optionsPanel.setContext(
      activeTab,
      filesInTab().map((f) => f.ext)
    );
    currentOptions = optionsPanel.getOptions();
    refreshDownloadArea();
    if (added.length > 0) {
      toast.show(`已添加 ${added.length} 个文件`, 'info');
    }
    // 耗时预期要在「还没开始等」的时候给，而不是转了 5 分钟才让用户后悔（审计 §2.2）
    const slow = added.filter((f) => f.category === 'video' && f.size > SLOW_HINT_BYTES).length;
    if (slow > 0) {
      toast.show(
        `${slow} 个视频较大：浏览器本地转码通常慢于实时，1 分钟 1080p 可能要数分钟。` +
          `可先拿小文件试，或降低分辨率/码率。`,
        'info'
      );
    }
  }

  function removeFile(id: string): void {
    const item = files.find((f) => f.id === id);
    if (!item) return;
    if (item.status === 'pending' || item.status === 'running') {
      queue.cancel(id); // 取消 AbortController
    }
    files = files.filter((f) => f.id !== id);
    selected.delete(id);
    fileListView.rebuild(filesInTab());
    refreshDownloadArea();
  }

  /** 取消 = 中止任务但把行留在列表里给出诚实状态；移除才会请出列表（审计 §2.1） */
  function cancelFile(id: string): void {
    const item = files.find((f) => f.id === id);
    if (!item || (item.status !== 'pending' && item.status !== 'running')) return;
    // 「加了文件但没点全部转换」的条目还没入队，队列无从取消 —— 这一半必须由 App 落状态，
    // 否则点了取消行还停在「排队中」
    if (queue.cancel(id)) return;
    item.status = 'canceled';
    item.errorCode = ErrorCodes.ERR_CANCELED;
    item.finishedAt = Date.now();
    fileListView.updateRow(item);
    refreshDownloadArea();
  }

  function retryFile(id: string): void {
    const item = files.find((f) => f.id === id);
    if (!item || (item.status !== 'error' && item.status !== 'canceled')) return;
    item.status = 'pending';
    item.progress = 0;
    item.errorCode = null;
    item.errorDetail = null;
    item.output = null;
    item.startedAt = null;
    item.finishedAt = null;
    fileListView.updateRow(item);
    queueConvert(item);
  }

  /** 复制诊断信息：纯前端产品没有后端，这是唯一可行的报障通道（审计 §2.12） */
  function copyDiagnostics(id: string): void {
    const item = files.find((f) => f.id === id);
    if (!item) return;
    copyText(buildDiagnostics(item)).then((ok) => {
      toast.show(
        ok ? '诊断信息已复制，可直接粘贴给支持方' : '复制失败，请手动选中错误行文本',
        ok ? 'success' : 'error'
      );
    });
  }

  function clearList(): void {
    // 取消所有进行中的
    for (const f of files) {
      if (f.status === 'pending' || f.status === 'running') queue.cancel(f.id);
    }
    files = [];
    selected.clear();
    queue.reset(); // 统计归零，否则下一轮会带着上一轮的 done/failed
    fileListView.rebuild(filesInTab());
    refreshDownloadArea();
    progressArea.update({ total: 0, running: 0, waiting: 0, done: 0, failed: 0 }, true, false);
  }

  // ── 转换调度 ──────────────────────────────────────────
  function convertAll(): void {
    const items = filesInTab().filter((f) => f.status === 'pending');
    if (items.length === 0) {
      toast.show('没有待转换的文件', 'info');
      return;
    }
    for (const it of items) queueConvert(it);
  }

  function queueConvert(item: FileItem): void {
    item.status = 'pending';
    item.queuedAt = Date.now();
    fileListView.updateRow(item);
    const targetOptions = { ...currentOptions };
    item.targetOptions = targetOptions;

    queue.enqueue({
      item,
      run: async (onProgress, signal) => {
        item.status = 'running';
        item.startedAt = Date.now();
        fileListView.updateRow(item);
        try {
          const engine = await loadEngine(item.category);
          const result = await engine.convert({
            file: item.input,
            itemId: item.id,
            targetOptions,
            onProgress,
            signal,
          });
          if (signal.aborted) throw engineError(ErrorCodes.ERR_CANCELED);
          item.output = {
            blob: result.blob,
            name: outputFilename(item.name, result.ext),
            ext: result.ext,
            mime: result.mime,
            size: result.size,
          };
          item.status = 'done';
          item.finishedAt = Date.now();
          fileListView.updateRow(item);
        } catch (e) {
          if (isAbortError(e)) {
            item.status = 'canceled';
            item.errorCode = ErrorCodes.ERR_CANCELED;
          } else {
            item.status = 'error';
            // DOMException 的 .code 是数字，必须过类型闸门再落到 string 契约上
            const code = errorCodeOf(e);
            item.errorCode = code;
            // 引擎错误的 message 里带着 ffmpeg 日志尾部（见 ffmpegRunner），
            // 丢掉它就等于把「为什么失败」的唯一线索扔了
            item.errorDetail =
              typeof (e as Error).message === 'string' ? (e as Error).message : null;
            toast.show(messageFor(code, { name: item.name }), 'error');
          }
          item.finishedAt = Date.now();
          fileListView.updateRow(item);
          throw e; // 队列捕获后计入失败
        }
      },
    });
  }

  // ── 下载 ──────────────────────────────────────────────
  function downloadOne(id: string): void {
    const item = files.find((f) => f.id === id);
    if (!item?.output?.blob) return;
    downloadBlob(item.output.blob, item.output.name);
    toast.show('开始下载', 'success');
  }

  /**
   * 过滤出真正有输出的条目。用 flatMap 而不是 `map(f => f.output!.name)`：
   * 后者要靠非空断言骗过类型检查，而 filter 的谓词在 map 回调里并不生效。
   */
  function toZipEntries(items: FileItem[]): { name: string; blob: Blob }[] {
    return items.flatMap((f) =>
      f.output?.blob ? [{ name: f.output.name, blob: f.output.blob }] : []
    );
  }

  /** 下载勾选项：1 个直接下，多个打包成 ZIP（与当前 tab 的计数口径一致） */
  function downloadSelected(): void {
    const picked = filesInTab().filter((f) => selected.has(f.id) && f.output?.blob);
    if (picked.length === 0) return;
    const first = picked[0];
    if (picked.length === 1 && first?.output?.blob) {
      downloadBlob(first.output.blob, first.output.name);
      toast.show('开始下载', 'success');
      return;
    }
    toast.show(`正在打包 ${picked.length} 个文件…`, 'info');
    downloadZip(toZipEntries(picked))
      .then(() => toast.show('打包完成，开始下载', 'success'))
      .catch(() => toast.show('打包失败，请重试', 'error'));
  }

  function downloadAll(): void {
    const done = filesInTab().filter((f) => f.status === 'done' && f.output?.blob);
    if (done.length === 0) {
      toast.show('没有已转换完成的文件', 'info');
      return;
    }
    const only = done[0];
    if (done.length === 1 && only?.output?.blob) {
      downloadBlob(only.output.blob, only.output.name);
      toast.show('开始下载', 'success');
      return;
    }
    toast.show(`正在打包 ${done.length} 个文件…`, 'info');
    downloadZip(toZipEntries(done))
      .then(() => toast.show('打包完成，开始下载', 'success'))
      .catch(() => toast.show('打包失败，请重试', 'error'));
  }

  function refreshDownloadArea(): void {
    const inTab = filesInTab();
    const doneCount = inTab.filter((f) => f.status === 'done').length;
    // selected 是跨 tab 的全局 Set，而 doneCount/totalFiles 只统计当前 tab，
    // 口径必须对齐，否则「已选 3 个」配「已完成 0 个」会让人以为勾选没生效
    const inTabIds = new Set(inTab.map((f) => f.id));
    const selectedInTab = [...selected].filter((id) => inTabIds.has(id)).length;
    downloadArea.update(selectedInTab, doneCount, inTab.length);
  }

  // 初始渲染
  tabHint.textContent = TAB_INTRO[activeTab];
  fileListView.rebuild(filesInTab());
  refreshDownloadArea();

  // 队列与产物 Blob 全在内存里，刷新即全丢；对动辄分钟级的转码，
  // 误刷新的代价是「从头再来」，所以有活跃任务时拦一道（审计 §5.4 / §2.11）。
  // 状态实时向队列取：入队瞬间就该拦，而队列并不在 enqueue 时回调 notify。
  window.addEventListener('beforeunload', (e) => {
    const s = queue.getStats();
    if (s.running + s.waiting > 0) e.preventDefault();
  });
}
