import Cocoa
import WebKit

// 全能格式转换 · 本地应用壳（local-web app）
// 启动：在随机端口起 python3 scripts/server.py 服务内嵌 web 目录 → WKWebView 加载
// 退出：服务进程跟着 stdin 管道 EOF 自行退出（App 被 SIGKILL/崩溃也一样），
//       terminate 时再显式 kill 一次做双保险

class AppDelegate: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var serverProcess: Process?
    /** 必须持有：写端一关，服务侧就读到 EOF 并自杀。释放它等于提前杀服务 */
    var serverStdin: Pipe?
    var readinessSession: URLSession?
    var port: Int = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMainMenu()      // 必须在窗口之前：否则 Cmd+C/V/A/X 等标准编辑快捷键全部失效
        buildWindow()
        startServer()
        loadPage()
    }

    // MARK: - 主菜单
    // NSApplication 不会自动生成 Edit 菜单，缺失时 Cmd+C/Cmd+V/Cmd+A/Cmd+X 全部无响应，
    // 因此必须手工构造最小主菜单，并用标准 selector 让 WKWebView 的响应链自行处理。
    func buildMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 全能格式转换",
                        action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
                        keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "隐藏", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "退出 全能格式转换",
                        action: #selector(NSApplication.terminate(_:)),
                        keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        NSApp.mainMenu = mainMenu
    }

    // MARK: - 窗口
    func buildWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1180, height: 820)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "全能格式转换"
        window.center()
        window.setFrameAutosaveName("FormatConvertorMainWindow")

        let config = WKWebViewConfiguration()
        webView = WKWebView(frame: rect, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self          // 必须：否则 <input type="file"> 点了没反应
        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // MARK: - 本地服务
    func webRoot() -> String {
        // Contents/Resources/web
        if let res = Bundle.main.resourcePath {
            let p = (res as NSString).appendingPathComponent("web")
            if FileManager.default.fileExists(atPath: p) { return p }
        }
        // 开发态回退：当前工作目录下的 dist
        return (FileManager.default.currentDirectoryPath as NSString).appendingPathComponent("dist")
    }

    func startServer() {
        // 不需要「清理上次遗留服务」：App 无论怎么死，服务都会在 stdin EOF 时自己退出
        port = findFreePort()
        let proc = Process()
        let py = pickPython()
        let script = serverScript()
        let root = webRoot()
        let arguments = [script, String(port), root, "--watch-stdin"]
        proc.executableURL = URL(fileURLWithPath: py)
        proc.arguments = arguments
        // 代理会拦截本地端口，服务进程内清掉代理变量（浏览器侧另由 WebView 直连，不受系统代理影响）
        var env = ProcessInfo.processInfo.environment
        env["HTTP_PROXY"] = nil
        env["HTTPS_PROXY"] = nil
        env["http_proxy"] = nil
        env["https_proxy"] = nil
        env["ALL_PROXY"] = nil
        env["all_proxy"] = nil
        proc.environment = env

        // 服务生命周期靠这根管道：App 退出（含 SIGKILL 与崩溃）时内核关闭写端，
        // server.py 读到 EOF 即自杀。取代原先的「App PID 探测 + ppid 变化 + 心跳超时」
        // 三重轮询兜底（审计 §3.1 方案 A）。
        let stdinPipe = Pipe()
        proc.standardInput = stdinPipe
        self.serverStdin = stdinPipe

        // 日志落盘，便于排查服务生命周期
        let logPath = logFile()
        FileManager.default.createFile(atPath: logPath, contents: nil)
        if let fh = FileHandle(forWritingAtPath: logPath) {
            proc.standardOutput = fh
            proc.standardError = fh
        }
        do {
            try proc.run()
            serverProcess = proc
            NSLog("[FC] 服务已启动 pid=\(proc.processIdentifier) port=\(port) root=\(root)")
        } catch {
            NSLog("[FC] 服务启动失败: \(error)")
            serverStdin = nil
            showError("无法启动本地服务：\(error.localizedDescription)")
        }
    }

    /// 服务日志路径
    func logFile() -> String {
        return "/tmp/format-convertor-server.log"
    }

    /// server.py 路径：优先 App 内嵌，回退项目源码
    func serverScript() -> String {
        if let res = Bundle.main.resourcePath {
            let p = (res as NSString).appendingPathComponent("server.py")
            if FileManager.default.fileExists(atPath: p) { return p }
        }
        return (FileManager.default.currentDirectoryPath as NSString).appendingPathComponent("scripts/server.py")
    }

    func pickPython() -> String {
        let candidates = [
            "/usr/bin/python3",
            "/opt/homebrew/bin/python3",
            "/usr/local/bin/python3",
        ]
        for c in candidates where FileManager.default.isExecutableFile(atPath: c) {
            return c
        }
        return "/usr/bin/python3"
    }

    /// 依次尝试候选端口，返回第一个可绑定的（用 Darwin.bind 避免与 Swift 实例方法冲突）
    func findFreePort() -> Int {
        for candidate in [8731, 8732, 8733, 8734, 8735] {
            let sock = Darwin.socket(AF_INET, SOCK_STREAM, 0)
            guard sock >= 0 else { continue }
            var addr = sockaddr_in()
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_port = UInt16(candidate).bigEndian
            addr.sin_addr.s_addr = INADDR_ANY
            let bound = withUnsafePointer(to: &addr) { ptr -> Bool in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { p in
                    Darwin.bind(sock, p, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0
                }
            }
            Darwin.close(sock)
            if bound { return candidate }
        }
        return 8731
    }

    func loadPage() {
        guard serverProcess != nil else { return }
        let url = URL(string: "http://127.0.0.1:\(port)/")!
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [:]
        configuration.timeoutIntervalForRequest = 0.2
        let session = URLSession(configuration: configuration)
        readinessSession = session
        pollForServer(url, deadline: Date().addingTimeInterval(10), session: session)
    }

    func pollForServer(_ url: URL, deadline: Date, session: URLSession) {
        var probe = URLRequest(
            url: url,
            cachePolicy: .reloadIgnoringLocalAndRemoteCacheData,
            timeoutInterval: 0.2
        )
        probe.httpMethod = "HEAD"
        session.dataTask(with: probe) { [weak self] _, response, _ in
            guard let self = self else { return }
            if let http = response as? HTTPURLResponse, (200..<400).contains(http.statusCode) {
                session.finishTasksAndInvalidate()
                DispatchQueue.main.async { [weak self] in
                    guard let self = self, self.readinessSession === session else { return }
                    self.readinessSession = nil
                    let request = URLRequest(
                        url: url,
                        cachePolicy: .reloadIgnoringLocalAndRemoteCacheData,
                        timeoutInterval: 30
                    )
                    self.webView.load(request)
                }
                return
            }

            guard Date() < deadline else {
                session.invalidateAndCancel()
                DispatchQueue.main.async { [weak self] in
                    guard let self = self, self.readinessSession === session else { return }
                    self.readinessSession = nil
                    self.showError("本地服务在 10 秒内未就绪，请退出后重试。服务日志：\(self.logFile())")
                }
                return
            }

            DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 0.2) { [weak self] in
                self?.pollForServer(url, deadline: deadline, session: session)
            }
        }.resume()
    }

    func showError(_ msg: String) {
        let alert = NSAlert()
        alert.messageText = "启动失败"
        alert.informativeText = msg
        alert.runModal()
    }

    // MARK: - 退出清理
    func applicationWillTerminate(_ notification: Notification) {
        stopServer()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true   // 关窗即退出 → 触发清理
    }

    /// 同步强杀：SIGKILL 保证 python http.server 必死（无状态进程，强杀安全）。
    /// 正常情况下服务会先一步随 stdin EOF 退出，这里是优雅退出路径的双保险。
    func stopServer() {
        readinessSession?.invalidateAndCancel()
        readinessSession = nil
        // 先关写端：服务读到 EOF 就自己走了，不必等信号
        serverStdin?.fileHandleForWriting.closeFile()
        serverStdin = nil
        if let p = serverProcess {
            let pid = p.processIdentifier
            NSLog("[FC] 停止服务 pid=\(pid)")
            if p.isRunning {
                p.terminate()                 // 先礼貌 SIGTERM
                usleep(200_000)               // 200ms
                if p.isRunning {
                    kill(pid, SIGKILL)        // 兜底强杀
                    NSLog("[FC] 强杀 pid=\(pid)")
                }
            }
            serverProcess = nil
        }
    }
}

// MARK: - WKUIDelegate
// macOS 的 WKWebView 不会自带文件选择框：网页里 <input type="file"> 触发时
// 必须在这里用 NSOpenPanel 接管，否则「点击选择文件」毫无反应。
extension AppDelegate: WKUIDelegate {
    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.prompt = "选择"
        panel.message = "选择要转换的文件（可多选）"
        // 不做类型过滤：HEIC / MKV 等格式在部分系统上无对应 UTType，过滤会误伤
        panel.begin { resp in
            completionHandler(resp == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = "全能格式转换"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "全能格式转换"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }
}

// MARK: - 下载（WKDownload）
// macOS WKWebView 里 <a download> + Blob URL 不会自动落盘，必须接管：
// 否则点「下载」按钮完全静默（与文件选择框是同构的 WKUIDelegate/WKNavigationDelegate 缺口）。
extension AppDelegate: WKDownloadDelegate {
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.canCreateDirectories = true
        panel.isExtensionHidden = false
        // 默认落到「下载」目录
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        let resp = panel.runModal()
        guard resp == .OK, let url = panel.url else {
            completionHandler(nil)
            return
        }
        // 目标文件已存在时先删除，否则 WKDownload 会失败
        try? FileManager.default.removeItem(at: url)
        completionHandler(url)
    }

    func downloadDidFinish(_ download: WKDownload) {
        NSLog("[FC] 下载完成")
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        NSLog("[FC] 下载失败: \(error.localizedDescription)")
        DispatchQueue.main.async { [weak self] in
            self?.showError("下载失败：\(error.localizedDescription)")
        }
    }
}

extension AppDelegate: WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        NSLog("[FC] 加载失败: \(error.localizedDescription)")
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        NSLog("[FC] 预加载失败: \(error.localizedDescription)")
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
