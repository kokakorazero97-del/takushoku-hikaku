/**
 * アイキャッチ・OGP 画像（1200×630 PNG）の URL。記事（/compare/・/vs/・/guide/）とサービス詳細（/service/）だけに作る。
 * 画像は src/pages/og/[type]/[slug].png.ts がビルド時に生成する。3 サイト共通。
 */
export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_TYPES = ["compare", "vs", "guide", "service"] as const;

/** ページのパス（/compare/<slug>/ など）→ 画像のパス（/og/compare/<slug>.png）。対象外のページは undefined */
export function ogImagePath(pathname: string): string | undefined {
  const m = pathname.match(/^\/(compare|vs|guide|service)\/([^/]+)\/?$/);
  return m ? `/og/${m[1]}/${m[2]}.png` : undefined;
}
