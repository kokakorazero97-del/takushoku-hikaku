/**
 * ビルド時（静的出力）に記事ページの HTML へ目次を書き込む。3 サイト共通。
 * - 対象: <nav data-toc> がある HTML だけ（Toc.astro）。ほかのページ・画像・JSON はそのまま返す
 * - <main> 内の章見出し（class に ds-h2）に id が無ければ sec-1, sec-2 … を付け、目次に番号付きリンクを並べる
 * - data-toc-skip の付いた見出し（関連記事の一覧など）は目次に入れない
 * - 見出しが 3 個未満なら目次ごと消す
 * 書き換えるのは見出しの開始タグと目次だけ（広告の発行コード・計測ピクセルには触れない）。
 */
import { defineMiddleware } from "astro:middleware";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

export function addToc(html: string): string {
  if (!html.includes("data-toc")) return html;
  const items: { id: string; text: string }[] = [];
  let n = 0;
  const withIds = html.replace(/<h2\b([^>]*\bclass="[^"]*\bds-h2\b[^"]*"[^>]*)>([\s\S]*?)<\/h2>/g, (all, attrs: string, inner: string) => {
    if (/\bdata-toc-skip\b/.test(attrs)) return all;
    n++;
    const existing = attrs.match(/\bid="([^"]+)"/)?.[1];
    const id = existing ?? `sec-${n}`;
    items.push({ id, text: textOf(inner) });
    return existing ? all : `<h2 id="${id}"${attrs}>${inner}</h2>`;
  });
  if (items.length < 3) return withIds.replace(/<nav\b[^>]*\bdata-toc\b[^>]*>[\s\S]*?<\/nav>/, "");
  const list = items
    .map(
      (it) =>
        `<li><a href="#${escapeHtml(it.id)}" class="flex gap-2 rounded-md px-2 py-1.5 leading-snug text-slate-700 hover:bg-brand-50 hover:text-brand-700">${escapeHtml(it.text)}</a></li>`,
    )
    .join("");
  return withIds.replace(/(<ol\b[^>]*\bdata-toc-list\b[^>]*>)(<\/ol>)/, `$1${list}$2`);
}

export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  if (!(response.headers.get("content-type") ?? "").includes("text/html")) return response;
  const html = await response.text();
  return new Response(addToc(html), { status: response.status, statusText: response.statusText, headers: response.headers });
});
