/**
 * 特徴タグ（FeatureTags.astro）の中身。マスターデータ（src/content/services）の客観的な記載だけから機械的に作る。
 * 届く形（冷凍弁当など）と注文の仕組み（回数の条件・メニューの選び方・都度購入など）だけを扱い、
 * 栄養・健康・効果・味に関わる言葉、優位・評価の言葉（No.1・最安・おすすめ など）は入れない。
 * 条件付きの記載（「一部キャンペーンを除く」「割引プランは条件あり」など）や否定の記載は拾わない。宅食サイト用（サイトごとに中身が違う）。
 */
import type { Service } from "./data";

export function serviceTags(s: Service): string[] {
  const tags: string[] = [];
  const c = s.category;
  if (/離乳食/.test(c)) tags.push("離乳食");
  else if (/幼児食/.test(c)) tags.push("幼児食");
  else if (/^冷凍弁当/.test(c)) tags.push("冷凍弁当");
  else if (/ミールキット/.test(c)) tags.push("ミールキットあり");
  else if (/冷凍おかず|冷凍惣菜/.test(c)) tags.push("冷凍おかず");
  else if (/^冷蔵/.test(c)) tags.push("冷蔵で届く");
  else if (/冷凍/.test(c)) tags.push("冷凍で届く");

  const sub = s.subscription;
  if (
    /継続回数の(条件|制限)[^。]*なし|回数の縛りなし|解約縛り・違約金なし|最低回数なし|契約期間の条件なし/.test(sub) &&
    !/除く|条件あり|継続が条件|お届けが条件|継続割/.test(sub)
  )
    tags.push("回数縛りなし");
  if (/自分で選べる|自分で選ぶ|自分で選んで|自由に選べ|自由に組み合わせ|選べるセット|入れ替えできる|組み合わせを選ぶ/.test(s.menu) && !/選べない|不可/.test(s.menu))
    tags.push("メニューを選べる");
  if (/都度購入|単品購入|都度の通常便|1回だけの注文|定期か都度/.test(sub) && !/都度購入なし|定期購入のみ|定期配送のみ/.test(sub)) tags.push("都度購入できる");
  if (/お試しセット|おためしセット|お試し：|お試し割|お試し注文/.test(s.trial) && !/販売はございません|記載なし|記載はなし/.test(s.trial)) tags.push("お試しセットあり");
  return [...new Set(tags)];
}
