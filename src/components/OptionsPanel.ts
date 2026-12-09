// ─────────────────────────────────────────────────────────────
// 参数面板 OptionsPanel（design-spec §5.4）
//  - 输出格式 select（含「同格式重编码」候选：MP3→MP3 改码率、MP4→MP4 压体积）
//  - 字段按 formatRegistry schema 动态渲染（select/number/range/checkbox/toggle）
//  - 格式切换后字段回到默认值
//  - tooltip（title 兜底）+ warning 提示条 + aria-describedby
// ─────────────────────────────────────────────────────────────
import type { Category, TargetOptions } from '../types';
import {
  OptionField,
  audioFieldsFor,
  canConvertTo,
  FORMAT_INFO,
  imageFieldsFor,
  outputFormatsFor,
  rangeLabel,
  videoFieldsFor,
  CODEC_DEFAULT,
  CODEC_CONTAINER,
} from '../engines/formatRegistry';
import { h, icon } from '../utils/dom';

export interface OptionsPanelHandlers {
  onChange: (options: TargetOptions) => void;
}

type FieldValue = string | number | boolean;

export class OptionsPanel {
  private container: HTMLElement;
  private handlers: OptionsPanelHandlers;
  private category: Category = 'audio';
  private inputExts: string[] = [];
  private options: TargetOptions;
  private formEl: HTMLElement | null = null;
  private warningEl: HTMLElement | null = null;

  constructor(container: HTMLElement, options: TargetOptions, handlers: OptionsPanelHandlers) {
    this.container = container;
    this.handlers = handlers;
    this.options = options;
  }

  /** 类别或输入集合变化时刷新面板 */
  setContext(category: Category, inputExts: string[]): void {
    if (category === this.category) {
      // 同类别追加/移除文件时保留用户已填参数：queueConvert 是「转换时」才取快照，
      // 这里若无条件重置，「先设参数、再加文件」会静默清掉比特率/缩放等已填值。
      this.inputExts = inputExts;
      const fmt = (this.options as { format: string }).format;
      // 新加入的输入可能让当前目标格式不可达，此时回落该类别默认
      if (!this.outputFormats().includes(fmt)) this.options = defaultOptionsFor(category);
    } else {
      this.category = category;
      this.inputExts = inputExts;
      this.options = defaultOptionsFor(category);
    }
    this.render();
    this.emit();
  }

  getOptions(): TargetOptions {
    return this.options;
  }

  private emit(): void {
    this.handlers.onChange(this.options);
  }

  /**
   * 把字段 schema 的 default 真正写进 options —— 唯一默认值来源。
   * 否则「显示用默认值、引擎读 options 拿到 undefined」会分叉：
   * 典型症状是提取音频时 ffmpeg 收到 `-b:a undefinedk`。
   */
  /**
   * 表单值这个"盒子"的唯一出入口。TargetOptions 是三类选项的联合，字段集各不相同，
   * 按 schema 的字符串 key 动态读写必然要过一次形状转换；收敛到这一处，
   * 其余地方不再出现断言（审计 §4.5）。
   */
  private bag(): Record<string, unknown> {
    return this.options;
  }

  private materializeDefaults(): void {
    const o = this.bag();
    for (const f of this.fieldsFor()) {
      if (o[f.key] === undefined && f.default !== undefined) o[f.key] = f.default;
    }
  }

  private render(): void {
    this.materializeDefaults();
    this.container.replaceChildren();
    const panel = h('div', { class: 'options-panel' });

    // ── 输出格式 ────────────────────────────────────────
    const formats = this.outputFormats();
    const fmtSelect = h('select', {
      class: 'control',
      id: 'opt-format',
      'aria-label': '输出格式',
    }) as HTMLSelectElement;
    for (const f of formats) {
      const opt = h('option', {
        value: f,
        text: FORMAT_INFO[f]?.label ?? f.toUpperCase(),
      }) as HTMLOptionElement;
      if (f === this.currentFormat()) opt.selected = true;
      fmtSelect.appendChild(opt);
    }
    fmtSelect.addEventListener('change', () => {
      this.setFormat(fmtSelect.value);
    });

    const formatField = h('div', { class: 'field' }, [
      h('div', { class: 'field-label-row' }, [
        h('label', { class: 'field-label', for: 'opt-format', text: '输出格式' }),
        tooltipIcon('选择转换后的目标格式'),
      ]),
      fmtSelect,
    ]);
    panel.appendChild(formatField);

    // ── 动态字段 ────────────────────────────────────────
    this.warningEl = null;
    this.formEl = h('div', { class: 'field-group' });
    this.renderFields(this.formEl);
    panel.appendChild(this.formEl);

    this.container.appendChild(panel);
  }

  private outputFormats(): string[] {
    const all = new Set<string>();
    for (const ext of this.inputExts) {
      for (const f of outputFormatsFor(this.category, ext)) all.add(f);
    }
    if (all.size === 0) {
      // 无输入文件时给默认集合
      if (this.category === 'audio') all.add('mp3');
      else if (this.category === 'video') all.add('mp4');
      else all.add('jpeg');
    }
    return [...all];
  }

  private currentFormat(): string {
    return (this.options as { format: string }).format;
  }

  private setFormat(fmt: string): void {
    // 检查兼容性：新格式必须对所有输入都可用
    const compatible =
      this.inputExts.length === 0 ||
      this.inputExts.every((ext) => canConvertTo(this.category, ext, fmt));
    if (!compatible) {
      // 部分输入不支持该格式：Toast 已在 App 层处理，这里回退
      this.render();
      return;
    }
    this.options = defaultsWithFormat(this.category, fmt);
    this.render();
    this.emit();
  }

  private renderFields(root: HTMLElement): void {
    root.replaceChildren();
    const fields = this.fieldsFor();
    const warnings: string[] = [];

    for (const f of fields) {
      if (f.hidden) {
        if (f.hint) warnings.push(f.hint);
        continue;
      }
      root.appendChild(this.renderField(f));
    }

    // warning 提示条
    const gifInput = this.inputExts.includes('gif');
    if (this.category === 'image' && gifInput) {
      warnings.push('动图 GIF 输入仅取首帧转换');
    }
    // GIF 已从输出矩阵移除（canvas.toBlob 不支持 image/gif，输出不可能成功）
    if (warnings.length > 0) {
      this.warningEl = h('div', { class: 'warning-strip', role: 'note' }, [
        h('div', { text: warnings.join('；') }),
      ]);
      root.prepend(this.warningEl);
    }
  }

  private fieldsFor(): OptionField[] {
    const fmt = this.currentFormat();
    if (this.category === 'audio') return audioFieldsFor(fmt);
    if (this.category === 'video') {
      const opts = this.options as { extractAudio: boolean };
      return videoFieldsFor(opts.extractAudio, fmt);
    }
    return imageFieldsFor(fmt);
  }

  private renderField(f: OptionField): HTMLElement {
    const id = `opt-${f.key}`;
    const current = this.fieldValue(f);
    const label = h('label', { class: 'field-label', for: id, text: f.label });
    const labelRow = h('div', { class: 'field-label-row' }, [
      label,
      f.tooltip ? tooltipIcon(f.tooltip) : null,
    ]);

    let control: HTMLElement;
    const hintId = f.hint ? `${id}-hint` : undefined;

    switch (f.kind) {
      case 'select': {
        const sel = h('select', {
          class: 'control',
          id,
          'aria-describedby': hintId,
        }) as HTMLSelectElement;
        for (const o of f.options ?? []) {
          const opt = h('option', { value: String(o.value), text: o.label }) as HTMLOptionElement;
          if (String(o.value) === String(current)) opt.selected = true;
          sel.appendChild(opt);
        }
        if (f.disabled) sel.disabled = true;
        sel.addEventListener('change', () => this.setField(f, sel.value));
        control = sel;
        break;
      }
      case 'range': {
        const num = Number(current);
        const rng = h('input', {
          class: 'control',
          type: 'range',
          id,
          min: f.min,
          max: f.max,
          step: f.step,
          value: num,
          style: `--pct: ${pctForRange(num, f)}%`,
          'aria-describedby': hintId,
        }) as HTMLInputElement;
        if (f.disabled) rng.disabled = true;
        const val = h('span', { class: 'range-value', text: rangeLabel(f, num) });
        control = h('div', { class: 'range-row' }, [rng, val]);
        // 填充色、读数、状态三件事都只依赖 rng.value，放一个监听里，避免两处各写一半
        rng.addEventListener('input', () => {
          const v = Number(rng.value);
          rng.style.setProperty('--pct', `${pctForRange(v, f)}%`);
          val.textContent = rangeLabel(f, v);
          this.setField(f, rng.value);
        });
        break;
      }
      case 'checkbox': {
        const cb = h('input', {
          class: 'control',
          type: 'checkbox',
          id,
          checked: Boolean(current),
          'aria-describedby': hintId,
        }) as HTMLInputElement;
        cb.addEventListener('change', () => this.setField(f, cb.checked));
        control = h('div', { class: 'checkbox-row' }, [cb, label]);
        // checkbox 的 label 已内联，labelRow 不再显示
        break;
      }
      case 'toggle': {
        const tg = h(
          'button',
          {
            class: 'toggle',
            type: 'button',
            role: 'switch',
            'aria-checked': current ? 'true' : 'false',
            'aria-label': f.label,
          },
          [h('span', { class: 'knob' })]
        ) as HTMLButtonElement;
        tg.addEventListener('click', () => {
          const next = !(tg.getAttribute('aria-checked') === 'true');
          tg.setAttribute('aria-checked', next ? 'true' : 'false');
          this.setField(f, next);
          // extractAudio 切换需要重渲染字段集
          if (f.key === 'extractAudio') {
            this.render();
          }
        });
        control = h('div', { class: 'toggle-row' }, [tg, label]);
        break;
      }
      case 'number':
      default: {
        const wrap = h('div', { class: 'number-wrap' });
        const num = h('input', {
          class: 'control',
          type: 'number',
          id,
          min: f.min,
          max: f.max,
          step: f.step,
          value: current,
          'aria-describedby': hintId,
        }) as HTMLInputElement;
        if (f.disabled) num.disabled = true;
        num.addEventListener('change', () => this.setField(f, num.value));
        wrap.appendChild(num);
        if (f.unit) wrap.appendChild(h('span', { class: 'unit', text: f.unit }));
        control = wrap;
        break;
      }
    }

    const field = h('div', { class: 'field' });
    const isInline = f.kind === 'checkbox' || f.kind === 'toggle';
    if (!isInline) field.appendChild(labelRow);
    field.appendChild(control);
    if (f.hint && hintId) {
      field.appendChild(h('div', { class: 'field-hint', id: hintId, text: f.hint }));
    }
    return field;
  }

  private fieldValue(f: OptionField): FieldValue {
    const v = this.bag()[f.key];
    return (v === undefined || v === null ? f.default : v) as FieldValue;
  }

  private setField(f: OptionField, raw: string | boolean): void {
    let value: FieldValue = raw;
    if (typeof raw === 'string') {
      const parsed = Number(raw);
      value = Number.isNaN(parsed) ? raw : parsed;
    }
    this.bag()[f.key] = value;
    this.emit();
  }
}

function tooltipIcon(text: string): HTMLElement {
  const el = h(
    'span',
    {
      class: 'tooltip-icon',
      tabindex: '0',
      title: text,
      'aria-label': text,
    },
    [icon('info', 14)]
  );
  return el;
}

function pctForRange(v: number, f: OptionField): number {
  const min = f.min ?? 0;
  const max = f.max ?? 100;
  return ((v - min) / (max - min)) * 100;
}

/** 各类别默认目标参数（site-spec §5） */
export function defaultOptionsFor(category: Category): TargetOptions {
  if (category === 'audio') {
    return {
      format: 'mp3',
      bitrateKbps: 192,
      sampleRateHz: 44100,
      channels: 2,
      gainDb: 0,
    };
  }
  if (category === 'video') {
    return {
      format: 'mp4',
      extractAudio: false,
      extractAudioFormat: 'mp3',
      resolution: 'original',
      fps: 0, // 0 = 不指定，沿用源帧率
      bitrateMbps: 0, // 0 = 交给编码器默认（CRF），不主动劣化画质
      codec: 'auto',
    };
  }
  return {
    format: 'jpeg',
    quality: 0.9,
    scaleMode: 'none',
    scaleValue: 100,
    keepAspect: true,
    maxDimension: 0,
  };
}

/** 保持其它字段默认值，仅替换格式 */
function defaultsWithFormat(category: Category, fmt: string): TargetOptions {
  const d = defaultOptionsFor(category);
  (d as { format: string }).format = fmt;
  // 视频：编码器按容器默认
  if (category === 'video') {
    (d as { codec: string }).codec = CODEC_DEFAULT[fmt] ?? 'auto';
    // 编码器兼容校验
    const codec = (d as { codec: string }).codec;
    if (!CODEC_CONTAINER[codec]?.includes(fmt)) {
      (d as { codec: string }).codec = 'auto';
    }
  }
  return d;
}
