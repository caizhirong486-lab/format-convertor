// ─────────────────────────────────────────────────────────────
// macOS App 打包（审计 §4「4 条手工命令容易漏步」的收口）
//   build → 建 bundle → 生成图标 → 拷 web 与 server.py → 编译 Swift → ad-hoc 签名
// 产物默认落在 ~/Applications（不需要管理员权限）。README 过去写的 /Applications
// 其实并不存在 —— 那是三处路径口径不一致的其中一处，现在只有这一个来源。
// 对外分发还需要 Developer ID 签名 + 公证，脚本末尾给出命令但不执行。
// ─────────────────────────────────────────────────────────────
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};

const APP_NAME = 'Format Convertor.app';
const ICON_SRC = join(ROOT, 'assets', 'macOS_application_icon__flat_m_2026-10-17T08-53-44.png');
const DEST = resolve(opt('dest', join(homedir(), 'Applications', APP_NAME)));
const CONTENTS = join(DEST, 'Contents');

function run(cmd, args) {
  process.stdout.write(`  $ ${cmd} ${args.join(' ')}\n`);
  execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
}
function step(msg) {
  process.stdout.write(`\n${msg}\n`);
}

if (process.platform !== 'darwin') {
  console.error('pack:mac 只能在 macOS 上运行（依赖 swiftc / sips / iconutil / codesign）');
  process.exit(1);
}

if (!flag('skip-build')) {
  step('1/6 构建前端（prebuild 会把两套 ffmpeg core 拷进 public/vendor）');
  run('npm', ['run', 'build']);
} else if (!existsSync(join(ROOT, 'dist', 'index.html'))) {
  console.error('--skip-build 但 dist/index.html 不存在，请先 npm run build');
  process.exit(1);
}

step(`2/6 准备 bundle：${DEST}`);
mkdirSync(join(CONTENTS, 'Resources'), { recursive: true });
mkdirSync(join(CONTENTS, 'MacOS'), { recursive: true });
writeFileSync(
  join(CONTENTS, 'Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleDisplayName</key>
\t<string>全能格式转换</string>
\t<key>CFBundleExecutable</key>
\t<string>FormatConvertor</string>
\t<key>CFBundleIconFile</key>
\t<string>AppIcon</string>
\t<key>CFBundleIdentifier</key>
\t<string>app.local-web.formatconvertor</string>
\t<key>CFBundleName</key>
\t<string>全能格式转换</string>
\t<key>CFBundlePackageType</key>
\t<string>APPL</string>
\t<key>CFBundleShortVersionString</key>
\t<string>${PKG.version}</string>
\t<key>CFBundleVersion</key>
\t<string>${PKG.version}</string>
\t<key>LSMinimumSystemVersion</key>
\t<string>12.0</string>
\t<key>NSHighResolutionCapable</key>
\t<true/>
\t<key>NSAppTransportSecurity</key>
\t<dict>
\t\t<key>NSAllowsLocalNetworking</key>
\t\t<true/>
\t\t<key>NSAllowsArbitraryLoads</key>
\t\t<false/>
\t</dict>
</dict>
</plist>
`
);

step('3/6 生成图标（PNG → iconset → icns）');
const icns = join(CONTENTS, 'Resources', 'AppIcon.icns');
if (!existsSync(ICON_SRC)) {
  console.warn(`  跳过：找不到图标源文件 ${ICON_SRC}`);
} else {
  const set = join(ROOT, '.pack-mac-icon.iconset');
  rmSync(set, { recursive: true, force: true });
  mkdirSync(set, { recursive: true });
  // iconutil 要的十张图：文件名决定用途，像素边长决定尺寸
  const slots = [
    ['icon_16x16.png', 16],
    ['icon_16x16@2x.png', 32],
    ['icon_32x32.png', 32],
    ['icon_32x32@2x.png', 64],
    ['icon_128x128.png', 128],
    ['icon_128x128@2x.png', 256],
    ['icon_256x256.png', 256],
    ['icon_256x256@2x.png', 512],
    ['icon_512x512.png', 512],
    ['icon_512x512@2x.png', 1024],
  ];
  for (const [name, px] of slots) {
    run('sips', ['-z', String(px), String(px), ICON_SRC, '--out', join(set, name)]);
  }
  // -c icns 才是 iconset → icns；-c iconset 是反向（icns → iconset）
  run('iconutil', ['-c', 'icns', set, '-o', icns]);
  rmSync(set, { recursive: true, force: true });
}

step('4/6 拷网页产物与服务脚本');
run('rsync', [
  '-a',
  '--delete',
  join(ROOT, 'dist') + '/',
  join(CONTENTS, 'Resources', 'web') + '/',
]);
cpSync(join(ROOT, 'scripts', 'server.py'), join(CONTENTS, 'Resources', 'server.py'));

step('5/6 编译 Swift 壳');
const triple = `${process.arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macosx12.0`;
const bin = join(CONTENTS, 'MacOS', 'FormatConvertor');
run('swiftc', ['-O', '-target', triple, 'scripts/AppShell.swift', '-o', bin]);

step('6/6 ad-hoc 签名（本机自用够用；对外分发见下方说明）');
run('codesign', ['--force', '--sign', '-', bin]);
run('codesign', ['--force', '--deep', '--sign', '-', DEST]);

// _CodeSignature 由 codesign 自己写进 Contents，不算「脚本之外的遗留物」
const KNOWN = ['Info.plist', 'MacOS', 'Resources', '_CodeSignature'];
const extra = readdirSync(CONTENTS).filter((n) => !KNOWN.includes(n));
process.stdout.write(`
✅ 已打包：${DEST}
   web/index.html ${existsSync(join(CONTENTS, 'Resources', 'web', 'index.html')) ? 'ok' : '缺失'}
   ·  server.py ${existsSync(join(CONTENTS, 'Resources', 'server.py')) ? 'ok' : '缺失'}
   ·  AppIcon.icns ${existsSync(icns) ? 'ok' : '缺失'}
   ·  FormatConvertor（${triple}）
${extra.length ? `   ⚠️ Contents 下有本脚本之外的条目：${extra.join(', ')}\n` : ''}
本机直接跑：open "${DEST}"

── 分发给别人时，上面两条 ad-hoc 签名不够 ──────────────────────
1) 用 Developer ID Application 证书签，并开 Hardened Runtime（公证的前置条件）：
     codesign --force --deep --options runtime --sign "Developer ID Application: <团队>" "${DEST}"
2) 压成 zip/dmg 后提交公证并装订：
     xcrun notarytool submit app.zip --apple-id <id> --team-id <team> --password <app-password> --wait
     xcrun stapler staple "${DEST}"
3) 未签名/未公证的 .app 经浏览器下载后会被 Gatekeeper 拦（"身份不明的开发者"）。
   只在本机自用时保持 ad-hoc 即可，不必把 1)2) 当必做项。
`);
