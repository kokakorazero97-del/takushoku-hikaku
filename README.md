# 宅食・冷凍弁当比較ナビ（pSEO 型・維持費 0 円）

一人暮らし・共働き・高齢の家族・冷凍庫の広さなど、読者の条件別に宅食・冷凍弁当サービスを比較するプログラム的 SEO メディア（3 サイト目）。
構成は kintai-roumu-hikaku と同じ（Astro SSG + Tailwind v4 + Gemini による記事生成 + GitHub Actions + Cloudflare Pages の直接アップロード）。

| 場所 | 内容 |
|---|---|
| `src/content/services/*.json` | 10 社のマスターデータ（価格・送料・栄養の基準・メニュー・定期便のルール。**料金・栄養の数値はここだけを正とする**。`officialUrl` は公式サイト、`sourceUrls` は確認したページ、`priceCheckedAt` は確認日） |
| `src/content/{comparisons,versus,guides}/*.json` | 生成された記事 |
| `scripts/keywords-queue.json` | 生成待ちのキーワード（1 日 3 本：タイプ別比較 → 1 対 1 比較 → ガイド） |
| `scripts/generate-content.mjs` | Gemini で記事を生成し、検査に通ったものだけ保存する。`--lint` で既存記事を検査 |
| `scripts/compliance-rules.json` | 絶対禁止の表現（効能・体験談の捏造・根拠のない順位）と記事に必須の注記。生成・lint・`verify-dist.mjs` の共通ルール |
| `scripts/verify-dist.mjs` | ビルド後の検査（`npm run build` の最後に実行） |
| `src/pages/privacy.astro` | プライバシーポリシー・免責事項（全ページのフッターからリンク） |

## 食品サイトのルール（コンプライアンス）

- 効能・効果の表現は使わない（痩せる・ダイエット効果・病気が治る・血糖値や血圧が下がる・医学的効果 など。薬機法・健康増進法・景品表示法）。
- 体験談を作らない（実際に食べてみた・美味しかった・筆者が注文した など）。味は評価せず、公式サイトの仕様・料金・プランだけで比べる。
- 根拠のない順位を書かない（人気No.1・売上1位・選ばれている など）。
- 価格・送料・栄養の数値は、マスターデータにある値と一致するものだけ。キャンペーンの金額は書かない。
- すべての記事・サービスページに「価格・送料・メニュー・栄養成分・アレルギー情報は変更される場合があります。注文前に必ず各社公式サイトで最新情報をご確認ください。」を表示する（`src/components/FoodNotice.astro`）。
- 持病・食事制限・アレルギーに触れる記事（`healthTopic: true`）は、医師・管理栄養士への相談と公式サイトでの確認を必ず書く。
- 実アフィリエイトリンク（A8.net）は 17 社中 8 社。リンクの無いサービスのボタンは［PR］・`rel="sponsored"`・計測ピクセルの無い「公式サイトを見る」の通常リンク。「［PR］本記事にはアフィリエイト広告が含まれます」は、そのページに実リンクがあるときだけ出す（`pageHasAffiliate`）。ASP を増やしたら `/privacy/` の 2 章に ASP 名を書き足す。

## コマンド

```sh
npm install
npm run dev                                   # 開発サーバー
npm run build                                 # astro check → astro build → verify-dist
node scripts/generate-content.mjs --lint      # 既存記事の検査
node scripts/generate-content.mjs --dry-run   # 生成するキーワードの確認（API キー不要）
node scripts/generate-content.mjs --count 3   # 生成（GEMINI_API_KEY が必要）
```

## 公開と自動更新

公開先: https://takushoku-hikaku.pages.dev/ （Cloudflare Pages プロジェクト `takushoku-hikaku`。Git 連携ではなく、Wrangler の直接アップロード）

```sh
npx wrangler pages deploy dist --project-name=takushoku-hikaku --branch=main
```

`.github/workflows/auto-update.yml` が毎日 日本時間 7:30 に、記事 3 本の生成 → lint → ビルド → `git pull --rebase --autostash` → push → デプロイ → LINE への日次レポートを行う（POS 7:00・勤怠 7:15 と 15 分ずつずらしている）。人が main に push したときは生成せずにデプロイだけ行う。

GitHub Secrets: `GEMINI_API_KEY` / `CLOUDFLARE_API_TOKEN` / `LINE_CHANNEL_ACCESS_TOKEN` / `LINE_USER_ID`（値はリポジトリに書かない）。

## 運用

- Google Search Console: `https://takushoku-hikaku.pages.dev/` を URL プレフィックスで登録（確認タグは他の 2 サイトと共通で `BaseLayout.astro` の `<head>` にある）し、`sitemap-index.xml` を送信する。
- 運用ステータス画面: POS の `ops-dashboard-7k9x/?site=takushoku`（このサイトの `/ops-stats-7k9x.json` を読む）。このサイト単体の `/ops-dashboard-7k9x/` もある。
- 定期点検（PDCA）・GSC の取得は `site-ops`（`sites.json` に登録）。
