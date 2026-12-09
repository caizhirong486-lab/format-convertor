// libheif-js/wasm-bundle 无自带类型声明，本地声明（wasm 内嵌 bundle）
declare module 'libheif-js/wasm-bundle' {
  export class HeifDecoder {
    decode(buf: ArrayBuffer | Uint8Array): HeifImage[];
  }
  export interface HeifImage {
    get_width(): number;
    get_height(): number;
    /**
     * target.data 必须由调用方预分配（官方 README 契约）：
     * 传 {width,height} 不带 data 时 wasm 内部 A.data.set(undefined) 直接崩，
     * 且异常逃逸为未捕获错误、回调永不触发 → UI 永久卡住。
     */
    display(
      target: ImageData | { data: Uint8ClampedArray; width: number; height: number },
      cb: (data: ImageData | null) => void
    ): Promise<void> | void;
  }
  const libheif: { HeifDecoder: typeof HeifDecoder };
  export default libheif;
}
