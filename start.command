#!/bin/bash
# 全能格式转换 · 本地启动器（macOS 双击运行）
#
# 行为约定：
#   1) 服务在本窗口前台运行 —— 关闭窗口 / Ctrl+C 即终止服务，不留后台进程。
#   2) 不再无差别 kill 端口占用者：只杀本脚本自己启动的 server.py，
#      端口被 vite preview 等其他进程占用时自动换端口并提示。
#   3) Chrome 已运行时 `open --args` 传参会被丢弃（macOS 行为），
#      故直接启动 Chrome 二进制并配合独立 --user-data-dir 保证参数生效；
#      实测 Chrome 对 127.0.0.1 默认直连，不受系统代理影响。
set -u
cd "$(dirname "$0")" || exit 1

SERVER_PID=""
CHROME_PROFILE=""
START_PORT="${FC_PORT:-4173}"
PORT_RANGE=8
LOG="/tmp/fc-server-$(id -u).log"
PY="$(command -v python3 || echo /usr/bin/python3)"

cleanup() {
  trap - INT TERM HUP EXIT
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      kill -0 "$SERVER_PID" 2>/dev/null || break
      sleep 0.2
    done
    kill -0 "$SERVER_PID" 2>/dev/null && kill -9 "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null
  fi
  if [ -n "$CHROME_PROFILE" ]; then
    rm -rf "$CHROME_PROFILE"
  fi
  echo "服务已停止。"
}
trap 'cleanup' INT TERM HUP EXIT

# 只识别「本脚本启动的 server.py」：命令行必须含 scripts/server.py 与端口
is_our_server() {
  local pid="$1" port="$2" args
  [ -n "$pid" ] || return 1
  args="$(/bin/ps -p "$pid" -o args= 2>/dev/null)"
  [ -n "$args" ] || return 1
  case "$args" in
    *scripts/server.py*"$port"*) return 0 ;;
    *) return 1 ;;
  esac
}

listeners() {
  lsof -nP -ti "tcp:$1" 2>/dev/null || true
}

port_in_use() {
  [ -n "$(listeners "$1")" ]
}

pick_port() {
  local p="$START_PORT" i pid
  for ((i = 0; i < PORT_RANGE; i++)); do
    p=$((START_PORT + i))
    if ! port_in_use "$p"; then
      PORT="$p"
      return 0
    fi
    # 端口被占用：只清理本脚本遗留的同端口服务，其余一律不动（避免误杀 vite preview）
    for pid in $(listeners "$p"); do
      if is_our_server "$pid" "$p"; then
        echo "发现上次遗留的本服务进程 pid=$pid（端口 $p），正在清理..."
        kill "$pid" 2>/dev/null
        sleep 0.4
        kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null
        sleep 0.3
        if ! port_in_use "$p"; then
          PORT="$p"
          return 0
        fi
      fi
    done
    echo "端口 $p 被其他进程占用（可能是 vite preview），跳过。"
  done
  return 1
}

if ! pick_port; then
  echo "错误：$START_PORT ~ $((START_PORT + PORT_RANGE - 1)) 端口都被占用，请先关闭占用进程。"
  exit 1
fi

if [ ! -d "dist" ]; then
  echo "错误：找不到 dist 目录，请先运行 npm run build。"
  exit 1
fi

echo "启动本地服务 http://127.0.0.1:$PORT/ ...（日志：${LOG}）"
# 后台运行，但脚本 wait 在下面 —— 窗口关闭时 SIGHUP/EXIT trap 会终止它。
# 不传 --watch-stdin：那条机制是给 App 壳用的（它的父进程会直接消失），
# 这里的 stdin 是终端，读了反而会吞掉用户按键。
"$PY" scripts/server.py "$PORT" "dist" >>"$LOG" 2>&1 &
SERVER_PID=$!

# 等服务就绪（最多 10 秒），避免浏览器打开时页面还没起来
ready=0
for _ in $(seq 1 50); do
  if curl -s -o /dev/null --noproxy '*' --max-time 1 "http://127.0.0.1:$PORT/index.html"; then
    ready=1
    break
  fi
  kill -0 "$SERVER_PID" 2>/dev/null || break
  sleep 0.2
done

if [ "$ready" != "1" ]; then
  echo "错误：本地服务启动失败，请查看日志：$LOG"
  exit 1
fi

echo "服务已就绪：http://127.0.0.1:$PORT/"

CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
EDGE_BIN="/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"

if [ -x "$CHROME_BIN" ]; then
  CHROME_PROFILE="$(mktemp -d /tmp/fc-chrome-profile.XXXXXX)"
  echo "用独立配置启动 Chrome（绕过系统代理直连 127.0.0.1）..."
  env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY -u all_proxy \
    "$CHROME_BIN" \
    --user-data-dir="$CHROME_PROFILE" \
    --proxy-bypass-list="127.0.0.1;localhost" \
    --no-first-run --no-default-browser-check \
    "http://127.0.0.1:$PORT/" >/dev/null 2>&1 &
elif [ -x "$EDGE_BIN" ]; then
  CHROME_PROFILE="$(mktemp -d /tmp/fc-edge-profile.XXXXXX)"
  echo "用独立配置启动 Edge（绕过系统代理直连 127.0.0.1）..."
  env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY -u all_proxy \
    "$EDGE_BIN" \
    --user-data-dir="$CHROME_PROFILE" \
    --proxy-bypass-list="127.0.0.1;localhost" \
    --no-first-run --no-default-browser-check \
    "http://127.0.0.1:$PORT/" >/dev/null 2>&1 &
else
  open "http://127.0.0.1:$PORT/"
  echo "已用默认浏览器打开；若页面异常，请检查系统代理设置。"
fi

echo
echo "服务正在本窗口前台运行。"
echo "关闭本窗口或按 Ctrl+C 即停止服务（浏览器窗口不受影响）。"

# 前台等待：脚本随窗口关闭而结束，trap 会终止服务
wait "$SERVER_PID"
