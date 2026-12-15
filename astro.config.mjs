// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";

// 公開 URL。Cloudflare Pages の独自ドメインに合わせて環境変数 SITE_URL で上書きする
const site = process.env.SITE_URL ?? "https://takushoku-hikaku.pages.dev";

// 運用ステータス画面（src/pages/ops-dashboard-7k9x.astro）。検索エンジンに載せないのでサイトマップから外す
const OPS_DASHBOARD_PATH = "/ops-dashboard-7k9x/";
// 運用ステータスのデータ（src/pages/ops-stats-7k9x.json.ts）。エンドポイントはサイトマップに入らないが、念のため明示的に外す
const OPS_STATS_PATH = "/ops-stats-7k9x.json";
const NOT_IN_SITEMAP = new Set([OPS_DASHBOARD_PATH, OPS_STATS_PATH, `${OPS_STATS_PATH}/`]);

export default defineConfig({
  site,
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  integrations: [
    sitemap({
      filter: (page) => !NOT_IN_SITEMAP.has(new URL(page).pathname),
    }),
  ],
  vite: { plugins: [tailwindcss()] },
});
