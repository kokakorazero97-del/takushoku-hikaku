#!/usr/bin/env node
/**
 * キーワードキューから未生成（status: "pending"）のキーワードを取り出し、Gemini API で記事 JSON を生成して保存する。
 * 記事タイプ（キューの articleType。未指定は "comparison"）:
 *   - comparison: 読者タイプ×悩みの比較記事 → src/content/comparisons/（/compare/[slug]/）
 *   - versus:     2 社比較記事（serviceIds で 2 社を指定）→ src/content/versus/（/vs/[slug]/）
 *   - guide:      選び方・悩み解決ガイド → src/content/guides/（/guide/[slug]/）
 * 1 回の実行で、pending が残っているタイプからラウンドロビンで 1 件ずつ選ぶ（枯れたタイプは飛ばす）。
 *
 * 使い方:
 *   GEMINI_API_KEY=xxx node scripts/generate-content.mjs            # 3 件生成
 *   GEMINI_API_KEY=xxx node scripts/generate-content.mjs --count=1  # 件数を指定
 *   node scripts/generate-content.mjs --dry-run                     # API を呼ばず、選ばれるキーワードとプロンプトを表示
 *   node scripts/generate-content.mjs --lint                        # 公開済みの全記事を下のチェックにかける
 *
 * ハルシネーション・コンプライアンス対策（どのタイプにも適用。引っかかったら不採用にして 1 回だけ作り直す）:
 *   - 価格・送料・割引率: サービスのマスターデータ（src/content/services/*.json）にある値と完全に一致するものだけ
 *   - 栄養の数値（g・kcal・mg）: マスターデータにある値と完全に一致するものだけ
 *   - 効能・効果の断定や暗示（痩せる・病気が治る・血糖値が下がる・医学的効果など。薬機法・健康増進法・景品表示法）、
 *     体験談の捏造（実際に食べてみた・美味しかった・筆者が注文した など）、根拠のない順位（人気No.1・売上1位・選ばれている など）:
 *     scripts/compliance-rules.json の bannedPatterns。マスターデータに同じ語があっても不可（verify-dist.mjs も全ページで検査する）
 *   - マスターに無いサポート形態・品質の主張・誇大表現: 記事に出てくるサービスのマスターに書かれていない限り不可
 */
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVICES_DIR = path.join(ROOT, "src/content/services");
const QUEUE_PATH = path.join(ROOT, "scripts/keywords-queue.json");
const RULES_PATH = path.join(ROOT, "scripts/compliance-rules.json");

// gemini-2.5-flash は新規ユーザーに提供されなくなった（2026-12 に 404）ため 3.5-flash-lite を既定にする。
// 別のモデルを試すときは環境変数 GEMINI_MODEL で上書きする
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
/**
 * 一括比較・無料相談の案件（実リンク）の id。まだ無いので空文字（src/lib/data.ts と同じ値にする）。
 * 空なら記事の先頭固定はせず、締めは各社の初回セット・お試しの有無やプランの条件を公式サイトで確かめる流れにする
 */
const CONSULT_SERVICE_ID = "";
const AREA = "宅食・冷凍弁当サービス";
/** この回数失敗したキーワードは "failed" にして、次回以降のキューを詰まらせない */
const MAX_ATTEMPTS = 3;
/** ラウンドロビンの順番 */
const TYPE_ORDER = ["comparison", "versus", "guide"];

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const countArg = args.find((a) => a.startsWith("--count="));
const COUNT = countArg ? Math.max(1, Number(countArg.split("=")[1]) || 3) : 3;

// ---------- データ読み込み ----------

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function loadServices() {
  const files = (await readdir(SERVICES_DIR)).filter((f) => f.endsWith(".json"));
  const services = await Promise.all(files.map((f) => readJson(path.join(SERVICES_DIR, f))));
  // 関連サービス（group: "related"）は比較対象ではないので、記事の生成・チェックには使わない
  return services.filter((s) => (s.group ?? "system") === "system").sort((a, b) => a.priority - b.priority);
}

async function existingSlugs(dir) {
  if (!existsSync(dir)) return new Set();
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  return new Set(files.map((f) => f.replace(/\.json$/, "")));
}

/** 日本時間の今日（YYYY-MM-DD） */
function todayJst() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

const typeOf = (item) => item.articleType ?? "comparison";

/** pending からタイプごとに 1 件ずつ順番に選ぶ（どれかが枯れたら残りのタイプで埋める） */
function pickTargets(queue, count) {
  const pools = Object.fromEntries(
    TYPE_ORDER.map((t) => [t, queue.filter((q) => q.status === "pending" && typeOf(q) === t)]),
  );
  const picked = [];
  for (let i = 0; picked.length < count && TYPE_ORDER.some((t) => pools[t].length); i++) {
    const pool = pools[TYPE_ORDER[i % TYPE_ORDER.length]];
    if (pool.length) picked.push(pool.shift());
  }
  return picked;
}

// ---------- プロンプト（共通） ----------

function serviceFactSheet(services) {
  return services
    .map((s) =>
      [
        `### id: ${s.id} / ${s.name}`,
        `- 種類: ${s.category}`,
        `- 概要: ${s.summary ?? "記載なし"}`,
        `- 運営会社: ${s.company}`,
        `- 1食あたりの価格: ${s.pricePerMeal}`,
        `- セットの食数: ${s.setSizes}`,
        `- 送料: ${s.shippingFee}`,
        `- 栄養の基準: ${s.nutrition}`,
        `- メニュー: ${s.menu}`,
        `- 初回・お試し: ${s.trial}`,
        `- 定期便・スキップ: ${s.subscription}`,
        `- 向いている人: ${s.targetUsers.join("、")}`,
        `- 主な特徴: ${s.features.join(" / ")}`,
        `- メリット: ${s.pros.join(" / ")}`,
        `- 注意点: ${s.cons.join(" / ")}`,
      ].join("\n"),
    )
    .join("\n\n");
}

const COMMON_RULES = `- 価格・送料・割引・食数・栄養の数値（g・kcal・mg）は、本文中に書かないこと。価格・送料・栄養の基準は記事ページ側でマスターデータから比較表として自動表示する。どうしても触れる場合は上の情報と完全に一致する表現だけを使う。初回割引・キャンペーンの金額や割引率は時期で変わるので書かない（「初回セットの有無は公式サイトで確認」と書く）。
- 効能・効果を断定・暗示する表現は一切使わない（薬機法・健康増進法・景品表示法）。例:「痩せる」「ダイエット効果」「病気が治る」「予防できる」「血糖値・血圧が下がる」「医学的効果」「免疫力が上がる」「健康になれる」。「栄養バランスが良い」「栄養バランスが整う」「健康になる」「体重が減る」も広告主の規約で使えないため書かない。栄養の基準は「各社が糖質〇g以下などの基準でメニューを作っている」という事実として、上の情報の範囲で書くだけにし、体への効果に結び付けない。
- 持病・食事制限・食物アレルギーに触れるときは、「医師・管理栄養士に相談する」「原材料・アレルギー表示を公式サイトで確認する」と書く。治療食・制限食の代わりになるといった断定はしない。
- 体験談を作らない。「実際に食べてみた」「美味しかった」「筆者が注文した」「私は」「口コミでは」のような試食・利用の体験や感想、利用者の声は書かない。味は評価せず、公式サイトに書かれた仕様・料金・プランだけで客観的に比べる。
- 上に書かれていない特徴・実績・数値（会員数・販売食数・継続率・満足度・ランキング順位など）をでっち上げない。順位・人気・シェアを示す表現（「人気No.1」「売上1位」「選ばれている」「定番の」「人気の」など）は使わない。サービスの良さは、上の主な特徴・メリットに書かれた事実だけで説明する。
- 各サービスの概要（summary）・主な特徴（features）・メリット（pros）に書かれていないサポート形態や品質の主張（例:「無添加」「国産食材のみ」「専属の管理栄養士が相談に乗る」）を勝手に創作しない。サービスの説明は上の情報の範囲で言い換えるだけにする。
- 誇大表現（「絶対」「No.1」「業界最安」など）と他社を貶める表現は使わない。です・ます調。`;

// ---------- 読者の意思決定に直結する 5 段構成（3 サイト共通の考え方。文言はサイト別） ----------
// 1. 読者の悩み・導入背景（concerns） 2. 結論と選び方の3基準（conclusionSummary・criteria / 比較記事は customComparisonPoints）
// 3. 規模・シーン別の料金シミュレーション（scenarioNote。金額はページ側でマスターデータから計算して表示）
// 4. 導入・契約前の注意点（precautions。ページ側でマスターの契約・サポート等のチェック表も出す） 5. FAQ（faqs）
const FIVE_PART = {
  "audience": "どんな暮らし方・世帯（例: 共働きで平日の夕食づくりが負担・一人暮らし・離れて暮らす家族の食事が気になる・冷凍庫が小さいなど）",
  "subject": "暮らし方",
  "criteriaHint": "1食あたりの価格と送料・セットの食数と冷凍庫の容量・メニューを選べるか・定期便のスキップや解約のしやすさ",
  "scales": "週3回（月12食）・週5回（月20食）",
  "precautionHint": "冷凍庫の空き容量・定期便のスキップや解約の締切・初回分の変更可否・送料と配送できない地域・アレルギーの確認",
  "factLabels": "初回・お試し／定期便・スキップ／送料／セットの食数"
};

function fivePartRules(kind) {
  const criteriaField = kind === "comparison" ? "customComparisonPoints" : "criteria";
  return `
# 記事の構成（読者の意思決定に直結する5段構成。比較表・料金グラフ・タイプ別の診断カード・規模別の料金シミュレーション表・契約前のチェック表は、ページ側でマスターデータから自動で差し込む）
1. 読者の悩み・導入背景: concerns に、${FIVE_PART.audience}で課題が起きやすい場面を 2〜3 件（title は 30 文字以内、description は 80〜140 文字）。読者の状況を具体的に描き、上の情報に無い統計・割合・実例は書かない。
2. 結論と選び方の3基準: conclusionSummary は 60〜120 文字の結論（どんな${FIVE_PART.subject}ならどれを優先して検討するか）。${criteriaField} はちょうど 3 件の選び方の基準（title は 30 文字以内、description は 100〜160 文字）にし、${FIVE_PART.criteriaHint}のように、比較表・料金グラフ・診断カードで確かめられる判断軸にする。
3. 規模・シーン別の料金シミュレーション: scenarioNote は 80〜150 文字。${FIVE_PART.scales}のそれぞれで、料金表のどこを見ると良いか（固定費と従量部分・回数・送料など）を書く。金額・割合などの数字は書かない（金額の表はページ側で計算して表示する）。
4. 導入・契約前の注意点: precautions はちょうど 3 件（title は 30 文字以内、description は 80〜150 文字）。${FIVE_PART.precautionHint}など、上の情報（${FIVE_PART.factLabels}）に基づく実用的な確認事項にする。上の情報に無い条件は断定せず「公式サイトで要確認」と書く。
5. FAQ: faqs は 3〜4 件（上のルールのとおり）。`;
}

/** 5 段構成の項目をそろえる（足りなければ再生成させるためにエラーにする） */
function fivePartFields(raw, kind, article) {
  if (!nonEmpty(raw.conclusionSummary)) throw new Error("conclusionSummary（結論）が空です");
  if (!nonEmpty(raw.scenarioNote)) throw new Error("scenarioNote（料金シミュレーションの補足）が空です");
  const concerns = validTexts(raw.concerns);
  const precautions = validTexts(raw.precautions);
  if (concerns.length < 2) throw new Error("concerns（読者の悩み）が 2 件未満です");
  if (precautions.length < 2) throw new Error("precautions（契約前の注意点）が 2 件未満です");
  const extra = {
    concerns: concerns.slice(0, 3).map(trimText),
    conclusionSummary: raw.conclusionSummary.trim(),
    scenarioNote: raw.scenarioNote.trim(),
    precautions: precautions.slice(0, 3).map(trimText),
  };
  if (kind === "comparison") {
    if ((article.customComparisonPoints ?? []).length < 3) throw new Error("customComparisonPoints（選び方の3基準）が 3 件未満です");
    article.customComparisonPoints = article.customComparisonPoints.slice(0, 3);
  } else {
    const criteria = validTexts(raw.criteria);
    if (criteria.length < 3) throw new Error("criteria（選び方の3基準）が 3 件未満です");
    extra.criteria = criteria.slice(0, 3).map(trimText);
  }
  const { keyword, ...rest } = article;
  return { ...rest, ...extra, ...(keyword !== undefined ? { keyword } : {}) };
}

const withFivePart = (normalize, kind) => (raw, ...args) => fivePartFields(raw, kind, normalize(raw, ...args));

/** 実リンクのある一括比較・相談案件（無ければ undefined） */
const consultOf = (services) =>
  services.find((s) => s.id === CONSULT_SERVICE_ID && /^https?:\/\//.test(s.affiliateUrl ?? ""));

function recommendRule(services, count) {
  const consult = consultOf(services);
  return consult
    ? `- recommendedServiceIds は上の id だけを使い、先頭は必ず "${consult.id}"（${consult.name}）にし、その後に検索意図に合う順で ${count} 件並べる。`
    : `- recommendedServiceIds は上の id だけを使い、検索意図に合う順で ${count} 件並べる。`;
}

function closingRule(services) {
  const consult = consultOf(services);
  return consult
    ? `迷ったら無料相談（${consult.name}）で比較するのがおすすめ`
    : "迷ったら候補を2〜3つに絞り、各社の公式サイトで最新の価格・送料・定期便のルール（スキップ・解約の条件）と、初回セット・お試しの有無を確かめてから決めるのがおすすめ";
}

// ---------- comparison: 読者タイプ×悩みの比較記事 ----------

function buildComparisonPrompt(item, services) {
  return `あなたは${AREA}に詳しい日本語のSEOライターです。
次の検索キーワードで検索するユーザーに向けた「${AREA}の比較記事」のデータを JSON で作成してください。

# 検索キーワード
${item.keyword}
（読者: ${item.industry} / 条件・悩み: ${item.condition}）

# 掲載できるサービス（料金・仕様はこの情報だけが正しい）
${serviceFactSheet(services)}

# 厳守するルール
${COMMON_RULES}
${recommendRule(services, "3〜4")}
- serviceReasons は recommendedServiceIds のすべての id について、この読者・悩みに向けたおすすめ理由を、上の情報（価格の考え方・食数・定期便のルール・メニューの選び方・栄養の基準など）の範囲で 2〜3 文で書く。
- targetIndustry には読者タイプ（例: ${item.industry}）をそのまま入れる。
- slug は記事内容を表す英小文字・数字・ハイフンのみの短い文字列（例: single-frozen-bento）。
- title はキーワードを自然に含め 32〜45 文字程度。metaDescription は 90〜120 文字。タイトルや説明に「おすすめN選」と書くときは、N を recommendedServiceIds の件数と必ず一致させる（数が合わない記事は不採用）。
- introText は 200〜300 文字。読者の悩みに共感し、記事で分かることを示す。
- customComparisonPoints は「${item.industry}が${item.condition}の観点で宅食サービスを選ぶポイント」をちょうど 3 件（選び方の3基準。title は 30 文字以内、description は 100〜160 文字）。
- faqs は検索ユーザーが実際に疑問に思う質問を 3〜4 件（answer は 80〜160 文字）。
- conclusionText は 150〜250 文字。${closingRule(services)}、という流れで締める。${fivePartRules("comparison")}`;
}

const S = { type: "STRING" };
const arr = (items) => ({ type: "ARRAY", items });
const obj = (properties) => ({
  type: "OBJECT",
  properties,
  required: Object.keys(properties),
  propertyOrdering: Object.keys(properties),
});
const TEXT_ITEM = obj({ title: S, description: S });
const FAQ_ITEM = obj({ question: S, answer: S });
const REASON_ITEM = obj({ serviceId: S, reason: S });

const COMPARISON_SCHEMA = obj({
  slug: S,
  title: S,
  metaDescription: S,
  targetIndustry: S,
  introText: S,
  recommendedServiceIds: arr(S),
  customComparisonPoints: arr(TEXT_ITEM),
  serviceReasons: arr(REASON_ITEM),
  faqs: arr(FAQ_ITEM),
  concerns: arr(TEXT_ITEM),
  conclusionSummary: S,
  scenarioNote: S,
  precautions: arr(TEXT_ITEM),
  conclusionText: S,
});

// ---------- versus: 2 社比較記事 ----------

function versusPair(item, services) {
  const map = new Map(services.map((s) => [s.id, s]));
  const pair = (item.serviceIds ?? []).map((id) => map.get(id));
  if (pair.length !== 2 || pair.some((s) => !s)) {
    throw new Error(`serviceIds に存在する 2 社を指定してください: ${JSON.stringify(item.serviceIds)}`);
  }
  return pair;
}

function buildVersusPrompt(item, services) {
  const [a, b] = versusPair(item, services);
  const consult = services.find((s) => s.id === CONSULT_SERVICE_ID);
  const sheet = [a, b, ...(consult && ![a.id, b.id].includes(consult.id) ? [consult] : [])];
  const bothConsult = [a, b].every((s) => /相談|紹介/.test(s.category));
  return `あなたは${AREA}に詳しい日本語のSEOライターです。
次の検索キーワードで検索するユーザーに向けた「2社比較記事（${a.name} と ${b.name}）」のデータを JSON で作成してください。

# 検索キーワード
${item.keyword}

# 比較する2社と、締めで案内できる相談サービス（料金・仕様はこの情報だけが正しい）
${serviceFactSheet(sheet)}

# 厳守するルール
${COMMON_RULES}
${bothConsult ? "- 2社とも宅食サービス本体ではなく、導入先を相談・紹介するサービスである。紹介の方式・紹介する社数・連絡方法など、上の情報に書かれている違いだけを比べる。\n" : ""}- 比較するのは ${a.name}（id: ${a.id}）と ${b.name}（id: ${b.id}）の2社だけ。ほかのサービスの機能や料金には触れない。
- title は「${a.name}」と「${b.name}」を両方含め、32〜45 文字程度。metaDescription は 90〜120 文字。
- introText は 200〜300 文字。2社の共通点と大きな違いを示し、記事で分かることを書く。
- verdicts は2社それぞれ1件ずつ、計2件（serviceId は "${a.id}" と "${b.id}"）。focus は「〇〇を重視する」「〇〇したい」のような短い言い方（30 文字以内。後ろに「なら」が付いて表示される）、reason は 2〜3 文。
- differences は項目別の違いを 3〜5 件（title は 20 文字以内、description は 100〜180 文字）。上の情報で比べられる項目（1食あたりの価格の考え方・セットの食数・送料・メニューの選び方・栄養の基準・定期便のスキップや解約のルール・温め方など）だけを使う。
- suitableFor は2社それぞれ1件ずつ（serviceId は "${a.id}" と "${b.id}"）。points は向いている人の特徴を 2〜4 個（各 40 文字以内）。
- faqs は2社を比べる人が疑問に思う質問を 3〜4 件（answer は 80〜160 文字）。
- conclusionText は 150〜250 文字。「〇〇重視なら${a.name}、△△重視なら${b.name}」とまとめ、${bothConsult ? "迷ったら条件を伝えて相談してみるのがおすすめ" : closingRule(services)}、という流れで締める。${fivePartRules("versus")}`;
}

const VERSUS_SCHEMA = obj({
  title: S,
  metaDescription: S,
  introText: S,
  verdicts: arr(obj({ serviceId: S, focus: S, reason: S })),
  differences: arr(TEXT_ITEM),
  suitableFor: arr(obj({ serviceId: S, points: arr(S) })),
  faqs: arr(FAQ_ITEM),
  concerns: arr(TEXT_ITEM),
  conclusionSummary: S,
  criteria: arr(TEXT_ITEM),
  scenarioNote: S,
  precautions: arr(TEXT_ITEM),
  conclusionText: S,
});

// ---------- guide: 選び方・悩み解決ガイド ----------

function buildGuidePrompt(item, services) {
  return `あなたは${AREA}の選び方に詳しい日本語のSEOライターです（医療・栄養の専門家ではないので、健康上の助言はしない）。
次の検索キーワードで検索するユーザーの悩みを解決する「ガイド記事」のデータを JSON で作成してください。

# 検索キーワード
${item.keyword}
（テーマ: ${item.topic}）

# 記事内で紹介できるサービス（料金・仕様はこの情報だけが正しい）
${serviceFactSheet(services)}

# 厳守するルール
${COMMON_RULES}
- 記事は「選び方」「確認すべきポイント」「注文前に決めておくこと」「定期便の使い方・スキップや解約の確認」「冷凍庫のスペースや受け取りの準備」に絞る。
${item.healthTopic ? "- 栄養の基準（糖質・塩分・たんぱく質・カロリーなど）を扱う記事なので、introText か conclusionText のどちらかに「持病や食事制限がある場合は医師・管理栄養士に相談し、最新の栄養成分は公式サイトで確認する」旨を必ず入れる。\n" : ""}- 食品表示・栄養の制度の細かい要件を断定しない。
- slug は記事内容を表す英小文字・数字・ハイフンのみの短い文字列（例: frozen-bento-freezer-space）。
- title はキーワードを自然に含め 32〜45 文字程度。metaDescription は 90〜120 文字。
- introText は 200〜320 文字。最初に結論と全体像を示す。
- steps は進め方のステップまたはチェックリストを 4〜6 件、実行する順番で（title は 30 文字以内、description は 80〜160 文字）。
- pitfalls はよくある失敗と注意点を 3〜4 件（title は 30 文字以内、description は 80〜160 文字）。
${recommendRule(services, "2〜3")} 相性の理由が上の情報で説明できないサービスは入れない。
- serviceReasons は recommendedServiceIds のすべての id について、このテーマとの相性を上の情報の範囲で 2〜3 文で書く。
- faqs は読者が実際に疑問に思う質問を 3〜4 件（answer は 80〜160 文字）。
- conclusionText は 150〜250 文字。${closingRule(services)}、という流れで締める。${fivePartRules("guide")}`;
}

const GUIDE_SCHEMA = obj({
  slug: S,
  title: S,
  metaDescription: S,
  introText: S,
  steps: arr(TEXT_ITEM),
  pitfalls: arr(TEXT_ITEM),
  recommendedServiceIds: arr(S),
  serviceReasons: arr(REASON_ITEM),
  faqs: arr(FAQ_ITEM),
  concerns: arr(TEXT_ITEM),
  conclusionSummary: S,
  criteria: arr(TEXT_ITEM),
  scenarioNote: S,
  precautions: arr(TEXT_ITEM),
  conclusionText: S,
});

// ---------- Gemini API ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callGemini(prompt, schema, apiKey) {
  const body = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.7,
      responseMimeType: "application/json",
      responseSchema: schema,
    },
  };
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const json = await res.json();
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => !p.thought)
        .map((p) => p.text ?? "")
        .join("");
      if (!text) {
        throw new Error(`空の応答（finishReason: ${json.candidates?.[0]?.finishReason ?? "不明"}）`);
      }
      return JSON.parse(text);
    }
    const detail = (await res.text()).slice(0, 500);
    // レート制限・一時的な障害はバックオフして再試行
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      const wait = 2000 * 2 ** attempt;
      console.warn(`  Gemini API ${res.status}。${wait / 1000} 秒後に再試行します`);
      await sleep(wait);
      continue;
    }
    throw new Error(`Gemini API ${res.status}: ${detail}`);
  }
}

// ---------- 検証・整形 ----------

function sanitizeSlug(raw, fallback) {
  const s = String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return s || fallback;
}

function uniqueSlug(base, taken) {
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  return slug;
}

const PRICE_RE = /[0-9０-９][0-9０-９,，.．]*\s*(?:円|％|%)/g;
const priceTokens = (text) => (text.match(PRICE_RE) ?? []).map((v) => v.replace(/\s+/g, ""));

/** マスターデータに無い金額・手数料率（「3.75%」の一部の「75%」のような部分一致も不可） */
function findUnknownPrices(article, services) {
  const known = new Set(priceTokens(JSON.stringify(services)));
  return [...new Set(priceTokens(JSON.stringify(article)))].filter((v) => !known.has(v));
}

/** 割合・上限額・年度・日付など、時期で変わる数値（キャンペーンの割引率・締切日など） */
const REGULATED_PATTERNS = [
  [/[0-9０-９一二三四五六七八九十]+\s*分の\s*[0-9０-９一二三四五六七八九十]+/g, "分数"],
  [/[0-9０-９]+\s*割/g, "割合"],
  [/(?:最大|上限)[^。、]{0,8}[0-9０-９]/g, "上限額"],
  [/採択率/g, "採択率"],
  [/(?:20[0-9]{2}|令和\s*[0-9０-９元]+)\s*年/g, "年・年度"],
  [/[0-9０-９]{1,2}\s*月\s*[0-9０-９]{1,2}\s*日/g, "日付"],
  [/[0-9０-９]+\s*万円/g, "金額"],
];

/** マスターデータに同じ表現がある場合（例: EMEAO! の「最大8社」）は対象外 */
function findRegulatedNumbers(article, services) {
  const text = JSON.stringify(article);
  const master = JSON.stringify(services);
  const hits = [];
  for (const [re, label] of REGULATED_PATTERNS) {
    for (const m of text.match(re) ?? []) if (!master.includes(m)) hits.push(`${label}「${m}」`);
  }
  return [...new Set(hits)];
}

/** 栄養の数値（マスターデータと完全一致のみ可） */
const NUTRITION_RE = /[0-9０-９][0-9０-９,，.．]*\s*(?:g|ｇ|グラム|kcal|ｋｃａｌ|キロカロリー|mg|ｍｇ)/gi;
const nutritionTokens = (text) => (text.match(NUTRITION_RE) ?? []).map((v) => v.replace(/\s+/g, "").toLowerCase());
function findUnknownNutrition(article, services) {
  const known = new Set(nutritionTokens(JSON.stringify(services)));
  return [...new Set(nutritionTokens(JSON.stringify(article)))].filter((v) => !known.has(v));
}

/** 絶対禁止の表現（効能・体験談の捏造・根拠のない順位）。マスターに同じ語があっても不可 */
const RULES = JSON.parse(await readFile(RULES_PATH, "utf8"));
const BANNED = RULES.bannedPatterns.map((p) => ({ label: p.label, re: new RegExp(p.pattern, "g") }));
function findBanned(article) {
  const text = JSON.stringify(article);
  const hits = [];
  for (const { label, re } of BANNED) for (const m of text.match(re) ?? []) hits.push(`${label}「${m}」`);
  return [...new Set(hits)];
}

/** 栄養の基準を扱う記事の注記（医師・管理栄養士への相談と、公式サイトでの確認） */
const healthNoteOk = (a) => {
  const t = `${a.introText ?? ""}${a.conclusionText ?? ""}`;
  return /医師|管理栄養士/.test(t) && /公式/.test(t);
};

/** マスターデータに無い限り使えない、サポート形態・品質の主張・誇大表現 */
const GUARDED_PHRASES = [
  "管理栄養士監修",
  "管理栄養士が監修",
  "シェフが監修",
  "無添加",
  "保存料不使用",
  "化学調味料不使用",
  "国産食材",
  "国産野菜",
  "有機",
  "オーガニック",
  "専属の管理栄養士",
  "栄養相談",
  "コンシェルジュ",
  "専任担当",
  "24時間",
  "最短翌日",
  "おいしい",
  "美味しい",
  "人気の",
  "定番の",
  "多くの人",
  "多くの方",
  "幅広い世代",
  "リピート率",
  "継続率",
  "会員数",
  "累計",
  "絶対",
];

/** 記事に出てくるサービスのマスターに書かれていない保護語句 */
function findInventedPhrases(article, servicesInArticle) {
  const text = JSON.stringify(article);
  const master = JSON.stringify(servicesInArticle);
  return GUARDED_PHRASES.filter((p) => text.includes(p) && !master.includes(p));
}

function nonEmpty(v) {
  return typeof v === "string" && v.trim().length > 0;
}
const trimText = (p) => ({ title: p.title.trim(), description: p.description.trim() });
const trimFaq = (f) => ({ question: f.question.trim(), answer: f.answer.trim() });
const validTexts = (list) => (list ?? []).filter((p) => nonEmpty(p?.title) && nonEmpty(p?.description));
const validFaqs = (list) => (list ?? []).filter((f) => nonEmpty(f?.question) && nonEmpty(f?.answer));

function requireFields(raw, keys) {
  const missing = keys.filter((k) => !nonEmpty(raw[k]));
  if (missing.length) throw new Error(`必須項目が空です: ${missing.join(", ")}`);
}

/** 先頭を相談サービスにし、存在する id だけを重複なく並べる */
function recommendedIds(rawIds, services, { min, max }) {
  const ids = new Set(services.map((s) => s.id));
  const list = [CONSULT_SERVICE_ID, ...(rawIds ?? [])].filter((id, i, a) => ids.has(id) && a.indexOf(id) === i);
  for (const s of services) if (list.length < min && !list.includes(s.id)) list.push(s.id);
  return list.slice(0, max);
}

function normalizeComparison(raw, item, services, takenSlugs) {
  requireFields(raw, ["title", "metaDescription", "introText", "conclusionText"]);
  const recommended = recommendedIds(raw.recommendedServiceIds, services, { min: 2, max: 5 });
  const points = validTexts(raw.customComparisonPoints);
  const faqs = validFaqs(raw.faqs);
  if (points.length < 2) throw new Error("customComparisonPoints が 2 件未満です");
  if (faqs.length < 2) throw new Error("faqs が 2 件未満です");
  const reasons = (raw.serviceReasons ?? []).filter((r) => recommended.includes(r?.serviceId) && nonEmpty(r?.reason));
  return {
    slug: uniqueSlug(sanitizeSlug(raw.slug, `compare-${item.id}`), takenSlugs),
    title: raw.title.trim(),
    metaDescription: raw.metaDescription.trim(),
    targetIndustry: nonEmpty(raw.targetIndustry) ? raw.targetIndustry.trim() : item.industry,
    updatedAt: todayJst(),
    introText: raw.introText.trim(),
    recommendedServiceIds: recommended,
    customComparisonPoints: points.map(trimText),
    serviceReasons: reasons.map((r) => ({ serviceId: r.serviceId, reason: r.reason.trim() })),
    faqs: faqs.map(trimFaq),
    conclusionText: raw.conclusionText.trim(),
    keyword: item.keyword,
  };
}

function normalizeVersus(raw, item, services, takenSlugs) {
  requireFields(raw, ["title", "metaDescription", "introText", "conclusionText"]);
  const pair = versusPair(item, services).map((s) => s.id);
  const one = (list, check) =>
    pair.map((id) => {
      const found = (list ?? []).find((x) => x?.serviceId === id && check(x));
      if (!found) throw new Error(`${id} の項目がありません`);
      return found;
    });
  const verdicts = one(raw.verdicts, (x) => nonEmpty(x.focus) && nonEmpty(x.reason)).map((x) => ({
    serviceId: x.serviceId,
    focus: x.focus.trim().replace(/なら$/, ""),
    reason: x.reason.trim(),
  }));
  const suitableFor = one(raw.suitableFor, (x) => (x.points ?? []).filter(nonEmpty).length > 0).map((x) => ({
    serviceId: x.serviceId,
    points: x.points.filter(nonEmpty).map((p) => p.trim()),
  }));
  const differences = validTexts(raw.differences);
  const faqs = validFaqs(raw.faqs);
  if (differences.length < 3) throw new Error("differences が 3 件未満です");
  if (faqs.length < 3) throw new Error("faqs が 3 件未満です");
  return {
    slug: uniqueSlug(sanitizeSlug(pair.join("-vs-"), `vs-${item.id}`), takenSlugs),
    title: raw.title.trim(),
    metaDescription: raw.metaDescription.trim(),
    updatedAt: todayJst(),
    serviceIds: pair,
    introText: raw.introText.trim(),
    verdicts,
    differences: differences.map(trimText),
    suitableFor,
    faqs: faqs.map(trimFaq),
    conclusionText: raw.conclusionText.trim(),
    keyword: item.keyword,
  };
}

function normalizeGuide(raw, item, services, takenSlugs) {
  requireFields(raw, ["title", "metaDescription", "introText", "conclusionText"]);
  const recommended = recommendedIds(raw.recommendedServiceIds, services, { min: 2, max: 4 });
  const steps = validTexts(raw.steps);
  const pitfalls = validTexts(raw.pitfalls);
  const faqs = validFaqs(raw.faqs);
  if (steps.length < 3) throw new Error("steps が 3 件未満です");
  if (pitfalls.length < 2) throw new Error("pitfalls が 2 件未満です");
  if (faqs.length < 3) throw new Error("faqs が 3 件未満です");
  const reasons = (raw.serviceReasons ?? []).filter((r) => recommended.includes(r?.serviceId) && nonEmpty(r?.reason));
  const article = {
    slug: uniqueSlug(sanitizeSlug(raw.slug, `guide-${item.id}`), takenSlugs),
    title: raw.title.trim(),
    metaDescription: raw.metaDescription.trim(),
    updatedAt: todayJst(),
    topic: item.topic || "選び方",
    healthTopic: Boolean(item.healthTopic),
    introText: raw.introText.trim(),
    steps: steps.map(trimText),
    pitfalls: pitfalls.map(trimText),
    recommendedServiceIds: recommended,
    serviceReasons: reasons.map((r) => ({ serviceId: r.serviceId, reason: r.reason.trim() })),
    faqs: faqs.map(trimFaq),
    conclusionText: raw.conclusionText.trim(),
    keyword: item.keyword,
  };
  if (article.healthTopic && !healthNoteOk(article)) {
    throw new Error("栄養の基準の記事に「医師・管理栄養士に相談」「公式サイトで確認」の旨がありません");
  }
  return article;
}

/** 記事タイプごとの設定 */
const TYPES = {
  comparison: {
    dir: path.join(ROOT, "src/content/comparisons"),
    urlPath: (slug) => `/compare/${slug}/`,
    schema: COMPARISON_SCHEMA,
    prompt: buildComparisonPrompt,
    normalize: withFivePart(normalizeComparison, "comparison"),
    servicesIn: (a) => a.recommendedServiceIds,
  },
  versus: {
    dir: path.join(ROOT, "src/content/versus"),
    urlPath: (slug) => `/vs/${slug}/`,
    schema: VERSUS_SCHEMA,
    prompt: buildVersusPrompt,
    normalize: withFivePart(normalizeVersus, "versus"),
    servicesIn: (a) => [...a.serviceIds, CONSULT_SERVICE_ID],
  },
  guide: {
    dir: path.join(ROOT, "src/content/guides"),
    urlPath: (slug) => `/guide/${slug}/`,
    schema: GUIDE_SCHEMA,
    prompt: buildGuidePrompt,
    normalize: withFivePart(normalizeGuide, "guide"),
    servicesIn: (a) => a.recommendedServiceIds,
  },
};

// ---------- メイン ----------

/** 料金・制度の数値・創作表現のチェック（問題が無ければ空配列） */
function checkArticle(article, type, services) {
  const problems = [];
  const unknown = findUnknownPrices(article, services);
  if (unknown.length) problems.push(`マスターデータに無い金額・料率: ${unknown.join(", ")}`);
  const nutrition = findUnknownNutrition(article, services);
  if (nutrition.length) problems.push(`マスターデータに無い栄養の数値: ${nutrition.join(", ")}`);
  const banned = findBanned(article);
  if (banned.length) problems.push(`使えない表現: ${banned.join(", ")}`);
  const regulated = findRegulatedNumbers(article, services);
  if (regulated.length) problems.push(`時期で変わる数値・日付: ${regulated.join(", ")}`);
  const ids = new Set(type.servicesIn(article));
  const invented = findInventedPhrases(article, services.filter((s) => ids.has(s.id)));
  if (invented.length) problems.push(`マスターデータに無い表現: ${invented.join(", ")}`);
  // タイトルの「おすすめN選」と、実際に紹介しているサービスの数が合っているか
  const n = Number((String(article.title ?? "").match(/(\d+)選/) ?? [])[1]);
  const listed = (article.recommendedServiceIds ?? []).length;
  if (n && listed && n !== listed) problems.push(`タイトルの「${n}選」と紹介しているサービスの数（${listed}）が違う`);
  // 栄養の基準を扱う記事は「医師・管理栄養士に相談」「公式サイトで確認」の旨が必須（手で直した記事も確認する）
  if (article.healthTopic && !healthNoteOk(article)) {
    problems.push("栄養の基準の記事に「医師・管理栄養士に相談」「公式サイトで確認」の旨がない");
  }
  return problems;
}

/** --lint: 公開済みのすべての記事を、生成時と同じチェックにかける */
async function lint(services) {
  let ng = 0;
  let total = 0;
  for (const [kind, type] of Object.entries(TYPES)) {
    if (!existsSync(type.dir)) continue;
    for (const f of (await readdir(type.dir)).filter((x) => x.endsWith(".json"))) {
      total++;
      const problems = checkArticle(await readJson(path.join(type.dir, f)), type, services);
      if (problems.length) {
        ng++;
        console.log(`✗ [${kind}] ${f}: ${problems.join(" / ")}`);
      }
    }
  }
  console.log(`${total} 本中 ${ng} 本に問題があります`);
  if (ng) process.exitCode = 1;
}

async function generateOne(item, services, takenSlugs, apiKey) {
  const type = TYPES[typeOf(item)];
  if (!type) throw new Error(`不明な articleType: ${item.articleType}`);
  const prompt = type.prompt(item, services);
  let lastError;
  // 料金の不一致・制度の数値・創作表現などで不採用になったら 1 回だけ作り直す
  for (let round = 1; round <= 2; round++) {
    try {
      // 2 回目は、1 回目が不採用になった理由を伝えて同じ問題を繰り返さないようにする
      const feedback =
        round > 1 && lastError
          ? `

# 前回の出力が不採用になった理由（今回は必ず直すこと）
- ${lastError.message}
- 該当する表現・数値は使わず、上の情報に書かれた事実だけで書き直す。`
          : "";
      const raw = await callGemini(prompt + feedback, type.schema, apiKey);
      const article = type.normalize(raw, item, services, takenSlugs);
      const problems = checkArticle(article, type, services);
      if (problems.length) throw new Error(problems.join(" / "));
      return article;
    } catch (e) {
      lastError = e;
      console.warn(`  生成 ${round} 回目が不採用: ${e.message}`);
    }
  }
  throw lastError;
}

async function main() {
  const services = await loadServices();
  if (args.includes("--lint")) return lint(services);
  const queue = await readJson(QUEUE_PATH);
  const targets = pickTargets(queue, COUNT);

  if (targets.length === 0) {
    console.log("未生成のキーワードはありません。");
    return;
  }

  if (dryRun) {
    console.log(`[dry-run] 対象 ${targets.length} 件:`);
    for (const t of targets) console.log(`  - [${typeOf(t)}] ${t.id}: ${t.keyword}`);
    for (const t of targets) {
      console.log(`\n----- [${typeOf(t)}] ${t.keyword} のプロンプト -----\n`);
      console.log(TYPES[typeOf(t)].prompt(t, services));
    }
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("環境変数 GEMINI_API_KEY が設定されていません。");
    process.exit(1);
  }

  const taken = Object.fromEntries(
    await Promise.all(Object.entries(TYPES).map(async ([k, t]) => [k, await existingSlugs(t.dir)])),
  );
  let succeeded = 0;
  /** 日次レポート用の実行結果（環境変数 GENERATION_REPORT のパスに JSON で書く） */
  const report = { generated: [], failed: [] };

  for (const item of targets) {
    const kind = typeOf(item);
    const type = TYPES[kind];
    console.log(`▶ [${kind}] ${item.id}: ${item.keyword}`);
    try {
      const article = await generateOne(item, services, taken[kind], apiKey);
      await mkdir(type.dir, { recursive: true });
      await writeFile(path.join(type.dir, `${article.slug}.json`), JSON.stringify(article, null, 2) + "\n");
      taken[kind].add(article.slug);
      item.status = "completed";
      item.slug = article.slug;
      item.completedAt = new Date().toISOString();
      delete item.lastError;
      succeeded++;
      report.generated.push({
        type: kind,
        keyword: item.keyword,
        slug: article.slug,
        title: article.title,
        path: type.urlPath(article.slug),
      });
      console.log(`  ✓ ${path.relative(ROOT, type.dir)}/${article.slug}.json を保存しました`);
    } catch (e) {
      item.attempts = (item.attempts ?? 0) + 1;
      item.lastError = String(e.message).slice(0, 300);
      if (item.attempts >= MAX_ATTEMPTS) item.status = "failed";
      report.failed.push({ type: kind, keyword: item.keyword, error: item.lastError });
      console.error(`  ✗ 失敗（${item.attempts}/${MAX_ATTEMPTS} 回目）: ${e.message}`);
    }
    // 途中で落ちても進捗が残るよう、1 件ごとにキューを保存する
    await writeFile(QUEUE_PATH, JSON.stringify(queue, null, 2) + "\n");
    if (process.env.GENERATION_REPORT) {
      await writeFile(process.env.GENERATION_REPORT, JSON.stringify(report, null, 2));
    }
  }

  const remaining = TYPE_ORDER.map((t) => `${t} ${queue.filter((q) => q.status === "pending" && typeOf(q) === t).length}`);
  console.log(`\n完了: ${succeeded}/${targets.length} 件生成（残り pending: ${remaining.join(" / ")}）`);
  if (succeeded === 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
