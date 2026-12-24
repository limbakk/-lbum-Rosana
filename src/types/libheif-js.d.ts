declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  interface LibheifImageHandle {
    free: () => void;
    get_width: () => number;
    get_height: () => number;
    is_primary?: () => boolean;
    display: (
      imageData: ImageData,
      callback: (result: ImageData | null) => void,
    ) => void;
  }

  interface LibheifDecoderInstance {
    decoder: number | null;
    decode: (data: Uint8Array) => LibheifImageHandle[];
  }

  interface LibheifModule {
    HeifDecoder: new () => LibheifDecoderInstance;
    heif_context_free?: (ctx: number) => void;
  }

  export default function initLibheif(): LibheifModule;
}
