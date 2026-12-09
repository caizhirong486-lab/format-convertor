// ─────────────────────────────────────────────────────────────
// 页脚 Footer：隐私声明 + 支持格式 + FAQ（content-plan §4 / §3.4）
// 文案逐字来自 content-plan.md，不得改写
// ─────────────────────────────────────────────────────────────
import { h } from '../utils/dom';
import { formatSize } from '../utils/download';
import { MAX_FILE_SIZE_BY_CATEGORY, totalFormatCount } from '../engines/formatRegistry';
import type { Category } from '../types';

const CATEGORY_CN: Record<Category, string> = { audio: '音频', video: '视频', image: '图片' };

/** 上限只在 formatRegistry 里定义一次，FAQ 文案按类别拼出来，避免第二处数字 */
function capLine(which: 'desktop' | 'mobile'): string {
  return (Object.keys(CATEGORY_CN) as Category[])
    .map((c) => `${CATEGORY_CN[c]} ${formatSize(MAX_FILE_SIZE_BY_CATEGORY[c][which])}`)
    .join('、');
}

const FAQ_ITEMS: [string, string][] = [
  [
    '转换需要上传文件到服务器吗？',
    '不需要。所有转换都在你的浏览器本地完成，文件不会离开你的设备。',
  ],
  [
    '支持哪些音频格式互转？',
    '支持 MP3、WAV、FLAC、M4A、AAC、OGG、OPUS 等常见格式互转，可调比特率、采样率与音量增益。',
  ],
  ['HEIC 图片打不开怎么办？', '用本站转为 JPG 或 PNG 即可在任意设备查看。'],
  ['一次可以转换多个文件吗？', '可以，拖入多个文件后批量转换，支持打包 ZIP 下载。'],
  ['转换后文件会变模糊吗？', '选择较高比特率/分辨率可保留更好质量，文件也会更大，可按需取舍。'],
  [
    '支持手机使用吗？',
    `支持，移动端单个文件上限为 ${capLine('mobile')}；桌面端 ${capLine('desktop')}。`,
  ],
  // 审计 §5.2：性能天花板必须事先讲清楚，否则用户把"慢"理解成"卡死"直接关页面
  [
    '转换要多久？',
    '音频与图片通常几秒到几十秒。视频用的是浏览器内的 WebAssembly 转码，比装在本机的转换软件慢，' +
      '一段 1080p 素材可能要等几分钟；文件越大耗时越久。转换中会显示进度与预计剩余时间，' +
      '刷新或关闭页面会中断当前任务。建议先用一小段视频试一次，再决定批量处理。',
  ],
];

const REPO_URL = 'https://github.com/caizhirong486-lab/format-convertor';

export function renderFooter(container: HTMLElement): void {
  const formats = [
    'MP3',
    'WAV',
    'FLAC',
    'M4A',
    'AAC',
    'OGG',
    'OPUS',
    'HEIC',
    'JPG',
    'PNG',
    'WEBP',
    'MP4',
    'MOV',
    'MKV',
    'AVI',
  ];

  const privacy = h('div', { class: 'privacy' }, [
    h('strong', { text: '隐私说明：' }),
    '本工具为纯浏览器本地应用，所有文件处理均在你的设备上完成，不上传、不存储、不收集任何文件内容。无登录、无追踪、可放心使用。',
  ]);

  const fmtLine = h('div', { class: 'footer-formats' }, [
    '支持格式：',
    ...formats.map((f) => h('span', { class: 'fmt', text: `.${f}` })),
    h('span', { text: ` 等 ${totalFormatCount()} 种格式，转换全部在本地完成` }),
  ]);

  const faq = h('div', { class: 'faq' }, [
    h('h2', { text: '常见问题' }),
    ...FAQ_ITEMS.map(([q, a]) =>
      h('div', { class: 'faq-item' }, [
        h('div', { class: 'faq-q', text: q }),
        h('div', { class: 'faq-a', text: a }),
      ])
    ),
  ]);

  const license = h('div', { class: 'footer-license' }, [
    '本项目基于 ',
    h('a', {
      class: 'footer-link',
      href: `${REPO_URL}/blob/main/LICENSE`,
      target: '_blank',
      rel: 'noopener noreferrer',
      text: 'GPL-2.0-or-later',
    }),
    ' 开源协议发布（含 FFmpeg / libx264 与 libheif）· ',
    h('a', {
      class: 'footer-link',
      href: REPO_URL,
      target: '_blank',
      rel: 'noopener noreferrer',
      text: '查看完整源码（GitHub）',
    }),
  ]);

  const inner = h('div', { class: 'footer-inner' }, [privacy, fmtLine, faq, license]);
  const footer = h('footer', { class: 'footer' }, [inner]);
  container.appendChild(footer);
}
