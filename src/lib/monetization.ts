/**
 * 記事ページの収益導線（関連サービス枠・第3の選択肢カード）を決める。
 * 記事ページと運用ステータス（ops-stats.ts）の両方がこれを使うので、管理画面の「掲載記事数」は実際の出力と一致する。
 *
 * ルール（誤認を招かないこと）:
 * - 関連サービスは比較対象ではない別サービスとして「関連サービス［PR］」枠に出す（比較表・評価には混ぜない）
 * - 第3の選択肢カードは、記事で比較・紹介しているサービスに実リンクが 1 つも無いときだけ、
 *   記事の比較対象とは別のサービスであることを明記して出す。リンク未設定のサービスのボタンを別サービスへ飛ばすことはしない
 */
import { hasAffiliateLink, type Comparison, type Guide, type Service, type Versus } from "./data";

/**
 * 文脈ごとの関連サービス（上から順に判定し、最初に当てはまったルールを使う）。
 * 宅食サイトでは関連サービス・第3の選択肢はまだ無い（ASP 提携が決まったら追加する）。空なら何も出さない
 */
const RELATED_RULES: { name: string; pattern: RegExp; ids: string[] }[] = [];
/** どのルールにも当てはまらないときの関連サービス */
const DEFAULT_RELATED_IDS: string[] = [];
/** 第3の選択肢として紹介するサービスの id（空なら出さない） */
const ALTERNATIVE_SERVICE_ID = "";

/**
 * 文脈に合う関連サービスを limit 件（既定 2 件）選ぶ。
 * ルールで選んだサービスに実リンクが無い・存在しない場合は既定の組み合わせで埋めるので、
 * 実リンクのある関連サービスが 1 件以上あれば必ず 1 件以上返る。
 */
export function pickRelatedFor(related: Service[], context: string, limit = 2): Service[] {
  const byId = new Map(related.filter(hasAffiliateLink).map((s) => [s.id, s]));
  const rule = RELATED_RULES.find((r) => r.pattern.test(context));
  const ids = [...(rule?.ids ?? []), ...DEFAULT_RELATED_IDS, ...byId.keys()];
  const picked: Service[] = [];
  for (const id of ids) {
    const s = byId.get(id);
    if (s && !picked.includes(s)) picked.push(s);
    if (picked.length >= limit) break;
  }
  return picked;
}

/** 記事で比較・紹介しているサービスに実リンクが 1 つも無いとき、第3の選択肢として出すサービス（出さないときは undefined） */
export function alternativeFor(services: Service[], map: Map<string, Service>): Service | undefined {
  if (services.some(hasAffiliateLink)) return undefined;
  const alt = map.get(ALTERNATIVE_SERVICE_ID);
  return alt && hasAffiliateLink(alt) && !services.includes(alt) ? alt : undefined;
}

/** 記事タイプごとの関連サービス選び（ページと集計で同じ文脈を使う） */
export const relatedForComparison = (c: Comparison, related: Service[]) =>
  pickRelatedFor(related, `${c.keyword ?? ""} ${c.title} ${c.targetIndustry}`);

export const relatedForVersus = (v: Versus, related: Service[]) =>
  pickRelatedFor(related, `${v.keyword ?? ""} ${v.title}`);

export const relatedForGuide = (g: Guide, related: Service[]) =>
  pickRelatedFor(related, `${g.keyword ?? ""} ${g.title} ${g.topic}`);
