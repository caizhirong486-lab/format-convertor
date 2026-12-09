// ─────────────────────────────────────────────────────────────
// 串行任务队列（site-spec §4.4）
//  - Promise 链互斥：后一个任务严格等前一个 resolve 后再启动
//  - 引擎加载也作为队列首个「任务」，保证加载期间无任务并发
//  - 任何任务失败不中断队列：catch 后继续下一个
// ─────────────────────────────────────────────────────────────
import type { FileItem, QueueStats } from '../types';
import { ErrorCodes, errorCodeOf } from '../utils/errorCodes';
export interface QueueJob {
  item: FileItem;
  run: (onProgress: (ratio: number) => void, signal: AbortSignal) => Promise<void>;
}

export class TaskQueue {
  private chain: Promise<unknown> = Promise.resolve();
  private jobs: QueueJob[] = [];
  private runningId: string | null = null;
  private updateCb: ((stats: QueueStats, item: FileItem) => void) | null = null;
  private stats: QueueStats = { total: 0, running: 0, waiting: 0, done: 0, failed: 0 };
  /** 已请求取消的任务；排队中的任务靠它在起跑前终止（AbortController 管不到未开始的任务） */
  private cancelled = new Set<string>();

  /** 入队即开始调度（串行） */
  enqueue(job: QueueJob): void {
    // 清掉上一轮的取消标记：否则「取消 → 重新入队同一个 item」会被起跑前误判，
    // 直接标记成已取消而从未执行（对 running 任务加的标记不会被消费）
    this.cancelled.delete(job.item.id);
    this.jobs.push(job);
    this.recalc();
    this.chain = this.chain
      .then(() => this.runNext(job))
      .catch(() => {
        /* 前序任务失败不阻塞后续 */
      });
  }

  private async runNext(job: QueueJob): Promise<void> {
    const idx = this.jobs.indexOf(job);
    if (idx >= 0) this.jobs.splice(idx, 1);

    // 取消可能发生在任务还没起跑时：AbortController 那时还不存在，
    // 必须在这里拦一道，否则被取消的文件仍会跑完整个 ffmpeg 流程
    if (this.cancelled.has(job.item.id)) {
      this.cancelled.delete(job.item.id);
      job.item.status = 'canceled';
      job.item.finishedAt = Date.now();
      this.recalc();
      this.notify(job.item);
      return;
    }

    this.runningId = job.item.id;
    this.recalc();
    const controller = new AbortController();
    // 取消注册表：cancel(id) 时 abort
    this.abortControllers.set(job.item.id, controller);
    try {
      await job.run((ratio) => {
        job.item.progress = Math.min(1, Math.max(0, ratio));
        this.notify(job.item);
      }, controller.signal);
      job.item.status = 'done';
      this.stats.done++;
    } catch (e) {
      const isCancel =
        (e instanceof DOMException && e.name === 'AbortError') ||
        (e as { code?: string })?.code === ErrorCodes.ERR_CANCELED;
      if (isCancel) {
        job.item.status = 'canceled';
      } else {
        job.item.status = 'error';
        job.item.errorCode = errorCodeOf(e);
        this.stats.failed++;
      }
    } finally {
      this.abortControllers.delete(job.item.id);
      this.runningId = null;
      job.item.finishedAt = Date.now();
      this.recalc();
      this.notify(job.item);
    }
  }

  private abortControllers = new Map<string, AbortController>();

  /**
   * 取消单个任务。返回 false 表示队列里压根没有这个任务 ——
   * 「加了文件但没点全部转换」的条目还没入队，调用方得自己落状态。
   */
  cancel(itemId: string): boolean {
    // 先打标记：无论任务是否已起跑，取消都必须生效
    this.cancelled.add(itemId);
    const c = this.abortControllers.get(itemId);
    if (c) {
      c.abort();
      return true;
    }
    // 排队中未开始：直接从队列移除
    const idx = this.jobs.findIndex((j) => j.item.id === itemId);
    if (idx < 0) return false;
    const [removed] = this.jobs.splice(idx, 1);
    removed.item.status = 'canceled';
    removed.item.finishedAt = Date.now();
    this.recalc();
    this.notify(removed.item);
    return true;
  }

  /**
   * 重置统计与取消标记。清空列表时必须调用，否则 done/failed 会跨轮次累积
   * （实测：清空后只转 1 个文件，徽标显示"已完成 3"）。
   */
  reset(): void {
    this.stats = { total: 0, running: 0, waiting: 0, done: 0, failed: 0 };
    this.cancelled.clear();
    this.recalc();
  }

  onUpdate(cb: (stats: QueueStats, item: FileItem) => void): void {
    this.updateCb = cb;
  }

  getStats(): QueueStats {
    return { ...this.stats };
  }

  private recalc(): void {
    const waiting = this.jobs.length;
    this.stats.total = this.stats.done + this.stats.failed + waiting + (this.runningId ? 1 : 0);
    this.stats.waiting = waiting;
    this.stats.running = this.runningId ? 1 : 0;
  }

  private notify(item: FileItem): void {
    if (this.updateCb) this.updateCb(this.getStats(), item);
  }
}
