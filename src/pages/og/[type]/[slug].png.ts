/**
 * 記事・サービス詳細ページのアイキャッチ兼 OGP 画像（/og/<compare|vs|guide|service>/<slug>.png）。ビルド時に静的 PNG として出力する。
 * BaseLayout が og:image / twitter:image に、EyeCatch・ArticleCards が表示に使う（パスは og-path.ts）。3 サイト共通。
 */
import type { APIRoute, GetStaticPaths } from "astro";
import { ARTICLE_TYPES, getComparisons, getGuides, getServiceMap, getServices, getVersus } from "../../../lib/data";
import { renderOgPng, type OgInput } from "../../../lib/og-image";

const short = (label: string) => label.replace(/（[^）]*）/g, "").replace(/徹底/, "");

export const getStaticPaths = (async () => {
  const serviceMap = await getServiceMap();
  const nameOf = (id: string) => serviceMap.get(id)?.name ?? id;
  const og = (input: OgInput) => ({ input });
  return [
    ...(await getComparisons()).map((a) => ({ params: { type: "compare", slug: a.slug }, props: og({ type: "comparison", title: a.title, label: short(ARTICLE_TYPES.comparison.label) }) })),
    ...(await getVersus()).map((a) => ({
      params: { type: "vs", slug: a.slug },
      props: og({ type: "versus", title: a.title, label: short(ARTICLE_TYPES.versus.label), names: [nameOf(a.serviceIds[0]), nameOf(a.serviceIds[1] ?? "")] }),
    })),
    ...(await getGuides()).map((a) => ({ params: { type: "guide", slug: a.slug }, props: og({ type: "guide", title: a.title, label: short(ARTICLE_TYPES.guide.label) }) })),
    ...(await getServices()).map((s) => ({
      params: { type: "service", slug: s.id },
      props: og({ type: "service", title: `${s.name}の料金・特徴・注意点`, label: "料金・特徴・注意点をまとめて確認", name: s.name }),
    })),
  ];
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  new Response(await renderOgPng((props as { input: OgInput }).input), { headers: { "Content-Type": "image/png" } });
