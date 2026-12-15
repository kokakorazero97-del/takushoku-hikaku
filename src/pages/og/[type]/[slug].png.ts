/**
 * 記事・サービス詳細ページのアイキャッチ兼 OGP 画像（/og/<compare|vs|guide|service>/<slug>.png）。ビルド時に静的 PNG として出力する。
 * BaseLayout が og:image / twitter:image に、EyeCatch・ArticleCards が表示に使う（パスは og-path.ts）。3 サイト共通。
 */
import type { APIRoute, GetStaticPaths } from "astro";
import { ARTICLE_TYPES, getComparisons, getGuides, getServices, getVersus } from "../../../lib/data";
import { renderOgPng } from "../../../lib/og-image";

const short = (label: string) => label.replace(/（[^）]*）/g, "").replace(/徹底/, "");

export const getStaticPaths = (async () => [
  ...(await getComparisons()).map((a) => ({ params: { type: "compare", slug: a.slug }, props: { title: a.title, label: short(ARTICLE_TYPES.comparison.label) } })),
  ...(await getVersus()).map((a) => ({ params: { type: "vs", slug: a.slug }, props: { title: a.title, label: short(ARTICLE_TYPES.versus.label) } })),
  ...(await getGuides()).map((a) => ({ params: { type: "guide", slug: a.slug }, props: { title: a.title, label: short(ARTICLE_TYPES.guide.label) } })),
  ...(await getServices()).map((s) => ({ params: { type: "service", slug: s.id }, props: { title: `${s.name}の料金・特徴・注意点`, label: "サービス詳細" } })),
]) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  new Response(await renderOgPng(props as { title: string; label: string }), { headers: { "Content-Type": "image/png" } });
