/**
 * 運用ステータスのデータ（関係者用）。ビルド時に静的な dist/ops-stats-7k9x.json として出力する。
 * サイトマップには入れない（astro.config.mjs の filter）。検索除外・クロスドメイン取得の許可・キャッシュ無効は public/_headers で付ける。
 * 1 サイト目（pos-regi-hikaku）の管理画面が、ブラウザからこの JSON を取得してサイトを切り替えて表示する。
 */
import type { APIRoute } from "astro";
import { buildOpsStats } from "../lib/ops-stats";

export const prerender = true;

export const GET: APIRoute = async ({ site }) =>
  new Response(JSON.stringify(await buildOpsStats(site), null, 2), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
