declare namespace App {
  interface Locals {
    /** このページで出力済みの計測ピクセル URL（1 ページ 1 回にするため。CtaButton が使う） */
    renderedTrackingPixels?: Set<string>;
    renderedBanners?: Set<string>;
  }
}
