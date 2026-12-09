# Pitfalls

## 2026-10-17 - NCM 解密（src/engines/ncmDecrypt.ts）

- Symptom: 解出的音频全是噪声；中途还出现密钥长度 144 被当成 576（×4）。
- Cause: 两个叠加错误 —— ① 自己推导 RC4，用了标准 PRGA；ncmdump 的 S 盒在 KSA 后**不再 swap**，解密是 `j=(i+1)&0xff; out = S[(S[j] + S[(S[j]+j)&0xff]) & 0xff]` 查表，**密钥流周期固定 256**。② `CryptoJS.lib.WordArray.create()` 期望 32 位字数组，直接传 `Uint8Array` 会让长度 ×4。
- Fix: 预计算 256 字节密钥流表循环复用；字节数组转 WordArray 时按 4 字节打包成 32 位字。
- Prevent: 有权威开源实现（taurusxin/ncmdump）时**先读源码再写**，不要凭协议印象推导。AES-ECB 去填充按末块 `out[15]` 判断，`pad > 16` 视为 0。
- 附带：密钥长度是文件里读出来的**动态值**（真实样本 144，不是 128）；artist 字段是「数组套数组」，取首项用 `/` 连接。

## 2026-10-17 - HEIC（src/engines/imageEngine.ts）

- Symptom: 想支持 HEIC 输出，libheif-js 无编码器。
- Cause: libheif-js 只有解码器。
- Fix: HEIC/HEIF **仅作输入**，输出限定 JPEG/PNG/WebP；多图 HEIC 取首图。
- Prevent: 在格式矩阵里显式标注方向性，避免 UI 给出不可达组合。

## 2026-10-17 - ffmpeg.wasm（src/engines/ffmpegLoader.ts / ffmpegRunner.ts）

- Symptom: 大文件并发转换时内存爆掉；core 首次加载慢/失败。
- Cause: 多实例并行 + MEMFS 不清理 + 远端 CDN 不可达。
- Fix: 单实例串行 Promise 队列；MEMFS 用完即删；OOM 用正则识别并给出可读报错；core 优先同源自托管 `./vendor/`，失败回退 jsDelivr / unpkg。
- Prevent: 新增转换能力前先确认 core 是否含对应编码器 —— 当前 core 有 libx264/libx265/libvpx/libmp3lame/libvorbis/libopus/libwebp，**没有 libfdk_aac**（AAC 走 libavcodec 原生 aac）。

## 2026-10-17 - 本地站点打不开

- Symptom: `http://127.0.0.1:4173` 返回 502 或连接失败。
- Cause: ① 后台起的服务被沙箱回收；② 系统代理（如本地代理 `HTTP_PROXY=127.0.0.1:<port>`）拦截本地端口。
- Fix: `start.command` 里用 `--proxy-bypass-list="127.0.0.1;localhost"` 打开浏览器；App 壳在启动服务进程前清空 `HTTP_PROXY/HTTPS_PROXY/ALL_PROXY` 等环境变量。
- Prevent: 任何本地回环调试都显式 bypass 代理，否则症状会被误判成「服务没起来」。

## 2026-10-17 - local-app 关闭后服务残留（scripts/server.py）

- Symptom: 退出/强杀 App 后 python 服务仍在监听端口。
- Cause: `Process.terminate()` + SIGKILL 兜底只在 Swift 清理代码能跑时有效；ppid 检测失效（Foundation `Process` 启动的子进程初始 ppid 可能就是 1）；心跳文件方案在 App 场景未触发。
- Fix（当前方案）: **stdin EOF 看门狗** —— App 用 `Process.standardInput = Pipe()` 起服务并持有写端；App 无论正常退出、SIGKILL 还是崩溃，内核都会关闭写端，`server.py --watch-stdin` 读到 EOF 即 `os._exit(0)`。零轮询、零临时文件、零 PID 复用风险。
- 走过的弯路（别再试）: ① Swift 侧 `terminate()` + SIGKILL 兜底 —— App 被强杀时清理代码根本来不及跑；② ppid 变 1 检测 —— Foundation `Process` 启动的子进程初始 ppid 就可能是 1，永远不触发；③ 心跳文件 + `os.kill(app_pid, 0)` 轮询 —— 能工作，但为了检测"父进程死了"要付出后台线程、`beginActivity` 防 App Nap、PID 文件、下次启动时校验进程身份再 SIGKILL 四套机制，本质是在补偿"没用对机制"。
- Prevent: 排查这类问题时，把子进程 stdout/stderr 重定向到文件（如 `/tmp/format-convertor-server.log`），不要接到没人读的 `Pipe` —— 否则看不到任何线索。检测父进程死亡一律用 stdin 管道 EOF，不要轮询 PID。

## 2026-10-17 - macOS local-app 里「点击选择文件」无反应

- Symptom: 点击拖拽区/「点击选择文件」后没有任何弹窗，`<input type="file">` 完全静默。
- Cause: macOS 的 **WKWebView 不会自带文件选择框**。`input.click()` 会走 `WKUIDelegate.webView(_:runOpenPanelWith:...)`，未实现该委托时默认什么都不做（iOS 有默认实现，macOS 没有）。同时 `AppShell` 只设了 `navigationDelegate`，没设 `uiDelegate`。
- Fix: `webView.uiDelegate = self`，并实现 `runOpenPanelWith`：用 `NSOpenPanel` 接管，`allowsMultipleSelection` 取 `parameters.allowsMultipleSelection`；**不做 UTType 过滤**（NCM / HEIC 没有系统 UTType，过滤会误伤）。顺带实现 `runJavaScriptAlertPanel` / `runJavaScriptConfirmPanel`，否则网页 alert/confirm 同样静默。
- Prevent: 见文末「WKWebView 能力对照清单」——壳层能力必须整张表过一遍，不能等用户逐个报障。这条 Prevent 当初只落实了上传与 alert 两半，下载（P0-4）漏了整整一轮。

## 2026-10-17 - DropZone 点击递归隐患（src/components/DropZone.ts）

- Symptom: 潜在 bug —— `dz` 的 click 处理里调 `input.click()`，而 input 是 dz 的子元素，事件冒泡回来会再次触发，形成无限递归（浏览器里表现为 Maximum call stack 或无响应）。
- Fix: 给 input 自身加 `click` 监听并 `stopPropagation()`。
- Prevent: 隐藏 file input + 父容器代理点击的写法，必须切断冒泡。

## 2026-10-17 - ffmpeg.wasm coreURL 不能用相对路径（src/engines/ffmpegLoader.ts）

- Symptom: 自托管 core 404，静默回退 jsdelivr 拉 32MB；离线不可用、隐私承诺被打破。e2e 的「零外部请求」断言直接炸出来。
- Cause: `coreURL/wasmURL` 最终由 **worker 内**的 `importScripts()` 消费，相对路径按 `dist/assets/worker-*.js` 解析成 `/assets/vendor/...`。
- Fix: `new URL(p, document.baseURI).href` 解析成绝对 URL 再传给 `ffmpeg.load()`。
- Prevent: 任何传给 Web Worker 的 URL 都不能写相对路径。

## 2026-10-17 - aria-* 不是 HTML 布尔属性（src/utils/dom.ts）

- Symptom: 首屏没有任何 tab 高亮，ARIA 语义失效。
- Cause: `h()` 里 `v === true → setAttribute(k, '')`，而 `aria-selected=""` 匹配不到 CSS `[aria-selected="true"]`。
- Fix: `aria-` 前缀的属性显式写 `"true"`。
- Prevent: 自研 DOM helper 时区分「HTML 布尔属性（空串即真）」与「枚举型 ARIA 属性（必须写字面量）」。

## 2026-10-17 - HEIC 方向：libheif 已应用变换，不要按 EXIF 二次旋转

- Symptom: 担心 iPhone HEIC 输出旋转 90°（EXIF orientation=6）。
- Cause: libheif-js 无 `get_orientation` API，但实测其 `get_width/get_height` 返回的已是**应用变换后**的尺寸（IMG_0610.HEIC 解出 3024×4032 竖图，正确）。
- Fix: 只对非 HEIC 路径的 `createImageBitmap` 加 `imageOrientation:'from-image'`（浏览器默认不套 EXIF）；HEIC 路径保持不动并写注释固化结论。
- Prevent: 涉及方向/变换的修复必须有真实样本实测，否则极易转反。

## 2026-10-17 - vite manualChunks 匹配不到子路径（vite.config.ts）

- Symptom: `heif` chunk 只有 812B，libheif 实际全被打进主包。
- Cause: `manualChunks: { heif: ['libheif-js'] }` 匹配不到真实模块 id `libheif-js/wasm-bundle`。
- Fix: 删除手写 manualChunks，改由 `engines/registry.ts` 的动态 import 驱动自动分包。
- Prevent: 想省首屏体积，优先用动态 import 而不是猜 manualChunks 的 key。

## 2026-10-17 - libheif display() 必须预分配 data，否则任务永久卡死（src/engines/imageEngine.ts）

- Symptom: 真实 HEIC（Apple HDR 增益图）转换永远停在 30%，无报错、无失败、队列卡死。
- Cause: `image.display({width,height}, cb)` 只传尺寸时，wasm 内部执行 `A.data.set(_.data)` 抛 `TypeError: Cannot read properties of undefined (reading 'set')`。该异常**逃逸为未捕获错误**、回调永不触发 → Promise 永不 settle。官方 README 契约是 `display({ data: new Uint8ClampedArray(w*h*4), width, height }, cb)`。
- Fix: 传 `new ImageData(w, h)`；另加 30s 超时兜底（wasm 内部异常无法在调用侧捕获，只能靠超时收敛成 ERR_HEIC_DECODE）。
- Prevent: 任何「库内部异步写调用方对象」的 API，都要核对缓冲是否要求预分配；**Promise 包异步回调必须配超时**，否则一次 wasm 崩溃 = UI 永久卡死。e2e 此前用合成 PNG，探不到 HEIC 专属路径——关键路径要用真实样本。

## 2026-10-17 - 构建期小坑

- `src/utils/dom.ts` 的 `h()` children 若不显式放宽类型，`appendChild(null)` 会过不了 TS 严格检查。
- `SharedArrayBuffer` 不能直接当 `BlobPart`，转 Blob 前需 `data.slice().buffer` 拷到独立 ArrayBuffer。
- Swift 里 `bind()` 会与实例方法冲突，要用 `Darwin.socket / Darwin.bind / Darwin.close`。

## 2026-10-17 - ffmpeg「取消」不是真取消（src/engines/ffmpegRunner.ts / ffmpegLoader.ts）

- Symptom: 点了取消，UI 立刻把这一行当结束处理，但 CPU 仍在跑满、转码其实没停。
- Cause: `@ffmpeg/ffmpeg` 的 `exec(args, timeout, { signal })` 里的 signal 只是让那个 Promise 立刻 reject（`new DOMException(..., 'AbortError')`），**worker 里的 wasm 完全不受影响**。真正能停下来的只有 `FFmpeg.terminate()`。
- Fix: abort 时调 `resetFFmpeg()` 杀 worker。三个必须同时处理的地方：
  1. 除了 `instance`，还要杀 `pending`（正在 `load()` 的实例）——否则那个 worker 会继续把 32MB core 下载完并留在内存里。
  2. 加载期间被取消时 `load` 会以 `ERROR_TERMINATED` 被拒，必须在 catch 里拦住，否则会掉进「换下一个 CDN 继续试」的正常重试逻辑；且**不能把已 terminate 的实例或已 reject 的 load Promise 缓存下来**，否则后续所有转换永久失败（用 `generation` 计数作废）。
  3. abort 监听要挂在 `ensureFFmpeg` **之前**，否则 core 加载那 1~3s 取消不了。
- Prevent: 任何「带 signal 的异步 API」都要确认它到底是取消了工作还是只取消了等待。另外 `ERROR_TERMINATED` 既不像 OOM 也不带 `code`，错误分类时必须把「是否 aborted」放在最前面判，否则会被误判成 `ERR_FFMPEG`。

## 2026-10-17 - createImageBitmap 的 resize 选项会被静默忽略（src/engines/imageEngine.ts）

- Symptom: 用 `createImageBitmap(src, { resizeWidth, resizeHeight })` 缩放，不报错，但输出尺寸完全没变。
- Cause: Safari 16- 及更早的实现不支持这些选项，会**静默忽略**而不是抛错。
- Fix: 拿到返回的位图后**校验 `b.width === w && b.height === h`**，不达标就 `close()` 掉并退回原来的 canvas 缩放路径。
- Prevent: 浏览器能力类选项一律「探」不「猜」——用返回值验证，而不是假设传了就生效（与 MediaRecorder 容器支持、WebGL 可用性同一思路）。

## 2026-10-17 - 加文件会重置参数面板（src/components/OptionsPanel.ts + src/App.ts）

- Symptom: e2e 里「先选输出格式/缩放参数，再加文件，再转换」——参数全部丢失，跑出默认值的结果。
- Cause: `addFiles` 结尾调 `optionsPanel.setContext()`，而 `setContext` 无条件 `this.options = defaultOptionsFor(category)`；同时 `queueConvert` 是**转换时**才从 `currentOptions` 取快照。两者叠加，先设的参数必被清掉。
- Fix（测试侧）: e2e 改成「先加文件 → 再设参数 → 再点转换」，这才是用户实际操作顺序。
- Fix（产品侧，已做）: `setContext` 只在**类别变化**时重置为默认；同类别追加/移除文件保留 `this.options`，仅当新输入让当前目标格式不可达时才回落默认格式。e2e 加了哨兵断言「追加同类别文件后已填参数不被重置」。
- Prevent: 写 UI 自动化时按真实用户顺序操作；也别默认「面板里的值 = 转换用到的值」——要看快照发生在哪一刻。

## 2026-10-17 - 整包 import crypto-js 会把所有算法都打进 bundle

- Symptom: 只用 AES-128-ECB，audioEngine chunk 却有 78 kB。
- Cause: `import CryptoJS from 'crypto-js'` 拉的是聚合入口，SHA1/2/3、RC4/TripleDES/Blowfish/Rabbit、全部 mode 与 padding、各种 format 全在里面。
- Fix: 改引子模块 `crypto-js/core` + `crypto-js/aes` + `crypto-js/enc-hex` + `crypto-js/mode-ecb` + `crypto-js/pad-nopadding`（后两个是副作用注册，会让 `CryptoJS.mode.ECB` / `CryptoJS.pad.NoPadding` 挂到同一个 core 单例上）。78.09 kB → 26.68 kB（gzip 29.85 → 9.89）。`@types/crypto-js` 有对应子模块的 `.d.ts`，类型不用自己补。
- Prevent: 用大库前先看它有没有子模块入口；只引用到的那一块。

## 2026-10-18 - 首屏骨架必须显式移除，否则命令行全绿而页面是坏的（index.html + src/App.ts）

- Symptom: 为 P2-34 加的 `#boot` 首屏骨架（`min-height:60vh` + 无限转圈 + 「正在加载转换引擎…」）在应用挂载后**永久留在真实 UI 上方**；tsc / eslint / prettier / build / e2e 全绿，没有任何一条断言失败。
- Cause: `#boot` 写在 `<div id="app">` 内部，而 `mountApp` 用的是 `root.append(...)`——append 只追加，不清空既有子节点。全项目没有任何移除 `#boot` 的代码（grep `boot` 在 `src/` 零命中）。
- Fix: 改用 `root.replaceChildren(navbarHost, container, footerHost)`，并加 e2e 断言「首屏骨架 #boot 已在挂载时移除」。
- Prevent: 任何往 `#app` 里塞静态占位的改动，都要同时写明它由谁、在哪一步移除；**挂载函数用 replaceChildren 而不是 append**。更一般地：无头断言只能证明「元素存在且能点」，证明不了「页面没有多余东西」——改首屏/挂载路径时必须看一眼截图。

## 2026-10-18 - 断言 toast 时 first() 会命中上一条还没过期的提示（scripts/e2e-smoke.mjs）

- Symptom: 新加的「跨类别文件被拒时给出切换指引」断言 FAIL，实际读到的是 `已添加 1 个文件`——而切换指引那条 toast 明明弹了。
- Cause: Toast 同时可见上限 3、每条 3.5s 自动消失，容器按插入顺序排列；`page.locator('.toast-msg').first()` 取到的是**最旧**那条仍存活的提示，不是刚触发的。前一步的 info 提示还差一点没到期。
- Fix: 用 `page.$$eval('.toast-msg', els => els.map(...))` 取全部文案，再 `some(t => /期望/.test(t))` 判定，并把整串 join 进失败详情。
- Prevent: 断言瞬时 UI（toast / tooltip / 下拉）时，先假设「屏幕上可能同时有多条」，用集合匹配而非 `first()`；或在断言前显式等旧提示过期。

## WKWebView 能力对照清单（scripts/AppShell.swift）

WKWebView 的绝大多数"宿主能力"在 macOS 上**默认没有实现**，委托方法缺失时不是报错而是静默无反应。
所以壳层改动必须整张表过一遍，而不是等用户逐个报障。每次新增网页侧交互后按此表勾验：

| 能力                            | 需要实现                                                                     | 当前                                                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `<input type=file>`             | `WKUIDelegate.webView(_:runOpenPanelFor:...)`                                | ✅                                                                                                                 |
| `alert()` / `confirm()`         | `runJavaScriptAlertPanel` / `runJavaScriptConfirmPanel`                      | ✅                                                                                                                 |
| `prompt()`                      | `runJavaScriptTextInputPanel`                                                | ❌ 未实现；**当前 `src/` 与 `index.html` 无 `prompt(` 调用点，无实际触发路径**，一旦网页里用了 prompt 必须先补这里 |
| 文件下载                        | `navigationResponse`/`navigationAction` → `.download` + `WKDownloadDelegate` | ✅（P0-4；落盘前用 `NSSavePanel` 选目录）                                                                          |
| `target=_blank` / `window.open` | `webView(_:createWebViewWith:for:...)`                                       | ❌ 无调用点，若引入外链跳转需补                                                                                    |
| 右键菜单（复制/粘贴/存储图片）  | `WKWebView.buildMenu` / UIMenu 系列                                          | ❌                                                                                                                 |
| Cmd+C / V / A / X               | `NSApp.mainMenu` 的 Edit 菜单                                                | ✅（P2-20，无 mainMenu 时全部失效）                                                                                |
| 新窗口/标签的 JS 面板关闭       | `webView(_:didClose:)` 等                                                    | ❌ 当前不开多窗口                                                                                                  |

- 已知副作用：`decideDestinationUsing` 里对同名文件走 `try? removeItem(at:)` 直接覆盖，没有覆盖确认。
- Prevent: 在 `prelaunch-checklist` 里对应一条「WKWebView 能力矩阵全绿」，发布前逐行核对；表里 ❌ 的项只要出现新的网页调用点就必须先转正。

## 2026-10-18 - COEP 会让 ffmpeg 的公网 CDN 回退静默失效（src/engines/coreSources.ts）

- Symptom: 给本地服务加 `Cross-Origin-Embedder-Policy: require-corp` 后同源一切正常，但只要 `public/vendor/mt/` 缺件、需要回退到 jsDelivr/unpkg，加载就会失败，且页面上看起来像"网络问题"。
- Cause: COEP 之下**所有跨域子资源必须带 CORP 头**。CDN 上的 `ffmpeg-core.js` 没有，浏览器直接拦掉 `ffmpeg.load()`。即：加 COEP = 失去 CDN 回退能力。
- Fix: 选 core 的逻辑按环境分岔，而不是无脑列三个源——跨域隔离时只给同源 mt（并在错误 detail 里写明「检查 vendor/mt」），非隔离时才排「同源 st → jsDelivr → unpkg」。`copy-ffmpeg-core.mjs` 对两套 core 都缺件硬失败。
- Prevent: 任何跨域隔离相关改动，都要重查所有外部资源路径；能力探测（`crossOriginIsolated + typeof SharedArrayBuffer`）之后必须留一条**不依赖环境的单测**覆盖判定本身，因为浏览器 e2e 只能跑在它自己那一侧。

## 2026-10-18 - 「加了文件」不等于「入了队」（src/App.ts + src/engines/taskQueue.ts）

- Symptom: 给 pending 行加「取消」按钮后，e2e 直接 FAIL：点了取消，行还停在「排队中」。
- Cause: 只有点「全部转换」才会 `queue.enqueue`。只加文件不点转换的条目压根不在 `TaskQueue.jobs` 里，`queue.cancel(id)` 找不到它，静默什么也不做。
- Fix: `TaskQueue.cancel` 返回 boolean；App 的 `cancelFile` 分两半——队列里有的交给队列（它会 notify 并落状态），没入队的由 App 直接写 `status='canceled'` 并 `updateRow`。
- Prevent: 给"某个状态"加操作按钮前，先确认该状态下对象到底活在哪一层（列表？队列？引擎？）。同一句"排队中"在 UI 与队列里可能指两件不同的事。

## 2026-10-18 - vitest 把 CSS 依赖 stub 掉，`?raw` 导入进来是空串（src/stylesGuard.test.ts）

- Symptom: 新写的「styles.css 无死类」守卫测试对明显没人用的 `.mobile-bar` 也判通过；同一份 CSS 用 `node -e` 跑同样的解析逻辑，能列出 105 个类。
- Cause: vitest 默认 `css: false` —— CSS 相关依赖被替换成空壳，`import css from './styles.css?raw'` 拿到空串。于是 `cssClasses` 为空数组，`expect([]).toEqual([])` 永远绿。守卫类测试最常见的失效方式不是判错，而是**输入集合为空**。
- Fix: 改用 `node:fs` 读文件（因此新增 devDep `@types/node`，tsconfig `types` 加 `"node"`）。并在独立脚本里复核 token 数=105、unused=[]，确认不是空跑。
- Prevent: 凡是"从源码解析出集合再逐项断言"的测试，先断言集合非空（`expect(list.length).toBeGreaterThan(0)`）或把数量打进失败信息。另注意两处假绿来源：① 匹配类名用 `\b<cls>\b` 会被 `console.warn` 洗白死类 `.text-btn.warn`，正则必须要求类名前不是 `.`；② 模板拼接的 `status-${...}` / `toast--${...}` 静态匹配不到，需要显式前缀白名单。

## 2026-10-18 - 用 `git checkout <file>` 撤销临时改动，把同文件的正式修改一起冲掉

- Symptom: 一次任务里对 `src/styles.css` 的 6 处删除 + 移动端 44px 段落整体消失，只能重做。
- Cause: 为了验证守卫测试会红，往 `styles.css` 末尾追加了一个假类 `.planted-dead-class`；验证完用 `git checkout src/styles.css` "撤销追加"。git 只认"整个文件相对 HEAD"，同文件里那些**尚未提交的正式修改**属于同一次回滚范围。
- Fix: 追加的内容按行截断或用 Edit 精确删除；重做了这批 CSS 改动并跑 e2e 复验。
- Prevent: 撤销自己临时加的东西，只用**范围明确且可逆**的手段（记录原文、精确删除、或先把正式修改提交再试）。`git checkout/restore <file>` 只适用于"这个文件我除了临时改动什么都没动"；不确定时先 `git stash push -- <path>` 或直接 `cp` 备份。

## 2026-10-18 - 「上限」这类数字只要出现在两个地方，就一定会分叉（formatRegistry + DropZone + Footer + content-plan）

- Symptom: 审计 P2-28 数出四方矛盾（DropZone 恒 500MB、FAQ 说移动 100MB、content-plan 说 300/100、site-spec 说 500）。把常量收敛成 `maxFileSize()` 之后仍然不够 —— 文案是**渲染时读一次**，切到图片 tab 后写的还是上一个类别的上限；窗口跨 639px 断点也不会变。
- Cause: 单一数据源只解决"定义在哪"，不解决"谁在什么时候取"。展示层如果在 mount 时把值烤成字符串，等价于又造了第二处事实。另外 500MB 本身是按"写下来好看"定的，没有对应任何内存模型（MEMFS 输入+输出、`arrayBuffer()`/`readFile()` 各一份拷贝 → 峰值 ≈ 4× 输入）。
- Fix: 上限改为 `MAX_FILE_SIZE_BY_CATEGORY`（桌面 音视频 300MB / 图片 100MB，窄屏 100MB / 50MB），文案与拒收判定都从同一处实时取；`matchMedia(NARROW_QUERY)` 注册 change 监听刷新；FAQ 按表拼字符串而不是自带数字。
- Prevent: 任何"配置型数字"进 UI 时问一句：**它随什么变？**（类别 / 断点 / 用户状态）若会变，就必须由会变的输入驱动，而不是渲染时读一次。判定逻辑拆成纯函数（`maxFileSizeFor(category, narrow)`）才能把 6 种组合全测到 —— 浏览器 e2e 永远只跑在它自己那一档。
- 同族问题：`bitrateMbps` 默认 0（=交给编码器）在 range 读数区显示成 `0Mbps`，看起来像坏掉 —— 哨兵值的含义只写在 tooltip 里不够，展示位本身要说人话（`OptionField.sentinel`）。NCM→FLAC 同格式"直通省事"则静默丢掉曲名与封面：省的是 32MB wasm 加载，丢的是用户转码的主要目的。

## 2026-10-18 - 类型断言清不掉，通常是因为没问"它在保护什么"（registry / types / dom）

- Symptom: 审计 §4.5 列出 6 处 `as unknown as` + 8 处 `as readonly string[]`，直觉是"要逐个改写成安全类型，代价不小"。
- Cause: 三类断言的成因完全不同，用一种手法对付必然白费：
  ① **多余** —— `import('./audioEngine') as unknown as Promise<Engine>`：每个引擎模块只导出 `convert`，命名空间对象结构上就满足 `Engine`，断言是当初照抄来的，删掉 `tsc` 直接过。
  ② **指向设计** —— `OptionsPanel` 里 `this.options as unknown as Record<string, unknown>` 出现 3 次：根因是 `Audio/Video/ImageTargetOptions` 写成了 **interface**。interface 没有隐式索引签名，赋给 `Record<string, unknown>` 必然报错；改成 **type 别名**后 3 处断言一起消失，只剩一个零断言的 `bag()` 出口。
  ③ **掩盖死代码** —— `h()` 里 `(el as unknown as Record<string, unknown>)[k] = v` 服务于 `on*` 函数属性，而 attrs 的类型里根本没有函数、全站 32 处事件一律走 `addEventListener`：这条分支从来没被执行过。
- Fix: ①删断言；②改 type 别名 + 收敛成单一出口；③删分支。src 里 `as unknown as` / `as any` / `as readonly string[]` 归零。
- Prevent: 看到 `as unknown as` 先问三句 —— 这个断言**必要吗**（去掉 tsc 报什么）？**根因在别处吗**（多半是上游类型形状不对）？**它覆盖的代码真的在跑吗**（可能是死路）。窄元组的 `.includes(someString)` 被拒时，写一个入参已是 `readonly string[]` 的小助手（`hasExt`），别在 8 个调用点各断言一次。

## 2026-10-18 - `iconutil -c iconset` 是反向操作，打包脚本第一次跑就硬失败（scripts/pack-mac.mjs）

- Symptom: `iconutil -c iconset foo.iconset -o AppIcon.icns` 报 `Invalid arguments, --output argument. The file extension must equal iconset.`
- Cause: `-c` 指的是**要产出的格式**：`-c icns` 是 iconset → icns；`-c iconset` 是 icns → iconset（反向），此时 `-o` 自然要求以 `.iconset` 结尾。名字里都有 iconset，凭印象写就会反。
- Fix: 改成 `iconutil -c icns <dir> -o AppIcon.icns`。
- Prevent: 打包/生成类脚本不要只在脑子里过一遍就写进 README —— 对着**临时目标**跑一次（`--dest /tmp/x.app`）就能暴露"路径不存在也照样成功"「工具用法反了」这类问题，而不会覆盖用户机器上正在用的产物。同理，写文档里的命令时先执行一次：这次发现 README 的 `/Applications/Format Convertor.app` 根本不存在，说明那 4 条命令从未被完整跑通。

## 2026-12-02 - 视频转码缺 `-f`，伪 MP4 的 e2e 看不出来（videoEngine.ts）

- Symptom: 真实 MP4 一进 ffmpeg 就失败：`Unable to find a suitable output format for 'output'`。耗时大约 1 秒，还没开始编码。
- Cause: `ffmpegRunner` 把输出写到没有扩展名的 `output`。音频参数里有 `-f`，视频转码没有。e2e 的视频样本是故意坏掉的伪 MP4，断言的是「进入 error」，所以缺复用器也算通过。
- Fix: `buildVideoArgs` 末尾加 `-f`。mp4 / webm / mov 同名，mkv 必须是 `matroska`。
- Prevent: 视频成功路径要用能被 ffmpeg 打开的短片断言 `status-done`。伪文件只能证明失败文案，证明不了转码参数组成立。

## 2026-12-02 - site-spec §6.1 的 NCM 算法是错的，照着改会把解密改回噪声

- Symptom: 规格写魔数 `NCME`、2 字节长度、标准 RC4 PRGA（KSA 之后继续 swap）。
- Cause: 早期自行推导写进了「唯一事实来源」，后来代码按 ncmdump 改对了，规格没改。
- Fix: §6.1 改成和 `ncmDecrypt.ts` 一致：魔数 `CTENFDAM`，4 字节 `keyLen`，S 盒固定后查表，密钥流周期 256。
- Prevent: NCM 布局只以 `ncmDecrypt.ts` 和黄金值测试为准。规格和代码冲突时，先看测试锁住的是哪一边。

## 2026-12-10 - `@ffmpeg/core-mt` 视频转码永久死锁，而 WAV 的 `--mt` e2e 假绿（ffmpegRunner.ts）

- Symptom: 跨域隔离（COOP/COEP）下转任何真实 MP4 都永久停在「加载转换引擎…」，但 `e2e-smoke.mjs --mt`（测的是 WAV→MP3 和伪 MP4）54/54 全绿。
- Cause: 两个叠加问题：① `@ffmpeg/core-mt@0.12.6` 写死 `PTHREAD_POOL_SIZE=32`，高核机器上不限线程时 H.264 解码器 + `libx264` 编码器总线程超过 32，Emscripten 在 `Atomics.wait` 阻塞等待新 worker 初始化而发生死锁；`libmp3lame` 是单线程编码所以 WAV 从不触发。② `audioEngine`/`videoEngine` 把已映射到 `0~0.2` 的 `loadProgress` 又乘了一次 `0.2`（落到 `0.04 < 0.2`），导致 `exec()` 死锁时 UI 徽标仍显示「加载转换引擎…」，误导排查方向以为卡在加载。
- Fix: 多线程 core 下在 `-i` 前后均注入 `-threads ≤ 4` + `-filter_threads 2`（实测 720p MP4 从死锁变为 456ms，比 ST 快 1.8×；WebM VP8 从 2421ms 降到 711ms，快 3.4×）；去掉二次 `× 0.2`；在 `e2e-smoke.mjs` 增加真实 3KB MP4 的 MP4→MP4 与 MP4→WebM 断言。
- Prevent: 多线程 WASM 回归必须跑真实视频编码（会开 pthread 的路径），纯音频单线程编码测不出线程池死锁。

## 2026-12-10 - `ffmpeg.exec()` 非零退出不抛异常 + `vp9`/`av1` 在 0.12 wasm 不可用（ffmpegRunner.ts / videoEngine.ts）

- Symptom: 720p MP4 转 WebM（默认 VP9）289ms 后报「已转换」，下载得到 888 字节损坏文件；选 AV1 必报 `Unknown encoder 'libaom-av1'`。
- Cause: ① `@ffmpeg/ffmpeg` 的 `exec()` 失败时 resolve 非零退出码（`1`）而不是 reject；原代码未检查返回值，直接 `readFile('output')` 读出残缺容器头当成功返回。② `@ffmpeg/core` 0.12.x 未编入 `libaom-av1`，且 `libvpx-vp9` 在 32-bit wasm 下 720p 即 OOM / `memory access out of bounds`；另 `libopus` 不支持 44.1kHz 采样率。
- Fix: `ffmpegRunner.ts` 显式校验 `exitCode !== 0` 并抛错，OOM/崩溃后调用 `resetFFmpeg()` 防 worker 中毒；WebM 默认改 `vp8`（`libvpx`）+ `libopus -ar 48000`；下拉矩阵移除 `vp9`/`av1`。
- Prevent: 任何外部进程/wasm 执行器都必须检查退出码；新增编码器前先用真实短片在浏览器 wasm 里跑出 `ret === 0` 再放进 UI 下拉。

## 2026-12-10 - `ffmpegRunner` 在 `ensureFFmpeg` 后提前摘除 `onAbort`（ffmpegRunner.ts）

- Symptom: 读码发现 `try { ffmpeg = await ensureFFmpeg(...) } finally { if (!signal?.aborted) signal?.removeEventListener('abort', onAbort); }` 会在加载成功后立即移除 abort 监听，导致进入 `exec()` 后取消不会触发 `resetFFmpeg()`。
- Cause: 把原本只想在“加载失败时清理监听”的逻辑写进了无条件执行的 `finally`。
- Fix: 改为仅在 `catch` 与已 `aborted` 分支摘除监听，正常路径保持到外层 `finally` 再清理。
- Prevent: 跨多阶段生效的事件监听，切勿在内层成功路径的 `finally` 里提前摘除。

## 2026-12-10 - 静态托管差异：Vercel 不认 `_headers`，Cloudflare Pages 单文件限 25 MiB（vercel.json / deploy-guide.md）

- Symptom: `docs/deploy-guide.md` 原写「Vercel 同时识别 `public/_headers`，无需 `vercel.json`」且推荐把含 31MB wasm 的 `dist/` 直接推 Cloudflare Pages。
- Cause: 凭经验把 Netlify/CF 规则套到 Vercel，且未核对 Cloudflare Pages 25 MiB 单文件上限。
- Fix: 仓库根目录补 `vercel.json`（配 COOP/COEP、安全头、`/vendor/*` 1 年 `immutable` + `CORP`、`.wasm` MIME），并把 `/vendor/` 改为带版本号子目录防缓存锁死；同步修正 `docs/deploy-guide.md`。
- Prevent: 托管平台限制（单文件体积、响应头配置格式、流量配额）必须按官方文档逐条核验。
