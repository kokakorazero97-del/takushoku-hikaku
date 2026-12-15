#!/usr/bin/env node
/**
 * LINE（Messaging API）にテキストを 1 通送る。両サイトのリポジトリで同じ内容（site-ops の PDCA 通知もこれを使う）。
 *
 *   node scripts/notify-line.mjs --text="本文"
 *   node scripts/notify-line.mjs --file=message.txt
 *   echo 本文 | node scripts/notify-line.mjs
 *   node scripts/notify-line.mjs --env-file=../.env.line --file=message.txt   # 認証情報をファイルから読む（ローカル実行用）
 *
 * 認証情報は環境変数だけから読む（コードや設定ファイルには書かない）:
 *   LINE_CHANNEL_ACCESS_TOKEN  チャネルアクセストークン（必須。無ければ何もしない）
 *   LINE_USER_ID               送信先のユーザー ID。あれば Push API、無ければ Broadcast API（友だち全員）
 * --env-file のファイルは KEY=VALUE 形式で、すでに環境変数にある値は上書きしない。Git 管理外の場所に置くこと。
 *
 * - 本文は LINE の 1 メッセージの上限（5,000 文字）に収まるよう末尾を切り詰める
 * - 送信に失敗しても終了コード 0（警告を出すだけ）。記事の生成・デプロイを止めないため。--strict のときだけ失敗で 1
 * - トークン・ユーザー ID はログに出さない
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LINE_MAX_CHARS = 5000;
const PUSH_URL = "https://api.line.me/v2/bot/message/push";
const BROADCAST_URL = "https://api.line.me/v2/bot/message/broadcast";
const TRIM_NOTE = "\n…（長いため以下を省略しました）";

/**
 * LINE の上限文字数に収める。安全側に UTF-16 の長さで数え（絵文字は 2 と数える）、
 * サロゲートペア（絵文字など）を途中で切らない
 */
export function trimForLine(text, max = LINE_MAX_CHARS) {
  const s = String(text ?? "").trim();
  if (s.length <= max) return s;
  let out = "";
  for (const ch of s) {
    if (out.length + ch.length > max - TRIM_NOTE.length) break;
    out += ch;
  }
  return out.trimEnd() + TRIM_NOTE;
}

/** KEY=VALUE 形式のファイルから LINE_ で始まる値だけを環境変数に読み込む（既存の値は上書きしない） */
export function loadLineEnvFile(file) {
  if (!file || !existsSync(file)) return false;
  const text = readFileSync(file, "utf8").replace(/^﻿/, "");
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?(LINE_[A-Z_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    const value = m[2].trim().replace(/^(['"])(.*)\1$/, "$2");
    if (!process.env[m[1]]) process.env[m[1]] = value;
  }
  return true;
}

/**
 * テキストを 1 通送る。例外は投げず、結果を返す。
 * @returns {Promise<{ ok: boolean, skipped?: boolean, status?: number, mode?: "push" | "broadcast", error?: string }>}
 */
export async function sendLineMessage(text, { token = process.env.LINE_CHANNEL_ACCESS_TOKEN, userId = process.env.LINE_USER_ID } = {}) {
  if (!token) return { ok: false, skipped: true, error: "LINE_CHANNEL_ACCESS_TOKEN が未設定" };
  const body = trimForLine(text);
  if (!body) return { ok: false, skipped: true, error: "本文が空" };
  const mode = userId ? "push" : "broadcast";
  const payload = { messages: [{ type: "text", text: body }] };
  if (userId) payload.to = userId;
  try {
    const res = await fetch(mode === "push" ? PUSH_URL : BROADCAST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) return { ok: true, status: res.status, mode };
    // エラー本文（{"message": "..."}）だけを返す。リクエストの中身（トークン・ID）は含めない
    const detail = await res
      .json()
      .then((j) => j?.message ?? "")
      .catch(() => "");
    return { ok: false, status: res.status, mode, error: detail || res.statusText };
  } catch (e) {
    return { ok: false, mode, error: String(e?.message ?? e) };
  }
}

/** 結果を 1 行で表示する（GitHub Actions では警告として目立たせる） */
export function logLineResult(r) {
  if (r.ok) console.log(`LINE に送信しました（${r.mode}・HTTP ${r.status}）`);
  else if (r.skipped) console.log(`LINE への送信はスキップしました（${r.error}）`);
  else console.warn(`::warning::LINE への送信に失敗しました（${r.mode ?? "-"}・HTTP ${r.status ?? "-"}）: ${r.error}`);
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

async function cli() {
  const args = process.argv.slice(2);
  const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  loadLineEnvFile(opt("env-file"));
  const file = opt("file");
  const text = opt("text") ?? (file ? readFileSync(file, "utf8") : await readStdin());
  const result = await sendLineMessage(text);
  logLineResult(result);
  if (args.includes("--strict") && !result.ok) process.exit(1);
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  cli().catch((e) => {
    console.warn(`::warning::LINE 通知の処理に失敗しました: ${e.message}`);
    if (process.argv.includes("--strict")) process.exit(1);
  });
}
