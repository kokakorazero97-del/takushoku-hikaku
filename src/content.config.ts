import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

/** 宅食・冷凍弁当サービスのマスターデータ（価格・送料・栄養の基準はここだけを正とし、記事側には書かない） */
const services = defineCollection({
  loader: glob({
    pattern: "**/*.json",
    base: "./src/content/services",
    generateId: ({ data, entry }) => String(data.id ?? entry.replace(/\.json$/, "")),
  }),
  schema: z.object({
    id: z.string(),
    name: z.string(),
    /** 運営会社 */
    company: z.string(),
    /** 種類（冷凍弁当・冷凍おかず・ミールキット など） */
    category: z.string(),
    /** 1食あたりの価格の目安（税込/税抜・送料込みかどうかも書く） */
    pricePerMeal: z.string(),
    /** 1食あたりの最安値（円・並べ替え用。公式に無ければ省略） */
    priceMinPerMeal: z.number().optional(),
    /** 1回に届く食数・セット */
    setSizes: z.string(),
    /** 送料の目安 */
    shippingFee: z.string(),
    /** 公式が示している栄養の基準（糖質・塩分・たんぱく質・カロリーなど）。効果・効能は書かない */
    nutrition: z.string(),
    /** メニュー数・自分で選べるか */
    menu: z.string(),
    /** 初回割引・お試しの有無（内容は時期で変わるので、金額や割引率は書かない） */
    trial: z.string(),
    /** 定期便・都度購入・スキップ・解約のルール */
    subscription: z.string(),
    /** 向いている人（一人暮らし・共働き など。健康上の効果を示す言い方はしない） */
    targetUsers: z.array(z.string()),
    features: z.array(z.string()),
    pros: z.array(z.string()),
    cons: z.array(z.string()),
    affiliateUrl: z.string(),
    trackingPixelUrl: z.string().optional().default(""),
    /** 任意: ASP が発行したバナー広告の HTML（改変せずにそのまま出す。計測ピクセルを含む）。affiliateUrl / trackingPixelUrl はこの中の値と同じにする */
    bannerHtml: z.string().optional(),
    bannerSize: z.string().optional(),
    /**
     * 任意: ASP が発行したテキスト広告の HTML（リンク＋1×1 計測ピクセル）。改変せずにそのまま出す（ボタン風の見た目は外側の CSS だけで付ける）。
     * 固定文言の素材は発行どおりの文言、自由テキストの素材は文言だけを差し替える。affiliateUrl / trackingPixelUrl はこの中の値と同じにする
     */
    textAdHtml: z.string().optional(),
    badgeText: z.string().optional().default(""),
    /** 小さいほど上位に表示する */
    priority: z.number(),
    summary: z.string().optional(),
    /** 価格・仕様を公式サイトで確認した日 */
    priceCheckedAt: z.string().optional(),
    /** 公式サイトの URL（アフィリエイトリンクが無いあいだ、ボタンはここを案内する。PR 表記・計測なし） */
    officialUrl: z.url(),
    /** 任意: 料金比較グラフ・診断カード用の数値（円・税込）。unitYen が無いサービスは「要見積もり・条件により変動」の注釈枠に出す */
    costInputs: z
      .object({
        unitYen: z.number().optional(),
        shippingYen: z.number().optional(),
        menuCount: z.number().optional(),
        basis: z.string(),
      })
      .optional(),
    /** 事実を確認した公式ページ */
    sourceUrls: z.array(z.url()).default([]),
    /** 任意: アフィリエイトリンクが無いサービスのボタンで代わりに案内する一括比較・相談サービスの id */
    fallbackServiceId: z.string().optional(),
    /** system: 比較対象 / related: 比較対象ではない関連サービス（relatedKeywords に合う記事の「関連サービス」枠にだけ出す） */
    group: z.enum(["system", "related"]).default("system"),
    relatedKeywords: z.array(z.string()).default([]),
    /** 任意: 実リンクのボタン文言 */
    ctaLabel: z.string().optional(),
    /** 任意: 比較表など狭い枠の実リンクのボタン文言（無ければ「公式サイトを見る」）。リンク先が一部の商品（例: Kit Oisix）のときに商品名を明記する */
    ctaLabelShort: z.string().optional(),
    /** 実リンクのボタンの直上に出す短い説明。マスターの事実と一致する内容だけ。末尾に［PR］を自動で付ける */
    ctaNote: z.string().optional(),
  }),
});

/** 読者タイプ別・悩み別の比較記事（targetIndustry は読者タイプ: 一人暮らし・共働き など） */
const textItem = z.object({ title: z.string(), description: z.string() });

/** 記事の 5 段構成（読者の悩み → 結論と選び方の3基準 → 利用シーン別の料金試算 → 注文前の注意点 → FAQ）の任意項目。古い記事には無い */
const fivePart = {
  /** 1. 読者の悩み・利用背景（どんな暮らし方で課題が起きやすいか） */
  concerns: z.array(textItem).default([]),
  /** 2. 結論（1〜2 文） */
  conclusionSummary: z.string().optional(),
  /** 3. 料金シミュレーションの補足（数字は書かない。数字はマスターデータから計算して表示） */
  scenarioNote: z.string().optional(),
  /** 4. 注文・定期の申し込み前に確認すべき注意点 */
  precautions: z.array(textItem).default([]),
};

const comparisons = defineCollection({
  loader: glob({
    pattern: "**/*.json",
    base: "./src/content/comparisons",
    generateId: ({ data, entry }) => String(data.slug ?? entry.replace(/\.json$/, "")),
  }),
  schema: z.object({
    slug: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string(),
    metaDescription: z.string(),
    targetIndustry: z.string(),
    updatedAt: z.string(),
    introText: z.string(),
    recommendedServiceIds: z.array(z.string()).min(1),
    customComparisonPoints: z.array(
      z.object({
        title: z.string(),
        description: z.string(),
      }),
    ),
    /** 任意: この記事の読者に向けた各サービスのおすすめ理由（無ければサービスの pros を使う） */
    serviceReasons: z
      .array(z.object({ serviceId: z.string(), reason: z.string() }))
      .optional()
      .default([]),
    faqs: z.array(z.object({ question: z.string(), answer: z.string() })).default([]),
    conclusionText: z.string(),
    /** 任意: 生成元キーワード（自動生成記事） */
    keyword: z.string().optional(),
    ...fivePart,
  }),
});

const faqItem = z.object({ question: z.string(), answer: z.string() });

/** 2 社比較記事（/vs/[slug]/）。料金・スペックはマスターデータから表示し、記事側には書かない */
const versus = defineCollection({
  loader: glob({
    pattern: "**/*.json",
    base: "./src/content/versus",
    generateId: ({ data, entry }) => String(data.slug ?? entry.replace(/\.json$/, "")),
  }),
  schema: z.object({
    slug: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string(),
    metaDescription: z.string(),
    updatedAt: z.string(),
    /** 比較する 2 社の id（順番どおりに表示する） */
    serviceIds: z.array(z.string()).length(2),
    introText: z.string(),
    /** 結論サマリー: 「{focus}なら {serviceId}」を 2 社ぶん */
    verdicts: z.array(z.object({ serviceId: z.string(), focus: z.string(), reason: z.string() })),
    /** 2. 選び方の3基準（任意。古い記事には無い） */
    criteria: z.array(textItem).default([]),
    /** 項目別の違い */
    differences: z.array(textItem),
    /** それぞれに向いている人 */
    suitableFor: z.array(z.object({ serviceId: z.string(), points: z.array(z.string()) })),
    faqs: z.array(faqItem).default([]),
    conclusionText: z.string(),
    keyword: z.string().optional(),
    ...fivePart,
  }),
});

/** 選び方・悩み解決ガイド記事（/guide/[slug]/） */
const guides = defineCollection({
  loader: glob({
    pattern: "**/*.json",
    base: "./src/content/guides",
    generateId: ({ data, entry }) => String(data.slug ?? entry.replace(/\.json$/, "")),
  }),
  schema: z.object({
    slug: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string(),
    metaDescription: z.string(),
    updatedAt: z.string(),
    /** テーマの短い分類（選び方 / 一人暮らし / 栄養の基準 など） */
    topic: z.string(),
    /** 糖質・塩分・たんぱく質など栄養の基準を扱う記事なら true（「持病・食事制限・アレルギーは医師・管理栄養士に相談」の注記を出す） */
    healthTopic: z.boolean().optional().default(false),
    /** 結論・全体像 */
    introText: z.string(),
    /** 2. 選び方の3基準（任意。古い記事には無い） */
    criteria: z.array(textItem).default([]),
    /** 進め方のステップ・チェックリスト */
    steps: z.array(textItem),
    /** よくある失敗と注意点 */
    pitfalls: z.array(textItem),
    /** 相性の良いサービス（ページでは実リンクのある案件を先に並べる） */
    recommendedServiceIds: z.array(z.string()).min(1),
    serviceReasons: z
      .array(z.object({ serviceId: z.string(), reason: z.string() }))
      .optional()
      .default([]),
    faqs: z.array(faqItem).default([]),
    conclusionText: z.string(),
    keyword: z.string().optional(),
    ...fivePart,
  }),
});

export const collections = { services, comparisons, versus, guides };
