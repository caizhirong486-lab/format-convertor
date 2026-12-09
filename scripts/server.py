#!/usr/bin/env python3
"""
全能格式转换 · 本地静态服务

除提供静态文件外，支持 `--watch-stdin`：App 壳把管道写端握在手里，父进程一旦退出
（**包括 SIGKILL 与崩溃**）内核就关闭写端，这里读到 EOF 立即自杀 —— 保证绝不残留
端口/进程。零轮询、零临时文件、零 PID 复用风险（审计 §3.1 方案 A）。
"""
import hashlib
import os
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


def stdin_watch():
    """阻塞读父进程管道；EOF 即父进程已死。父进程从不写数据，读到的直接丢弃。"""
    try:
        while sys.stdin.buffer.read(1):
            pass
    except Exception:
        pass
    sys.stderr.write("[FC] 父进程已退出（stdin EOF），服务退出\n")
    sys.stderr.flush()
    os._exit(0)


IMMUTABLE_EXTENSIONS = (
    ".wasm", ".js", ".mjs", ".css", ".woff", ".woff2", ".ttf", ".otf",
    ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".avif", ".ico", ".json",
)

IMMUTABLE_CONTROL = "public, max-age=31536000, immutable"
NO_CACHE_CONTROL = "no-cache"


class CachedHandler(SimpleHTTPRequestHandler):
    """带缓存语义的静态处理器。

    - index.html 等入口：no-cache，保证发版后立刻生效
    - 带 hash 的 assets 与不易变资源：public, max-age=31536000, immutable
      （避免每次刷新都从磁盘重传 32MB 的 ffmpeg-core.wasm）
    - 同时提供 ETag/Last-Modified，命中条件请求时返回 304，不回传正文
    """

    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        "": "application/octet-stream",
        ".wasm": "application/wasm",
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".json": "application/json",
        ".svg": "image/svg+xml",
    }

    def send_header(self, keyword, value):
        if keyword.lower() == "cache-control":
            # 只接受第一份 Cache-Control，避免基类默认头覆盖策略
            if any(h.lower().startswith(b"cache-control") for h in self._headers_buffer):
                return
        super().send_header(keyword, value)

    def send_response(self, code, message=None):
        super().send_response(code, message)
        # 跨域隔离：让页面 self.crossOriginIsolated 为 true，@ffmpeg/core-mt 才能
        # 用 SharedArrayBuffer 起多线程转码（审计 §2.3）。本地路径加这两个头零成本。
        # 代价：COEP require-corp 会拦掉所有没有 CORP 头的跨域子资源 —— 本站资源
        # 全部同源，因此只有 ffmpeg CDN 回退会失效（loader 在隔离下已不走回退）。
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        # 错误页/重定向/目录列表等不走 send_head 的分支，绝不能被强缓存
        if not (200 <= code < 300 or code == 304):
            self.send_header("Cache-Control", "no-store")

    def cache_policy(self, path_fs: str) -> str:
        lowered = path_fs.lower()
        if lowered.endswith(".html") or lowered.endswith("/"):
            return NO_CACHE_CONTROL
        if "/assets/" in lowered.replace(os.sep, "/"):
            return IMMUTABLE_CONTROL
        if lowered.endswith(IMMUTABLE_EXTENSIONS):
            return IMMUTABLE_CONTROL
        return NO_CACHE_CONTROL

    def send_conditional_headers(self, etag: str, last_modified: str, policy: str):
        self.send_response(304)
        self.send_header("ETag", etag)
        self.send_header("Last-Modified", last_modified)
        self.send_header("Cache-Control", policy)
        self.end_headers()

    def translate_path(self, path):
        """目录请求解析为该目录下的 index.html（基类仅用于目录列表）。"""
        resolved = super().translate_path(path)
        if os.path.isdir(resolved):
            return os.path.join(resolved, "index.html")
        return resolved

    def send_head(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            self.send_error(404, "File not found")
            return None
        try:
            st = os.stat(path)
        except OSError:
            self.send_error(404, "File not found")
            return None

        policy = self.cache_policy(path)
        etag = '"%s-%s"' % (
            hashlib.sha1(("%d-%d" % (st.st_mtime_ns, st.st_size)).encode()).hexdigest()[:16],
            st.st_size,
        )
        last_modified = self.date_time_string(int(st.st_mtime))

        if self.headers.get("If-None-Match") == etag:
            self.send_conditional_headers(etag, last_modified, policy)
            return None
        if self.headers.get("If-Modified-Since") == last_modified:
            self.send_conditional_headers(etag, last_modified, policy)
            return None

        try:
            body = open(path, "rb")
        except OSError:
            self.send_error(404, "File not found")
            return None

        try:
            self.send_response(200)
            self.send_header("Content-Type", self.guess_type(path))
            self.send_header("Content-Length", str(st.st_size))
            self.send_header("ETag", etag)
            self.send_header("Last-Modified", last_modified)
            self.send_header("Cache-Control", policy)
            self.end_headers()
        except OSError:
            body.close()
            raise
        return body

    def log_message(self, fmt, *args):
        # 这里曾经整个静音，代价是：App 里 WKWebView 到底有没有真的取到页面，
        # 现场日志里一行都看不出来（pitfall「把子进程输出重定向到有人读的文件」）。
        # 每次启动 AppShell 都会截断日志文件，所以量是有界的。
        sys.stderr.write((fmt % args) + "\n")


def main():
    positional = [a for a in sys.argv[1:] if not a.startswith("--")]
    watch_stdin = "--watch-stdin" in sys.argv
    port = int(positional[0]) if len(positional) > 0 else 8731
    root = positional[1] if len(positional) > 1 else "."
    # 必须规范化为绝对路径：SimpleHTTPRequestHandler 把 directory 与请求路径拼接后
    # 相对当前工作目录解析，而下面又有 os.chdir(root)，相对目录会被解析成 root/root。
    if not os.path.isdir(root):
        sys.stderr.write(f"[FC] 目录不存在，回退当前目录: {root}\n")
        root = os.getcwd()
    root = os.path.realpath(root)
    os.chdir(root)

    if watch_stdin:
        threading.Thread(target=stdin_watch, daemon=True).start()

    handler = partial(CachedHandler, directory=root)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), handler)
    httpd.daemon_threads = True
    sys.stderr.write(f"[FC] serving {root} at http://127.0.0.1:{port}\n")
    sys.stderr.flush()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
