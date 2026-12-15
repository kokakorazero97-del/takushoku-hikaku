import { getCollection, type CollectionEntry } from "astro:content";

export type Service = CollectionEntry<"services">["data"];
export type Comparison = CollectionEntry<"comparisons">["data"];

export const SITE_NAME = "宅食・冷凍弁当比較ナビ";
/** ヘッダーなど狭い場所で使う短いサイト名 */
export const SITE_SHORT_NAME = "宅食・冷凍弁当比較ナビ";
/**
 * 一括比較・無料相談の案件（実リンク）の id。まだ無いので空文字。
 * A8 などで比較・相談系の案件を登録したら、その id を入れると仮枠サービスのボタンがそこへ誘導される。
 */
export const CONSULT_SERVICE_ID = "";

/**
 * 表示順に並べたサービス一覧: 比較対象（system）→ 関連サービス、その中で実リンク設定済み → priority 昇順。
 * 実リンクのあるサービスが比較表・サービス一覧の先頭に来る（掲載順の考え方は比較表の下に明記している）
 */
export async function getServices(): Promise<Service[]> {
  const entries = await getCollection("services");
  const groupRank = (s: Service) => (s.group === "related" ? 1 : 0);
  return entries
    .map((e) => e.data)
    .sort(
      (a, b) =>
        groupRank(a) - groupRank(b) ||
        Number(hasAffiliateLink(b)) - Number(hasAffiliateLink(a)) ||
        a.priority - b.priority,
    );
}

/** 比較対象の宅食サービス（比較表・サービス一覧・記事の推薦に使う） */
export async function getSystemServices(): Promise<Service[]> {
  return (await getServices()).filter((s) => s.group === "system");
}

/** 比較対象ではない関連サービス（ミールキット・食材宅配など。現在は無し） */
export async function getRelatedServices(): Promise<Service[]> {
  return (await getServices()).filter((s) => s.group === "related");
}

export async function getServiceMap(): Promise<Map<string, Service>> {
  const services = await getServices();
  return new Map(services.map((s) => [s.id, s]));
}

/** 新しい順の比較記事一覧 */
export async function getComparisons(): Promise<Comparison[]> {
  const entries = await getCollection("comparisons");
  return entries
    .map((e) => e.data)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.slug.localeCompare(b.slug));
}

/** 記事の recommendedServiceIds をサービスへ解決する（存在しない ID・重複は捨てる） */
export function resolveServices(ids: string[], map: Map<string, Service>): Service[] {
  const seen = new Set<string>();
  const result: Service[] = [];
  for (const id of ids) {
    const s = map.get(id);
    if (s && !seen.has(id)) {
      seen.add(id);
      result.push(s);
    }
  }
  return result;
}

/** アフィリエイトリンクが設定済みか（仮枠の "#" は false） */
export function hasAffiliateLink(s: Service): boolean {
  return /^https?:\/\//.test(s.affiliateUrl);
}

/**
 * アフィリエイトリンクが無いサービスのボタンで代わりに案内する一括比較・相談サービス。
 * サービスの fallbackServiceId → CONSULT_SERVICE_ID の順に、実リンクのあるものを返す（無ければ undefined）
 */
/** 実アフィリエイトリンクを持つサービスが 1 社でもあるか（無い間は［PR］表記・広告の注記を出さない） */
export async function siteHasAffiliate(): Promise<boolean> {
  return (await getServices()).some(hasAffiliateLink);
}

/**
 * そのページに出すサービスの中に、実リンク（またはそこへ誘導する一括相談の仮枠）があるか。
 * ある場合だけ記事冒頭に「［PR］本記事にはアフィリエイト広告が含まれます」を出す（実リンク 0 件のページには出さない）
 */
export function pageHasAffiliate(services: (Service | undefined)[], map: Map<string, Service>): boolean {
  return services.some((s) => s && (hasAffiliateLink(s) || consultFallbackFor(s, map) !== undefined));
}

export function consultFallbackFor(s: Service, map: Map<string, Service>): Service | undefined {
  if (hasAffiliateLink(s)) return undefined;
  for (const id of [s.fallbackServiceId, CONSULT_SERVICE_ID]) {
    const target = id ? map.get(id) : undefined;
    if (target && hasAffiliateLink(target)) return target;
  }
  return undefined;
}

export function formatDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${y}年${Number(m)}月${Number(d)}日`;
}

export type Versus = CollectionEntry<"versus">["data"];
export type Guide = CollectionEntry<"guides">["data"];

const byUpdatedDesc = <T extends { updatedAt: string; slug: string }>(a: T, b: T) =>
  b.updatedAt.localeCompare(a.updatedAt) || a.slug.localeCompare(b.slug);

/** 新しい順の 2 社比較記事 */
export async function getVersus(): Promise<Versus[]> {
  return (await getCollection("versus")).map((e) => e.data).sort(byUpdatedDesc);
}

/** 新しい順のガイド記事 */
export async function getGuides(): Promise<Guide[]> {
  return (await getCollection("guides")).map((e) => e.data).sort(byUpdatedDesc);
}

/** 記事タイプごとの表示名と URL */
export const ARTICLE_TYPES = {
  comparison: { label: "タイプ別比較", path: (slug: string) => `/compare/${slug}/` },
  versus: { label: "2社徹底比較（VS）", path: (slug: string) => `/vs/${slug}/` },
  guide: { label: "選び方ガイド", path: (slug: string) => `/guide/${slug}/` },
} as const;
export type ArticleType = keyof typeof ARTICLE_TYPES;

/** 実リンクのある案件を先に（それ以外の順番は保つ） */
export function monetizedFirst(services: Service[]): Service[] {
  return [...services].sort((a, b) => Number(hasAffiliateLink(b)) - Number(hasAffiliateLink(a)));
}

/** 指定したサービスを多く含む記事ほど上に並べる（同点は元の順＝新しい順） */
export function rankByServices<T>(items: T[], idsOf: (x: T) => string[], ids: string[], limit: number): T[] {
  const score = (x: T) => idsOf(x).filter((id) => ids.includes(id)).length;
  return items
    .map((x, i) => ({ x, i, s: score(x) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((v) => v.x);
}
