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

// ---------- 利用シーン別の料金シミュレーション（CostScenarios.astro） ----------

export const SCENARIO_TEXT = {
  title: "利用シーン別の料金シミュレーション（1か月の目安）",
  formula:
    "公式サイトに記載の料金（マスターデータの1食あたりの価格・送料）から、「1食あたりの価格×1か月の食数＋送料×配送回数」で計算した目安です。1か月を4週とし、配送は12食ごとに1回（12食前後のセットを必要な数だけ注文した場合）の単純計算です。",
  footnote:
    "※ 税込の価格で計算しています。セットの食数・地域・初回割引・定期の割引で変わるため、注文前に必ず各社公式サイトで最新情報をご確認ください。",
};

export const SCENARIOS = [
  { id: "week-3", label: "週3回（月12食）", note: "平日の夕食を週3回置き換え", meals: 12 },
  { id: "week-5", label: "週5回（月20食）", note: "平日の夕食をすべて置き換え", meals: 20 },
] as const;

export function scenarioCost(s: Service, id: string): { amount: number; partial?: string } | undefined {
  const sc = SCENARIOS.find((x) => x.id === id);
  const c = s.costInputs;
  if (!sc || !c || c.unitYen === undefined) return undefined;
  const deliveries = Math.ceil(sc.meals / 12);
  return {
    amount: c.unitYen * sc.meals + (c.shippingYen ?? 0) * deliveries,
    partial: c.shippingYen === undefined ? "送料（地域により異なる）" : undefined,
  };
}

// ---------- 注文前に確認したいポイント（PreContractChecklist.astro） ----------

const TO_CHECK = "公式サイトで要確認";
const point = (label: string, value: string | undefined) => ({ label, value: value?.trim() || TO_CHECK, unknown: !value?.trim() });

/** サービスごとの確認ポイント（マスターデータの事実。無い項目は「公式サイトで要確認」） */
export function checkpoints(s: Service) {
  return [
    point("初回・お試し", s.trial),
    point("定期・スキップ・解約", s.subscription),
    point("送料", s.shippingFee),
    point("セットの食数", s.setSizes),
  ];
}

/** どのサービスでも注文前に確かめたいこと（事実の断定ではなく、確認する項目） */
export const GENERAL_CHECKS = [
  "冷凍庫の空き容量（届く箱・容器のサイズと、一度に届く食数）",
  "定期便のスキップ・停止・解約の締切日と、初回分の変更・キャンセルの可否",
  "配送できない地域や受け取り方法（宅配ボックスの可否・時間指定）",
  "アレルギーや食事の制限がある場合は、原材料・栄養成分を商品ページで確認し、必要に応じてサービスや医師・管理栄養士に相談する",
  "送料無料の条件と、地域ごとの送料",
];

// ---------- 申し込みから利用開始までの流れ（PreContractChecklist.astro のステップ図） ----------

/** 一般的な進め方（特定のサービスの手順ではない）。サービスごとの手順は公式サイトで確認する */
export const FLOW = {
  title: "注文から受け取り・定期便までの流れ（一般的な進め方）",
  note: "※ 一般的な進め方の目安です。注文方法・締切日・お届けの日数はサービスにより異なるため、各社公式サイトでご確認ください。",
  steps: [
    { title: "食数と冷凍庫を確認", detail: "1週間に使う食数と、冷凍庫に入る量（箱・容器のサイズ）を確かめる" },
    { title: "お試し・初回を注文", detail: "初回セットやお試しの条件（定期の縛り・送料）を確認して注文する" },
    { title: "受け取り・冷凍保存", detail: "受け取り方法と日時を指定し、届いたらすぐ冷凍庫へ入れる" },
    { title: "定期便を設定", detail: "お届けの間隔・食数と、スキップ・変更の締切日を確かめる" },
    { title: "続ける・止める", detail: "合わなければ締切日までにスキップや解約の手続きをする" },
  ],
};

// ---------- 図解・アイキャッチ（og-image.ts・SceneIllustration.astro） ----------

/** サイトのアクセント色（OGP 画像の装飾。イラストの色は site-ops/tools/gen-illustrations.mjs と同じ） */
/** OGP・装飾の色（site-ops/DESIGN-SYSTEM.md の宅食パレット。global.css の @theme と同じ値） */
export const VISUAL = {
  accent: "#b7791f",
  accentLight: "#f5efe3",
  brand: "#2f5b3a",
  brandDark: "#1f3b27",
  brandLight: "#f5efe3",
  brandLight2: "#dfeadb",
};

/**
 * 記事に差し込むイラスト（public/images/illustrations/<file>.webp）。SceneIllustration が、差し込む場所（slot）と
 * 周りの文章のキーワードで選ぶ（1 ページで同じ絵は 1 回まで）。料理の写真風の絵は使わず、キャプション・alt は
 * 客観的な説明だけにする（効果・健康・味の評価に当たる言葉を書かない）。
 */
export const ILLUSTRATIONS: { file: string; alt: string; caption: string; keywords: RegExp; slots: string[] }[] = [
  { file: "takushoku-freezer", alt: "冷凍庫の引き出しに冷凍弁当をしまう女性のイラスト", caption: "冷凍庫の空き容量と容器のサイズを確認するイメージ", keywords: /冷凍庫|保存|容量|収納|サイズ|スペース|まとめ買い|再冷凍|賞味期限/g, slots: ["criteria", "body"] },
  { file: "takushoku-menu", alt: "タブレットでメニューと栄養成分表示を確認する女性のイラスト", caption: "メニューの種類や栄養成分表示を見比べて選ぶイメージ", keywords: /献立|メニュー|種類|飽き|選べ|おまかせ|栄養成分|カロリー|エネルギー|塩分|食塩|糖質|たんぱく質|表示|選び方/g, slots: ["criteria", "body"] },
  { file: "takushoku-delivery", alt: "玄関で配達員から冷凍便の箱を受け取る女性のイラスト", caption: "定期便のお届け日・送料・スキップの締切を確認するイメージ", keywords: /定期|配送|お届け|スキップ|頻度|送料|受け取り|配達|エリア/g, slots: ["criteria", "body"] },
  { file: "takushoku-dining", alt: "温めた宅配弁当をテーブルで食べる女性のイラスト", caption: "電子レンジで温めて、そのまま食卓に出すイメージ", keywords: /電子レンジ|温め|レンジ|時短|手軽|手間|忙しい|一人暮らし|単身|家族|味|食卓|夕食|ランチ/g, slots: ["criteria", "body"] },
  { file: "takushoku-checklist", alt: "チェックリストを手に注文内容を確認する女性のイラスト", caption: "定期便の条件・解約方法・送料を注文前に確認するイメージ", keywords: /契約|解約|確認|注意|チェック|条件|締切|手順|準備/g, slots: ["checklist"] },
];

/** トップページのメインビジュアル（無ければ ILLUSTRATIONS の先頭から有るものを使う） */
export const HERO_ILLUSTRATION = { file: "takushoku-hero", alt: "キッチンで電子レンジから冷凍弁当を取り出す女性のイラスト" };

/** 「読者の悩み」吹き出しの人物（無ければ従来の記号アイコン） */
export const WORRY_AVATAR = { file: "takushoku-worry", alt: "献立や買い出しに悩む女性のイラスト" };
