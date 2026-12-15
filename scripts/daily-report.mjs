#!/usr/bin/env node
/**
 * GitHub Actions の日次レポート。
 * - $GITHUB_STEP_SUMMARY に Markdown 表で「今回生成した記事」「公開済み総数」「キュー残り」を書く
 * - `--line` を付けると、要約を LINE（scripts/notify-line.mjs。環境変数 LINE_CHANNEL_ACCESS_TOKEN / LINE_USER_ID）に 1 通送る（未設定なら何もしない）
 *
 * 入力（環境変数。すべて任意）:
 *   GENERATION_REPORT  generate-content.mjs が書いた実行結果 JSON のパス
 *   JOB_STATUS         ジョブの状態（success / failure など）
 *   RUN_URL            この実行の URL
 *   SITE_URL           公開サイトの URL
 *
 * どの失敗でも exit 0 で終わる（レポートのせいでワークフローを失敗させない）。
 */
import { readFile, readdir, appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logLineResult, sendLineMessage } from "./notify-line.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = (process.env.SITE_URL || "https://takushoku-hikaku.pages.dev").replace(/\/$/, "");
const ARTICLES_PER_DAY = 3;
const SITE_NAME = "宅食・冷凍弁当比較ナビ";
/** 尽きても補充しない記事タイプ（運営方針: 2社比較は尽きたら増やさず、枠を業種別比較・ガイドに回す） */
const NO_REFILL_TYPES = ["2社比較"];
/** 統合管理画面（全サイト共通。1 サイト目にある） */
const DASHBOARD_URL = "https://pos-regi-hikaku.pages.dev/ops-dashboard-7k9x/";
/** 記事タイプ（キューの articleType。未指定は comparison） */
const TYPES = [
  { key: "comparison", label: "業種別比較", dir: "src/content/comparisons" },
  { key: "versus", label: "2社比較", dir: "src/content/versus" },
  { key: "guide", label: "ガイド", dir: "src/content/guides" },
];
const typeLabel = (k) => TYPES.find((t) => t.key === k)?.label ?? "業種別比較";
/** 生成結果の URL（path が無い古い形式は比較記事） */
const articleUrl = (g) => `${SITE}${g.path ?? `/compare/${g.slug}/`}`;

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

/** Markdown 表のセルに入れても崩れないようにする */
const cell = (s) => String(s ?? "").replace(/\|/g, "｜").replace(/\r?\n/g, " ");

async function collect() {
  const queue = await readJson(path.join(ROOT, "scripts/keywords-queue.json"), []);
  const by = (s) => queue.filter((q) => q.status === s).length;
  const byType = [];
  for (const t of TYPES) {
    const dir = path.join(ROOT, t.dir);
    const items = queue.filter((q) => (q.articleType ?? "comparison") === t.key);
    byType.push({
      label: t.label,
      published: existsSync(dir) ? (await readdir(dir)).filter((f) => f.endsWith(".json")).length : 0,
      pending: items.filter((q) => q.status === "pending").length,
      failed: items.filter((q) => q.status === "failed").length,
    });
  }
  const published = byType.reduce((n, t) => n + t.published, 0);
  const run = process.env.GENERATION_REPORT
    ? await readJson(process.env.GENERATION_REPORT, { generated: [], failed: [] })
    : { generated: [], failed: [] };
  const pending = by("pending");
  // 失敗はしていないがリトライ待ちのキーワード（前回の生成が不採用）
  const retrying = queue
    .filter((q) => q.status === "pending" && q.lastError)
    .map((q) => ({ keyword: q.keyword, error: q.lastError, attempts: q.attempts ?? 0 }));
  return {
    retrying,
    typeDays: typeDaysLeft(TYPES.map((t) => byType.find((b) => b.label === t.label)?.pending ?? 0)),
    status: process.env.JOB_STATUS || "unknown",
    runUrl: process.env.RUN_URL || "",
    date: new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" }).format(new Date()),
    published,
    byType,
    pending,
    completed: by("completed"),
    failed: by("failed"),
    daysLeft: Math.ceil(pending / ARTICLES_PER_DAY),
    generated: run.generated ?? [],
    errors: run.failed ?? [],
  };
}

/** 1 日 ARTICLES_PER_DAY 本をタイプ順のラウンドロビンで公開したとき（尽きたタイプは他で埋める）、各タイプが尽きるまでの日数 */
function typeDaysLeft(pendings) {
  const left = [...pendings];
  const days = pendings.map(() => 0);
  for (let day = 1; left.some((n) => n > 0) && day < 3650; day++) {
    let n = ARTICLES_PER_DAY;
    while (n > 0 && left.some((x) => x > 0)) {
      for (let i = 0; i < left.length && n > 0; i++) {
        if (left[i] > 0) {
          left[i]--;
          n--;
          if (left[i] === 0) days[i] = day;
        }
      }
    }
  }
  return days;
}

/** LINE 用の短いテキスト（1 サイト 1 通） */
function toLine(r) {
  const ok = r.status === "success" && r.errors.length === 0;
  const lines = [
    `${ok ? "✅" : "⚠️"} ${SITE_NAME} 日次レポート`,
    `${r.date}・${ok ? "成功" : r.status === "success" ? "一部エラーあり" : `エラーあり（${r.status}）`}`,
    "",
    `■ 今回公開: ${r.generated.length} 本`,
    ...r.generated.slice(0, 3).map((g) => `・${g.title}`),
    ...(r.generated.length > 3 ? [`　ほか ${r.generated.length - 3} 本`] : []),
    "",
    `■ 公開記事 合計: ${r.published} 本`,
    `■ キーワード残り: 約 ${r.daysLeft} 日分（${r.pending} 件）`,
    `　${r.byType.map((t, i) => `${t.label} ${t.pending}件・${r.typeDays[i]}日`).join(" / ")}`,
  ];
  const soon = r.byType.filter((t, i) => t.pending > 0 && r.typeDays[i] < 14 && !NO_REFILL_TYPES.includes(t.label)).map((t) => t.label);
  if (soon.length) lines.push(`　⚠️ 14日以内に尽きる: ${soon.join("・")}（補充が必要）`);
  const ending = r.byType.filter((t) => NO_REFILL_TYPES.includes(t.label) && t.pending <= ARTICLES_PER_DAY * 14).map((t) => t.label);
  if (ending.length) lines.push(`　ℹ️ ${ending.join("・")}は尽きたら補充せず、枠を他のタイプに回します（方針どおり）`);
  if (r.errors.length || r.retrying.length || r.failed || !ok) {
    lines.push("", "■ エラー・注意");
    if (r.status !== "success") lines.push(`・ワークフローが ${r.status} で終了しました。実行ログを確認してください`);
    for (const e of r.errors.slice(0, 3)) lines.push(`・生成失敗: ${e.keyword} → ${String(e.error).slice(0, 100)}`);
    for (const e of r.retrying.filter((x) => !r.errors.some((e) => e.keyword === x.keyword)).slice(0, 3)) {
      lines.push(`・リトライ待ち（${e.attempts}回目まで失敗）: ${e.keyword} → ${String(e.error).slice(0, 80)}`);
    }
    if (r.failed) lines.push(`・生成をあきらめたキーワード（failed）: ${r.failed} 件`);
  }
  lines.push("", `管理画面: ${DASHBOARD_URL}`);
  if (r.runUrl && !ok) lines.push(`実行ログ: ${r.runUrl}`);
  return lines.join("\n");
}

function toMarkdown(r) {
  const icon = r.status === "success" ? "✅" : r.status === "unknown" ? "ℹ️" : "❌";
  const lines = [
    `## ${icon} 日次レポート（${r.date}）`,
    "",
    "| 項目 | 値 |",
    "|---|---|",
    `| 実行結果 | ${cell(r.status)} |`,
    `| 今回生成した記事 | ${r.generated.length} 本 |`,
    `| 公開済み総数 | ${r.published} 本 |`,
    `| キュー残り（pending） | ${r.pending} 件（あと約 ${r.daysLeft} 日分） |`,
    `| 生成済み / 失敗 | ${r.completed} 件 / ${r.failed} 件 |`,
    "",
    "### 記事タイプ別",
    "",
    "| タイプ | 公開済み | pending 残り | 失敗 |",
    "|---|---|---|---|",
    ...r.byType.map((t) => `| ${t.label} | ${t.published} 本 | ${t.pending} 件 | ${t.failed} 件 |`),
    "",
  ];
  if (r.generated.length) {
    lines.push("### 今回生成した記事", "", "| タイプ | タイトル | キーワード |", "|---|---|---|");
    for (const g of r.generated) {
      lines.push(`| ${typeLabel(g.type)} | [${cell(g.title)}](${articleUrl(g)}) | ${cell(g.keyword)} |`);
    }
    lines.push("");
  } else {
    lines.push("今回生成した記事はありません。", "");
  }
  if (r.errors.length) {
    lines.push("### 生成に失敗したキーワード", "", "| キーワード | エラー |", "|---|---|");
    for (const e of r.errors) lines.push(`| ${cell(e.keyword)} | ${cell(e.error).slice(0, 200)} |`);
    lines.push("");
  }
  return lines.join("\n");
}

async function main() {
  const r = await collect();

  // --line: 要約を LINE に 1 通送る（失敗しても警告だけ）。--dry-run なら送らずに本文を表示する
  if (process.argv.includes("--line")) {
    const text = toLine(r);
    if (process.argv.includes("--dry-run")) return console.log(text);
    logLineResult(await sendLineMessage(text));
    return;
  }

  // 既定: Markdown を標準出力と $GITHUB_STEP_SUMMARY に書く（通知は LINE のみ。Discord は 2026-12-14 に廃止）
  const md = toMarkdown(r);
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  }

}

main().catch((e) => {
  console.warn(`::warning::日次レポートの作成に失敗しました: ${e.message}`);
});
