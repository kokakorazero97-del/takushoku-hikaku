#!/usr/bin/env node
/**
 * ビルド結果（dist/）の検証。npm run build の最後に実行し、1 つでも違反があれば終了コード 1 でビルドを失敗させる
 * （GitHub Actions ではデプロイ前に止まる）。
 *
 *   node scripts/verify-dist.mjs
 *
 * 1. 全ページ: href="#"（死んだリンク）が 0 件
 * 2. 全ページ: 同じ計測ピクセル（1x1 画像）が 1 ページに 2 回以上出ていない
 * 3. 公開記事（/compare/・/vs/・/guide/ の各記事）: 実アフィリエイトリンク（マスターデータの affiliateUrl）が 1 件以上あり、［PR］表記がある
 *    （宅食サイト: 実リンクを持つサービスが一部だけなので、実リンク 0 本の記事は警告にとどめる。代わりに全ページで
 *     「実リンクがあるページには［PR］表記と（記事なら）広告を含む旨の注記があり、実リンク 0 件のページには［PR］表記が無い」ことを確かめる）
 * 4. 404.html がある（無いと Cloudflare Pages が存在しない URL にトップページを HTTP 200 で返す＝ソフト404）。
 *    noindex で、アフィリエイトリンク・計測ピクセルを含まない
 * 5. 宅食サイト（scripts/compliance-rules.json がある場合）: 全ページの本文に絶対禁止の表現（効能・体験談の捏造・根拠のない順位）が無く、
 *    記事ページには「注文前に必ず各社公式サイトで最新情報をご確認ください」の注記がある
 *
 * 1〜4 は pos-regi-hikaku・kintai-roumu-hikaku と同じ。5 と実リンクなしの扱いは takushoku-hikaku だけ。
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const SERVICES_DIR = path.join(ROOT, "src/content/services");
const ARTICLE_DIRS = ["compare", "vs", "guide"];

const services = readdirSync(SERVICES_DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(path.join(SERVICES_DIR, f), "utf8")));
const affiliateUrls = services.map((s) => s.affiliateUrl).filter((u) => /^https?:\/\//.test(u ?? ""));
// ASP の発行コード（300×250 バナー bannerHtml・テキスト広告 textAdHtml）。どちらも改変せず、発行どおりの rel のまま 1 ページ 1 回だけ出す
const banners = services
  .filter((s) => (s.bannerHtml || s.textAdHtml) && /^https?:\/\//.test(s.affiliateUrl ?? ""))
  .map((s) => ({ id: s.id, href: s.affiliateUrl, html: s.bannerHtml || s.textAdHtml }));
const pixelUrls = services.map((s) => s.trackingPixelUrl).filter((u) => /^https?:\/\//.test(u ?? ""));
const decode = (s) => s.replace(/&amp;/g, "&");
const noAffiliate = affiliateUrls.length === 0;

const RULES_PATH = path.join(ROOT, "scripts/compliance-rules.json");
const rules = existsSync(RULES_PATH) ? JSON.parse(readFileSync(RULES_PATH, "utf8")) : null;
const banned = (rules?.bannedPatterns ?? []).map((p) => ({ label: p.label, re: new RegExp(p.pattern, "g") }));
/** 画面に出る文字（script・style・タグを除く） */
const visibleText = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ");

function htmlFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...htmlFiles(p));
    else if (name.endsWith(".html")) out.push(p);
  }
  return out;
}

const errors = [];

// ---- 記事パーツ（FAQ の構造化データ・ページ内リンク・禁止表現）の検査。3 サイト共通 ----
const PARTS_RULES_PATH = path.join(ROOT, "scripts/compliance-rules.json");
const partsBanned = (existsSync(PARTS_RULES_PATH) ? JSON.parse(readFileSync(PARTS_RULES_PATH, "utf8")).bannedPatterns : []).map(
  (p) => ({ label: p.label, re: new RegExp(p.pattern, "g") }),
);
const partsText = (html) =>
  html
    .replace(/<script(?![^>]*application\/ld\+json)[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
let faqPages = 0;
function checkParts(rel, html) {
  const out = [];
  let faqLd = 0;
  for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    let data;
    try {
      data = JSON.parse(m[1]);
    } catch (e) {
      out.push(`${rel}: 構造化データ（JSON-LD）が JSON として読めません（${e.message}）`);
      continue;
    }
    if (data["@type"] !== "FAQPage") continue;
    faqLd++;
    const items = Array.isArray(data.mainEntity) ? data.mainEntity : [];
    if (!items.length) out.push(`${rel}: FAQPage の質問が 0 件`);
    for (const q of items) {
      if (q["@type"] !== "Question" || !String(q.name ?? "").trim() || !String(q.acceptedAnswer?.text ?? "").trim())
        out.push(`${rel}: FAQPage に空の質問・回答があります`);
    }
  }
  if (faqLd > 1) out.push(`${rel}: FAQPage の構造化データが ${faqLd} 個あります（1 ページ 1 個まで）`);
  if (html.includes('id="faq"') && faqLd === 0) out.push(`${rel}: よくある質問があるのに FAQPage の構造化データがありません`);
  if (faqLd) faqPages++;
  for (const m of html.matchAll(/href="#(service-[^"]+)"/g))
    if (!html.includes(`id="${m[1]}"`)) out.push(`${rel}: ページ内リンク #${m[1]} の行き先がありません`);
  const text = partsText(html);
  for (const { label, re } of partsBanned)
    for (const hit of new Set(text.match(re) ?? [])) out.push(`${rel}: 使えない表現（${label}）「${hit}」`);
  return out;
}

const warnings = [];
const pages = htmlFiles(DIST);
const articles = [];
for (const file of pages) {
  const rel = path.relative(DIST, file).replace(/\\/g, "/");
  const html = readFileSync(file, "utf8");
  // プロトコル省略のリンク（//af.moshimo.com/…。もしものバナーの発行コード）は https として数える
  // 発行コードには大文字のタグ（<A HREF=…>）もあるので、属性名・タグ名は大文字小文字を区別しない
  const hrefs = [...html.matchAll(/href="([^"]*)"/gi)].map((m) => decode(m[1])).map((h) => (h.startsWith("//") ? `https:${h}` : h));
  if (hrefs.includes("#")) errors.push(`${rel}: href="#" が ${hrefs.filter((h) => h === "#").length} 件`);

  const srcs = [...html.matchAll(/src="([^"]*)"/g)].map((m) => decode(m[1]));
  for (const px of pixelUrls) {
    const n = srcs.filter((s) => s === px).length;
    if (n > 1) errors.push(`${rel}: 計測ピクセルが ${n} 回出ています（${px}）`);
  }

  errors.push(...checkParts(rel, html));

  // 他サイト（POS・勤怠）から移植したときの文言の残りを検出する（「クレジット」に当たるため「レジ」単独は見ない）
  for (const m of new Set(visibleText(html).match(/周辺機器|決済端末|POS|勤怠/g) ?? []))
    errors.push(`${rel}: 宅食サイトに無関係な語「${m}」があります（他サイトの文言の残り）`);

  if (banned.length) {
    const text = visibleText(html);
    for (const { label, re } of banned)
      for (const m of new Set(text.match(re) ?? [])) errors.push(`${rel}: 使えない表現（${label}）「${m}」`);
  }
  const pageLinks = hrefs.filter((h) => affiliateUrls.includes(h)).length;
  if (rules) {
    // 宅食サイト: ［PR］表記はページ単位で実リンクの有無と一致させる
    if (pageLinks > 0 && !html.includes("［PR］")) errors.push(`${rel}: 実リンクがあるのに［PR］表記がありません`);
    if (pageLinks === 0 && html.includes("［PR］")) errors.push(`${rel}: 実リンクが無いのに［PR］表記があります`);
    if (pageLinks === 0 && /rel="[^"]*sponsored/.test(html)) errors.push(`${rel}: 実リンクが無いのに rel="sponsored" があります`);
    if (pageLinks === 0 && html.includes("広告リンク（PR）"))
      errors.push(`${rel}: 実リンクが無いのに掲載順の注記が広告リンク（PR）に触れています`);
    for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
      const tag = m[0];
      const href = decode(tag.match(/href="([^"]*)"/i)?.[1] ?? "");
      if (!affiliateUrls.includes(href)) continue;
      // ASP の発行コード（バナー・テキスト広告。改変禁止）は発行どおりの rel="nofollow" のまま。自作のリンクは rel="nofollow sponsored noopener"
      const isBanner = banners.some((b) => b.href === href);
      if (isBanner) {
        if (!/rel="[^"]*\b(?:nofollow|sponsored)\b[^"]*"/.test(tag)) errors.push(`${rel}: 発行コード（バナー・テキスト広告）のリンクに rel="nofollow" がありません`);
        if (/target="_blank"/.test(tag) && !/\bnoopener\b/.test(tag)) errors.push(`${rel}: 発行コードのリンクが別タブで開くのに noopener がありません`);
        continue;
      }
      if (!/rel="[^"]*\bsponsored\b[^"]*"/.test(tag)) errors.push(`${rel}: 実リンクに rel="sponsored" がありません`);
      if (!/rel="[^"]*\bnoopener\b[^"]*"/.test(tag)) errors.push(`${rel}: 実リンクに rel="noopener" がありません`);
    }
    // バナー広告: 発行された HTML がそのまま（1 文字も変えずに）1 回だけ出ている。URL だけを使ったリンクは不可
    for (const b of banners) {
      const n = hrefs.filter((h) => h === b.href).length;
      if (!n) continue;
      const copies = html.split(b.html).length - 1;
      if (copies !== 1) errors.push(`${rel}: ${b.id} の発行コード（バナー・テキスト広告）が発行どおりに 1 回出ていません（${copies} 回）`);
      if (n !== 1) errors.push(`${rel}: ${b.id} の広告 URL が ${n} 回使われています（発行コード 1 回だけにする）`);
    }
  } else if (noAffiliate && /rel="[^"]*sponsored/.test(html)) errors.push(`${rel}: 実リンクが無いのに rel="sponsored" があります`);

  // 記事ページ: compare/<slug>/index.html など（一覧ページ compare/index.html などは除く）
  const parts = rel.split("/");
  if (parts.length === 3 && ARTICLE_DIRS.includes(parts[0]) && parts[2] === "index.html") {
    const links = new Set(hrefs.filter((h) => affiliateUrls.includes(h)));
    articles.push({ rel, links: links.size });
    if (rules) {
      if (links.size > 0 && !html.includes("本記事にはアフィリエイト広告が含まれます"))
        errors.push(`${rel}: 実リンクがあるのに「［PR］本記事にはアフィリエイト広告が含まれます」がありません`);
      if (links.size === 0) warnings.push(`${rel}: 実リンク 0 件（公式サイトへの通常リンクのみ）`);
    } else if (noAffiliate) {
      if (html.includes("［PR］")) errors.push(`${rel}: 実リンクが無いのに［PR］表記があります`);
    } else {
      if (links.size === 0) errors.push(`${rel}: 実アフィリエイトリンクが 0 件（収益導線ゼロの記事）`);
      if (!html.includes("［PR］")) errors.push(`${rel}: ［PR］表記がありません`);
    }
    if (rules?.requiredArticleText && !html.includes(rules.requiredArticleText))
      errors.push(`${rel}: 「${rules.requiredArticleText}」の注記がありません`);
  }
}

// ---- アイキャッチ・OGP 画像・記事のイラストの検査。3 サイト共通 ----
// 記事・サービス詳細ページ: og:image と twitter:image があり、指す PNG が dist に実在して 1200×630・0 バイトでない。
// 全ページ: サイト内の画像（<img src="/…">）のリンク切れが無い。広告主のバナー（bannerHtml）を出すページは、発行されたコードのまま。
// 404・運用画面には og:image を出さない。
const pngInfo = (file) => {
  const b = readFileSync(file);
  if (b.length < 24 || b.toString("latin1", 1, 4) !== "PNG") return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length };
};
const bannerServices = services.filter((s) => typeof s.bannerHtml === "string" && s.bannerHtml.trim());
const bannerImg = (s) => s.bannerHtml.match(/<img[^>]*\ssrc="([^"]+)"/)?.[1];
let ogPages = 0;
let localImages = 0;
let bannerPages = 0;
for (const file of pages) {
  const rel = path.relative(DIST, file).replace(/\\/g, "/");
  const html = readFileSync(file, "utf8");
  const og = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  const tw = html.match(/<meta name="twitter:image" content="([^"]+)"/)?.[1];
  if (/^(compare|vs|guide|service)\/[^/]+\/index\.html$/.test(rel)) {
    ogPages++;
    if (!og) errors.push(`${rel}: og:image がありません`);
    else {
      if (tw !== og) errors.push(`${rel}: twitter:image が og:image と一致しません`);
      const png = path.join(DIST, decodeURIComponent(new URL(decode(og)).pathname));
      if (!existsSync(png)) errors.push(`${rel}: og:image の画像がビルド出力にありません（${og}）`);
      else {
        const info = pngInfo(png);
        if (!info || info.bytes === 0) errors.push(`${rel}: og:image が PNG ではないか 0 バイトです（${og}）`);
        else if (info.width !== 1200 || info.height !== 630) errors.push(`${rel}: og:image が ${info.width}×${info.height}（1200×630 にすること）`);
      }
    }
  } else if (og && (rel === "404.html" || rel.startsWith("ops-dashboard-7k9x/"))) errors.push(`${rel}: og:image を出さないこと`);
  // サイト内の画像だけ（//image.moshimo.com/… のようなプロトコル省略の外部 URL は除く）
  for (const m of html.matchAll(/<img\b[^>]*?\ssrc="(\/(?!\/)[^"]*)"/g)) {
    localImages++;
    const p = path.join(DIST, decodeURIComponent(decode(m[1]).split(/[?#]/)[0]));
    if (!existsSync(p) || statSync(p).size === 0) errors.push(`${rel}: 画像のリンク切れ（${m[1]}）`);
  }
  for (const s of bannerServices) {
    const img = bannerImg(s);
    if (!img || !(html.includes(img) || html.includes(img.replace(/&/g, "&amp;")))) continue;
    bannerPages++;
    if (!html.includes(s.bannerHtml)) errors.push(`${rel}: ${s.id} のバナーが発行されたコードのままではありません`);
  }
}
console.log(`図解の検査: og:image ${ogPages} ページ・サイト内の画像 ${localImages} 件・バナーを出すページ ${bannerPages} 件`);
// ---- イラスト（public/images/illustrations/*.webp）の検査。3 サイト共通 ----
// 記事（compare / vs / guide）: 本文の挿絵（<figure data-scene>）が 3 枚以上で、同じ絵が 2 回出ない。サービス詳細: 1 枚以上。
// トップ: メインビジュアル（*-hero.webp）が loading="eager"・fetchpriority="high"。イラストの <img> は webp・alt と width / height あり。
let sceneCount = 0;
for (const file of pages) {
  const rel = path.relative(DIST, file).replace(/\\/g, "/");
  const html = readFileSync(file, "utf8");
  const scenes = [...html.matchAll(/data-scene="([^"]+)"/g)].map((m) => m[1]);
  sceneCount += scenes.length;
  if (/^(compare|vs|guide)\/[^/]+\/index\.html$/.test(rel) && scenes.length < 3)
    errors.push(`${rel}: 本文の挿絵が ${scenes.length} 枚です（3 枚以上にすること）`);
  if (/^service\/[^/]+\/index\.html$/.test(rel) && scenes.length < 1) errors.push(`${rel}: 挿絵がありません`);
  if (new Set(scenes).size !== scenes.length) errors.push(`${rel}: 同じ挿絵が 2 回以上出ています（${scenes.join(", ")}）`);
  for (const m of html.matchAll(/<img\b[^>]*\ssrc="\/images\/illustrations\/[^"]*"[^>]*>/g)) {
    const tag = m[0];
    if (!/\.webp"/.test(tag)) errors.push(`${rel}: イラストが webp ではありません（${tag.slice(0, 90)}…）`);
    if (!/\salt="[^"]+"/.test(tag)) errors.push(`${rel}: イラストの alt が空です（${tag.slice(0, 90)}…）`);
    if (!/\swidth="\d+"/.test(tag) || !/\sheight="\d+"/.test(tag)) errors.push(`${rel}: イラストに width / height がありません`);
  }
  if (rel === "index.html") {
    const hero = html.match(/<img\b[^>]*\ssrc="\/images\/illustrations\/[^"]*-hero\.webp"[^>]*>/)?.[0];
    if (!hero) errors.push("index.html: メインビジュアル（*-hero.webp）がありません");
    else if (!/loading="eager"/.test(hero) || !/fetchpriority="high"/.test(hero))
      errors.push('index.html: メインビジュアルは loading="eager"・fetchpriority="high" にすること');
  }
}
console.log(`イラストの検査: 挿絵 ${sceneCount} 枚`);

// ---- 広告の検査（300×250 バナー・テキスト広告・計測ピクセル・［PR］）。3 サイト共通 ----
// 全ページで:
//  a. 出ている ASP の 300×250 バナー・テキスト広告は、マスターデータ（bannerHtml / textAdHtml）の発行コードと 1 文字残らず同じ。同じバナーは 1 ページ 1 回まで
//  b. 計測ピクセルは同じ URL・同じ a8mat・同じもしもの a_id で 1 ページ 1 回まで
//  c. バナーを持つサービスの広告 URL・計測ピクセル・a8mat が、バナーの外（自作ボタンなど）に出ていない
//  d. 実広告（マスターの affiliateUrl へのリンク。バナーのリンクを含む）があるページだけに［PR］表記がある
const adUrls = new Set(services.map((s) => s.affiliateUrl).filter((u) => /^https?:\/\//.test(u ?? "")));
// ASP の発行コード（300×250 バナー・テキスト広告 textAdHtml）。どちらも 1 文字も変えずに 1 ページ 1 回まで、広告 URL はその外で使わない
const issuedHtml = (s) => [s.bannerHtml, s.textAdHtml].find((h) => typeof h === "string" && h.trim()) ?? "";
const bannerMasters = services.filter((s) => issuedHtml(s)).map((s) => ({ ...s, bannerHtml: issuedHtml(s) }));
const occurrences = (h, s) => (s ? h.split(s).length - 1 : 0);
// プロトコル省略（//af.moshimo.com/…。もしもの発行コード）も同じ URL として扱う
const withAmp = (u) => [u, u.replace(/&/g, "&amp;")];
const noScheme = (u) => u.replace(/^https?:/, "");
const fullHref = (h) => (h.startsWith("//") ? `https:${h}` : h);
let adCheckedPages = 0;
let bannerCount = 0;
for (const file of pages) {
  const rel = path.relative(DIST, file).replace(/\\/g, "/");
  const html = readFileSync(file, "utf8");
  adCheckedPages++;
  // a. バナーの完全一致・重複
  let outside = html;
  for (const s of bannerMasters) {
    const n = occurrences(html, s.bannerHtml);
    if (n > 1) errors.push(`${rel}: ${s.id} の発行コード（バナー・テキスト広告）が ${n} 回出ています（1 ページ 1 回まで）`);
    if (n) bannerCount++;
    outside = outside.split(s.bannerHtml).join(" ");
  }
  for (const m of outside.matchAll(/<img\b[^>]*>/g)) {
    const tag = m[0];
    if (/width="300"/.test(tag) && /height="250"/.test(tag) && /a8\.net|moshimo\.com/.test(tag))
      errors.push(`${rel}: マスターの発行コードと一致しない 300×250 バナーがあります（${tag.slice(0, 80)}…）`);
  }
  // b. 計測ピクセルの重複（URL・a8mat・a_id）
  const pixelKeys = [
    ...[...html.matchAll(/a8\.net\/0\.gif\?a8mat=([^"&\s]+)/g)].map((m) => `a8mat=${m[1]}`),
    ...[...html.matchAll(/i\.moshimo\.com\/af\/i\/impression\?a_id=(\d+)/g)].map((m) => `a_id=${m[1]}`),
  ];
  for (const k of new Set(pixelKeys)) {
    const n = pixelKeys.filter((x) => x === k).length;
    if (n > 1) errors.push(`${rel}: 計測ピクセル（${k}）が ${n} 回出ています`);
  }
  // c. バナーの広告 URL をバナーの外で使っていない
  for (const s of bannerMasters) {
    const marks = [s.affiliateUrl, s.trackingPixelUrl, ...[...s.bannerHtml.matchAll(/a8mat=([^"&\s]+)/g)].map((m) => `a8mat=${m[1]}`)]
      .filter(Boolean)
      .map(noScheme)
      .flatMap(withAmp);
    if (marks.some((u) => outside.includes(u))) errors.push(`${rel}: ${s.id} の広告 URL が発行コード（バナー・テキスト広告）の外（自作ボタンなど）で使われています`);
  }
  // d. ［PR］表記と実広告の有無
  const hrefs = [...html.matchAll(/href="([^"]*)"/gi)].map((m) => fullHref(decode(m[1])));
  const realAds = hrefs.filter((h) => adUrls.has(h)).length;
  const hasPr = html.includes("［PR］");
  // 運用画面と、［PR］表記の説明文があるだけのプライバシーポリシーは対象外
  if (rel.startsWith("ops-dashboard-7k9x/") || rel.startsWith("privacy/")) continue;
  if (realAds > 0 && !hasPr) errors.push(`${rel}: 実広告があるのに［PR］表記がありません`);
  if (realAds === 0 && hasPr) errors.push(`${rel}: 実広告が無いのに［PR］表記があります`);
}
console.log(`広告の検査: ${adCheckedPages} ページ・ASP の発行コード（300×250 バナー・テキスト広告）${bannerCount} 件（すべて発行どおり）`);

// 404 ページ
const notFound = path.join(DIST, "404.html");
let notFoundHtml = "";
try {
  notFoundHtml = readFileSync(notFound, "utf8");
} catch {
  errors.push("404.html がありません（src/pages/404.astro）。存在しない URL がトップページを HTTP 200 で返します");
}
if (notFoundHtml) {
  if (!/<meta name="robots" content="noindex/.test(notFoundHtml)) errors.push("404.html: noindex がありません");
  if (affiliateUrls.some((u) => notFoundHtml.includes(`href="${u.replace(/&/g, "&amp;")}"`) || notFoundHtml.includes(`href="${u}"`)))
    errors.push("404.html: アフィリエイトリンクを置かないこと");
  if (pixelUrls.some((u) => notFoundHtml.includes(u.replace(/&/g, "&amp;")) || notFoundHtml.includes(u)))
    errors.push("404.html: 計測ピクセルを置かないこと");
}

const withLink = articles.filter((a) => a.links > 0).length;
const rate = articles.length ? Math.round((withLink / articles.length) * 1000) / 10 : 100;
console.log(
  `ビルド検証: ${pages.length} ページ / 記事 ${articles.length} 本のうち実リンクあり ${withLink} 本（${rate}%）` +
    ` / 1 記事あたりの実リンク数 最小 ${articles.length ? Math.min(...articles.map((a) => a.links)) : 0}・平均 ${(articles.reduce((n, a) => n + a.links, 0) / (articles.length || 1)).toFixed(1)}`,
);
if (errors.length) {
  console.error(`\n✗ ${errors.length} 件の問題があります:`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
if (warnings.length) {
  console.warn(`⚠ ${warnings.length} 件の注意（エラーではありません）:`);
  for (const w of warnings) console.warn(`  - ${w}`);
}
if (noAffiliate) console.warn("⚠ 実アフィリエイトリンク（affiliateUrl）を持つサービスがまだありません。記事は公式サイトへの通常リンクのみで、［PR］・計測は出していません");
console.log(
  `✓ href="#" 0 件・計測ピクセルの重複 0 件・${rules ? "［PR］表記と実リンクの有無が全ページで一致" : noAffiliate ? "［PR］・sponsored なし" : "収益導線ゼロの記事 0 本"}・404 ページあり` +
    (banned.length ? "・禁止表現 0 件・注文前の注記あり" : "") +
    `・FAQPage 有効（${faqPages} ページ）・og:image と画像のリンク切れ 0 件・発行コード（バナー・テキスト広告）無改変・広告 URL の流用 0 件・［PR］と実広告が全ページで一致`,
);
