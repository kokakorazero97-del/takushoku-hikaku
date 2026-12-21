/**
 * アイキャッチ・OGP 画像の描画（ビルド時のみ）。satori で SVG を作り、@resvg/resvg-js で PNG にする。
 * 記事タイプ別に 4 つのテンプレート（versus / comparison / guide / service）。色はサイト別の VISUAL（article-parts.ts）。
 * 文字は assets/fonts/NotoSansJP-Bold.otf（SIL Open Font License 1.1。同じフォルダに OFL.txt）だけを使い、外部から取得しない。
 * 文字数から文字サイズを選び（fitSize）、それでも収まらない分は lineClamp で切るので、枠からはみ出さない。3 サイト共通。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { VISUAL } from "./article-parts";
import { SITE_NAME } from "./data";
import { OG_SIZE } from "./og-path";

export type OgInput =
  | { type: "comparison"; title: string; label: string }
  | { type: "versus"; title: string; label: string; names: [string, string] }
  | { type: "guide"; title: string; label: string }
  | { type: "service"; title: string; label: string; name: string };

const ROOT = process.cwd();
let font: Buffer | undefined;

type Node = { type: string; props: Record<string, unknown> };
const el = (type: string, style: Record<string, unknown>, children?: unknown, extra: Record<string, unknown> = {}): Node => ({
  type,
  props: { style, children, ...extra },
});
/**
 * 大きく出すサービス名は読みがな・英字表記の括弧（例:「（ナッシュ）」「（first spoon）」）だけを外す。英字と括弧が続くと satori が途中で折り返せず、はみ出しやすいため。
 * 漢字を含む括弧（例:「（ヘルシー御膳）」のような商品名・プラン名）は読みがなではないので残す
 */
const READING_PAREN = /（[\p{Script=Katakana}\p{Script=Hiragana}ー・ A-Za-z0-9!&.'-]+）/gu;
const displayName = (name: string) => name.replace(READING_PAREN, " ").replace(/\s+/g, " ").trim() || name;
const svgUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

/** 文字の幅の目安（全角 = 1）。英大文字は約 0.7、ほかの英数字・記号は約 0.55、空白は約 0.3 */
const charUnits = (ch: string) => (/[A-Z]/.test(ch) ? 0.7 : ch === " " ? 0.3 : /[\x21-\x7e]/.test(ch) ? 0.55 : 1);

/** 文字数から、幅 width・maxLines 行に収まる最大の文字サイズを選ぶ */
export function fitSize(text: string, width: number, maxLines: number, sizes: number[]): { size: number; lines: number } {
  const units = [...text].reduce((n, ch) => n + charUnits(ch), 0);
  for (const size of sizes) {
    const perLine = Math.floor((width * 0.96) / size);
    const lines = Math.ceil(units / perLine);
    if (lines <= maxLines) return { size, lines };
  }
  return { size: sizes[sizes.length - 1], lines: maxLines };
}

/** 枠からはみ出さないテキストのブロック（選んだ文字サイズ＋lineClamp） */
function textBlock(text: string, o: { width: number; maxLines: number; sizes: number[]; color: string; lineHeight?: number; align?: "left" | "center" }) {
  const lh = o.lineHeight ?? 1.35;
  const { size } = fitSize(text, o.width, o.maxLines, o.sizes);
  return el(
    "div",
    {
      display: "block", width: o.width, fontSize: size, lineHeight: lh, color: o.color, textAlign: o.align ?? "left",
      lineClamp: o.maxLines, overflow: "hidden", maxHeight: Math.ceil(size * lh * o.maxLines) + 2,
    },
    text,
  );
}

/** 下部のサイト名（小さな色の四角＋サイト名） */
const siteMark = (color: string) =>
  el("div", { display: "flex", alignItems: "center" }, [
    el("div", { width: 18, height: 18, borderRadius: 5, backgroundColor: VISUAL.accent, marginRight: 12 }),
    el("div", { display: "flex", fontSize: 26, color }, SITE_NAME),
  ]);

const pill = (text: string, bg: string, color: string, fontSize = 26) =>
  el("div", { display: "flex", backgroundColor: bg, color, fontSize, padding: "6px 22px", borderRadius: 9999 }, text);

// ---- versus: 左右に 2 社名・中央に VS バッジ・下にタイトルとサイト名 ----
function versus(input: Extract<OgInput, { type: "versus" }>): Node {
  const panel = (name: string) =>
    el(
      "div",
      {
        display: "flex", alignItems: "center", justifyContent: "center", width: 470, height: 250, boxSizing: "border-box",
        padding: "0 36px", backgroundColor: "#ffffff", borderRadius: 28, border: `3px solid ${VISUAL.brandLight2}`,
      },
      [textBlock(displayName(name), { width: 390, maxLines: 2, sizes: [64, 58, 52, 46, 40, 36, 32], color: VISUAL.brandDark, align: "center", lineHeight: 1.25 })],
    );
  return el(
    "div",
    {
      width: OG_SIZE.width, height: OG_SIZE.height, display: "flex", flexDirection: "column", boxSizing: "border-box",
      padding: "44px 56px 36px", backgroundColor: VISUAL.brandLight, fontFamily: "NotoSansJP",
      backgroundImage: `radial-gradient(circle, ${VISUAL.brandLight2} 11%, rgba(0,0,0,0) 13%)`, backgroundSize: "30px 30px",
    },
    [
      el("div", { display: "flex" }, [pill(input.label, VISUAL.brand, "#ffffff")]),
      el("div", { display: "flex", alignItems: "center", justifyContent: "space-between", position: "relative", marginTop: 26 }, [
        panel(input.names[0]),
        panel(input.names[1]),
        el(
          "div",
          {
            position: "absolute", left: 1088 / 2 - 62, top: 250 / 2 - 62, width: 124, height: 124, borderRadius: 9999,
            display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: VISUAL.accent, color: "#ffffff",
            fontSize: 50, border: "8px solid #ffffff",
          },
          "VS",
        ),
      ]),
      el("div", { display: "flex", flexDirection: "column", justifyContent: "space-between", flexGrow: 1, marginTop: 30 }, [
        textBlock(input.title, { width: 1088, maxLines: 2, sizes: [50, 46, 42, 38, 34, 30], color: VISUAL.brandDark }),
        siteMark(VISUAL.brand),
      ]),
    ],
  );
}

// ---- comparison: ドット背景・上部のカテゴリリボン・右に比較チャート風の装飾 ----
function comparison(input: Extract<OgInput, { type: "comparison" }>): Node {
  const bars = [0.46, 0.72, 0.58, 0.9];
  const chart = el(
    "div",
    {
      display: "flex", flexDirection: "column", justifyContent: "flex-end", width: 300, height: 300, boxSizing: "border-box",
      padding: "28px 30px 26px", backgroundColor: "#ffffff", borderRadius: 28, border: `3px solid ${VISUAL.brandLight2}`,
    },
    [
      el("div", { display: "flex", alignItems: "flex-end", justifyContent: "space-between", height: 196, borderBottom: `4px solid ${VISUAL.brandLight2}` },
        bars.map((h, i) =>
          el("div", { width: 42, height: Math.round(186 * h), borderRadius: "10px 10px 0 0", backgroundColor: i === 3 ? VISUAL.accent : i % 2 ? VISUAL.brand : VISUAL.brandLight2 }),
        ),
      ),
      el("div", { display: "flex", justifyContent: "space-between", marginTop: 16 },
        [0, 1, 2, 3].map(() => el("div", { width: 42, height: 10, borderRadius: 5, backgroundColor: VISUAL.brandLight2 })),
      ),
    ],
  );
  return el(
    "div",
    {
      width: OG_SIZE.width, height: OG_SIZE.height, display: "flex", flexDirection: "column", boxSizing: "border-box",
      backgroundColor: "#ffffff", fontFamily: "NotoSansJP",
      backgroundImage: `radial-gradient(circle, ${VISUAL.brandLight2} 11%, rgba(0,0,0,0) 13%)`, backgroundSize: "28px 28px",
    },
    [
      el("div", { display: "flex", alignItems: "center", height: 84, padding: "0 56px", backgroundColor: VISUAL.brand }, [
        el("div", { display: "flex", width: 14, height: 40, backgroundColor: VISUAL.accent, marginRight: 18, borderRadius: 4 }),
        el("div", { display: "flex", fontSize: 32, color: "#ffffff" }, input.label),
      ]),
      el("div", { display: "flex", flexGrow: 1, alignItems: "center", justifyContent: "space-between", padding: "0 56px" }, [
        textBlock(input.title, { width: 700, maxLines: 3, sizes: [60, 56, 52, 48, 44, 40, 37, 34], color: VISUAL.brandDark }),
        chart,
      ]),
      el("div", { display: "flex", padding: "0 56px 36px" }, [siteMark(VISUAL.brand)]),
    ],
  );
}

// ---- guide: ノート風の罫線・左のリング付きの帯・GUIDE バッジ・右にチェックリスト ----
function guide(input: Extract<OgInput, { type: "guide" }>): Node {
  const check = svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
  );
  const checklist = el(
    "div",
    { display: "flex", flexDirection: "column", width: 250, padding: "26px 26px 10px", backgroundColor: "#ffffff", borderRadius: 24, border: `3px solid ${VISUAL.brandLight2}` },
    [0, 1, 2].map((i) =>
      el("div", { display: "flex", alignItems: "center", marginBottom: 18 }, [
        el("div", { display: "flex", alignItems: "center", justifyContent: "center", width: 48, height: 48, borderRadius: 12, backgroundColor: i < 2 ? VISUAL.brand : VISUAL.brandLight2, marginRight: 16 },
          i < 2 ? [el("img", { width: 32, height: 32 }, undefined, { src: check, width: 32, height: 32 })] : undefined),
        el("div", { display: "flex", width: 130 - i * 22, height: 14, borderRadius: 7, backgroundColor: VISUAL.brandLight2 }),
      ]),
    ),
  );
  return el(
    "div",
    { width: OG_SIZE.width, height: OG_SIZE.height, display: "flex", backgroundColor: VISUAL.brandLight, fontFamily: "NotoSansJP", padding: 34, boxSizing: "border-box" },
    [
      el(
        "div",
        {
          display: "flex", flexGrow: 1, borderRadius: 26, overflow: "hidden", backgroundColor: "#ffffff", border: `3px solid ${VISUAL.brandLight2}`,
        },
        [
          // 左の帯（ノートのリング）
          el("div", { display: "flex", flexDirection: "column", justifyContent: "space-around", alignItems: "center", width: 64, backgroundColor: VISUAL.brand, padding: "30px 0" },
            [0, 1, 2, 3, 4].map(() => el("div", { width: 22, height: 22, borderRadius: 9999, backgroundColor: VISUAL.brandLight })),
          ),
          el(
            "div",
            {
              display: "flex", flexDirection: "column", flexGrow: 1, padding: "40px 48px 30px",
              backgroundImage: `linear-gradient(to bottom, transparent 55px, ${VISUAL.brandLight} 55px, ${VISUAL.brandLight} 57px)`, backgroundSize: "100% 57px",
            },
            [
              el("div", { display: "flex", alignItems: "center" }, [
                pill("GUIDE", VISUAL.accent, "#ffffff", 28),
                el("div", { display: "flex", marginLeft: 18, fontSize: 26, color: VISUAL.brand }, input.label),
              ]),
              el("div", { display: "flex", flexGrow: 1, alignItems: "center", justifyContent: "space-between" }, [
                textBlock(input.title, { width: 690, maxLines: 3, sizes: [58, 54, 50, 46, 42, 38, 35, 32], color: VISUAL.brandDark }),
                checklist,
              ]),
              siteMark(VISUAL.brand),
            ],
          ),
        ],
      ),
    ],
  );
}

// ---- service: ブランド色の帯・「サービス詳細・料金まとめ」・大きなサービス名 ----
function service(input: Extract<OgInput, { type: "service" }>): Node {
  return el(
    "div",
    { width: OG_SIZE.width, height: OG_SIZE.height, display: "flex", flexDirection: "column", backgroundColor: "#ffffff", fontFamily: "NotoSansJP" },
    [
      el(
        "div",
        {
          display: "flex", flexDirection: "column", justifyContent: "center", height: 400, padding: "0 64px", backgroundColor: VISUAL.brand,
          backgroundImage: `radial-gradient(circle, rgba(255,255,255,0.12) 10%, rgba(0,0,0,0) 12%)`, backgroundSize: "30px 30px",
        },
        [
          el("div", { display: "flex" }, [
            el("div", { display: "flex", fontSize: 30, color: VISUAL.brand, backgroundColor: "#ffffff", padding: "6px 24px", borderRadius: 9999 }, "サービス詳細・料金まとめ"),
          ]),
          el("div", { display: "flex", marginTop: 30 }, [
            textBlock(displayName(input.name), { width: 1072, maxLines: 2, sizes: [96, 86, 78, 70, 62, 56, 50, 44], color: "#ffffff", lineHeight: 1.2 }),
          ]),
        ],
      ),
      el("div", { display: "flex", height: 10, backgroundColor: VISUAL.accent }),
      el("div", { display: "flex", flexDirection: "column", justifyContent: "space-between", flexGrow: 1, padding: "30px 64px 36px" }, [
        textBlock(input.label, { width: 1072, maxLines: 1, sizes: [36, 32, 28, 24], color: VISUAL.brandDark }),
        siteMark(VISUAL.brand),
      ]),
    ],
  );
}

export async function renderOgPng(input: OgInput): Promise<ArrayBuffer> {
  font ??= readFileSync(path.join(ROOT, "assets/fonts/NotoSansJP-Bold.otf"));
  const tree =
    input.type === "versus" ? versus(input) : input.type === "guide" ? guide(input) : input.type === "service" ? service(input) : comparison(input);
  const svg = await satori(tree as never, {
    ...OG_SIZE,
    fonts: [{ name: "NotoSansJP", data: font, weight: 700, style: "normal" }],
  });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: OG_SIZE.width } }).render().asPng();
  return new Uint8Array(png).buffer as ArrayBuffer;
}
