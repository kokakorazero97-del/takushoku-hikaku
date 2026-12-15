import type { Service } from "./data";

/** 比較表・サービスページに出すスペックの行（ラベルと値）。表示はすべてここから作る */
export const SPEC_ROWS: { label: string; value: (s: Service) => string }[] = [
  { label: "種類", value: (s) => s.category },
  { label: "1食あたりの価格", value: (s) => s.pricePerMeal },
  { label: "セットの食数", value: (s) => s.setSizes },
  { label: "送料", value: (s) => s.shippingFee },
  { label: "栄養の基準", value: (s) => s.nutrition },
  { label: "メニュー", value: (s) => s.menu },
  { label: "初回・お試し", value: (s) => s.trial },
  { label: "定期便・スキップ", value: (s) => s.subscription },
];

/** カードなど狭い場所で出す主な行 */
export const CARD_ROWS = SPEC_ROWS.filter((r) => ["1食あたりの価格", "セットの食数", "送料"].includes(r.label));

/** 価格・送料・メニュー・栄養成分・アレルギー情報の注記（全記事・比較表に出す。verify-dist.mjs が存在を検査する） */
export const FOOD_NOTICE =
  "価格・送料・メニュー・栄養成分・アレルギー情報は変更される場合があります。注文前に必ず各社公式サイトで最新情報をご確認ください。";
