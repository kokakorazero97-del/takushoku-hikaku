/**
 * 記事の共通パーツ（料金比較グラフ・タイプ別の診断カード・FAQ の自動組み立て）のサイト別ロジック。
 * 部品（src/components/CostComparisonChart.astro / QuickPickCards.astro / FaqSection.astro）は 3 サイトで同じで、
 * 計算式・見出し・FAQ の材料だけをこのファイルで変える。文言はマスターデータの事実だけで作り、
 * 優位・順位（人気・No.1・選ばれている など）・効能（痩せる・治る など）・体験談は使わない。
 *
 * 宅食: 月 12 食（週 3 回）利用した場合の月額の目安 = 1 食単価 × 12 + 送料 1 回分
 *   （マスターの costInputs。12 食に近いセットの公式の価格。1 食単価で表せないサービスは注釈枠に回す）
 */
import type { Service } from "./data";

export type ArticleKind = "comparison" | "versus" | "guide";
type Faq = { question: string; answer: string };

export const MEALS = 12;
export const formatYen = (n: number) => `${Math.round(n).toLocaleString("ja-JP")}円`;

export const COST_CHART = {
  title: `月${MEALS}食（週3回）利用した場合の月額の目安`,
  formula: `公式サイトに記載の料金から「1食あたりの価格×${MEALS}食＋送料1回分」で計算した目安です（各サービスの計算の元は棒の下に記載）。`,
  footnote:
    "※ 税込の価格で計算しています。セットの食数・地域・初回割引・定期の割引で変わるため、注文前に必ず各社公式サイトで最新情報をご確認ください。",
};

/** グラフの対象（関連サービスは比べる対象が違うので除く） */
export const costTargets = (services: Service[]) => services.filter((s) => s.group !== "related");

export function estimateCost(s: Service): { service: Service; amount: number; partial?: string; basis: string } | undefined {
  const c = s.costInputs;
  if (!c || c.unitYen === undefined) return undefined;
  return {
    service: s,
    amount: c.unitYen * MEALS + (c.shippingYen ?? 0),
    partial: c.shippingYen === undefined ? "送料（地域により異なる）" : undefined,
    basis: c.basis,
  };
}

const products = (services: Service[]) => costTargets(services).filter((s) => s.costInputs);
const end = (t: string | undefined) => (t ?? "").replace(/[。．]+$/, "");
const first = (t: string) => end(t.split("。")[0]);
const hasTrial = (s: Service) => /お試し|初回/.test(s.trial) && !/記載なし/.test(s.trial);
const NO_LOCK =
  /縛りなし|解約金なし|違約金なし|最低回数なし|制限・解約金なし|契約期間の条件なし|自動で定期にはならない|自動登録されない|1回だけで停止・解約できる/;
const easyStart = (s: Service) => Number(hasTrial(s)) + Number(NO_LOCK.test(`${s.trial}${s.subscription}`));

export function quickPicks(services: Service[]) {
  const pool = products(services);
  const picks: { heading: string; service: Service; facts: string[] }[] = [];
  const used = new Set<string>();
  const take = (heading: string, s: Service | undefined, facts: (s: Service) => string[]) => {
    if (!s) return;
    used.add(s.id);
    picks.push({ heading, service: s, facts: facts(s) });
  };
  const costs = pool.map((s) => estimateCost(s)).filter((x) => x !== undefined && !x.partial);
  const low = Math.min(...costs.map((c) => c!.amount));
  const cheapest = costs.filter((c) => c!.amount === low);
  take("月の食費の目安を抑えたいなら", cheapest[0]?.service, (s) => [
    `月${MEALS}食の目安 ${formatYen(low)}`,
    s.costInputs!.basis,
  ]);
  const wide = pool
    .filter((s) => !used.has(s.id) && s.costInputs?.menuCount)
    .sort((a, b) => b.costInputs!.menuCount! - a.costInputs!.menuCount!)[0];
  take("メニューの選択肢の広さを重視するなら", wide, (s) => [first(s.menu)]);
  const easy = pool
    .filter((s) => !used.has(s.id) && easyStart(s) > 0)
    .sort((a, b) => easyStart(b) - easyStart(a))[0];
  take("まずはリスクを抑えて試したいなら", easy, (s) => [first(s.trial), first(s.subscription)]);
  return picks;
}

const CHECK = "注文前に必ず各社公式サイトで最新情報をご確認ください。";

/** 記事に FAQ が無いときに、登場サービスのマスターデータから組み立てる Q&A（3 問） */
export function fallbackFaqs(_kind: ArticleKind, services: Service[]): Faq[] {
  const list = (products(services).length ? products(services) : services).slice(0, 3);
  if (!list.length) return [];
  const names = list.map((s) => s.name).join("・");
  return [
    {
      question: `${names}の1食あたりの価格はいくらですか？`,
      answer: list.map((s) => `${s.name}：${end(s.pricePerMeal)}。`).join("") + CHECK,
    },
    {
      question: `${names}の送料はいくらですか？`,
      answer: list.map((s) => `${s.name}：${end(s.shippingFee)}。`).join("") + CHECK,
    },
    {
      question: "お試しはできますか？定期便の回数の縛りはありますか？",
      answer: list.map((s) => `${s.name}：${end(s.trial)}。${first(s.subscription)}。`).join("") + CHECK,
    },
  ];
}
