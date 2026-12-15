/**
 * アイキャッチ・OGP 画像の描画（ビルド時のみ）。satori で SVG を作り、@resvg/resvg-js で PNG にする。
 * 文字は assets/fonts/NotoSansJP-Bold.otf（SIL Open Font License 1.1。同じフォルダに OFL.txt）を使い、外部から取得しない。
 * 右側の装飾は assets/og-motif.svg（site-ops/tools/gen-illustrations.mjs で作る）。サイトごとの色は article-parts.ts の VISUAL。3 サイト共通。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { VISUAL } from "./article-parts";
import { SITE_NAME } from "./data";
import { OG_SIZE } from "./og-path";

const ROOT = process.cwd();
let font: Buffer | undefined;
let motif: string | undefined;

type Node = { type: string; props: Record<string, unknown> };
const el = (type: string, style: Record<string, unknown>, children?: unknown, extra: Record<string, unknown> = {}): Node => ({
  type,
  props: { style, children, ...extra },
});

/** タイトルの長さから、はみ出さない最大の文字サイズを選ぶ（英数字は全角の約半分の幅として数える） */
function titleSize(title: string, width: number, height: number): number {
  const units = [...title].reduce((n, ch) => n + (/[\x20-\x7e]/.test(ch) ? 0.55 : 1), 0);
  for (const size of [66, 60, 54, 48, 44, 40, 36]) {
    const perLine = Math.floor(width / size);
    const maxLines = Math.floor(height / (size * 1.38));
    if (Math.ceil(units / perLine) <= maxLines) return size;
  }
  return 34;
}

export async function renderOgPng({ title, label }: { title: string; label: string }): Promise<ArrayBuffer> {
  font ??= readFileSync(path.join(ROOT, "assets/fonts/NotoSansJP-Bold.otf"));
  motif ??= `data:image/svg+xml;base64,${readFileSync(path.join(ROOT, "assets/og-motif.svg")).toString("base64")}`;
  const titleWidth = 700;
  const size = titleSize(title, titleWidth, 290);
  const tree = el(
    "div",
    {
      width: OG_SIZE.width, height: OG_SIZE.height, display: "flex", position: "relative",
      backgroundColor: "#eff6ff", fontFamily: "NotoSansJP",
    },
    [
      el("div", { position: "absolute", top: -140, right: -100, width: 460, height: 460, borderRadius: 9999, backgroundColor: "#dbeafe" }),
      el("div", { position: "absolute", bottom: -120, left: -80, width: 300, height: 300, borderRadius: 9999, backgroundColor: VISUAL.accentLight }),
      el(
        "div",
        {
          position: "absolute", top: 40, left: 40, right: 40, bottom: 40, boxSizing: "border-box",
          display: "flex", flexDirection: "column", justifyContent: "space-between",
          backgroundColor: "#ffffff", borderRadius: 32, padding: "48px 60px 40px", border: "2px solid #dbeafe",
        },
        [
          el("div", { display: "flex" }, [
            el("div", { display: "flex", backgroundColor: "#1e40af", color: "#ffffff", fontSize: 28, padding: "8px 24px", borderRadius: 9999 }, label),
          ]),
          el("div", { display: "flex", alignItems: "center", justifyContent: "space-between" }, [
            el("div", { display: "flex", width: titleWidth, fontSize: size, lineHeight: 1.38, color: "#0f172a" }, title),
            el("img", { width: 220, height: 220 }, undefined, { src: motif, width: 220, height: 220 }),
          ]),
          el("div", { display: "flex", alignItems: "center", borderTop: "3px solid #e2e8f0", paddingTop: 22 }, [
            el("div", { width: 22, height: 22, borderRadius: 6, backgroundColor: VISUAL.accent, marginRight: 14 }),
            el("div", { display: "flex", fontSize: 30, color: "#1e40af" }, SITE_NAME),
          ]),
        ],
      ),
    ],
  );
  const svg = await satori(tree as never, {
    ...OG_SIZE,
    fonts: [{ name: "NotoSansJP", data: font, weight: 700, style: "normal" }],
  });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: OG_SIZE.width } }).render().asPng();
  return new Uint8Array(png).buffer as ArrayBuffer;
}
