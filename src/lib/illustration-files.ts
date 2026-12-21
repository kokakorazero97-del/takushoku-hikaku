/**
 * イラスト画像（public/images/illustrations/<file>.webp）のパスと有無。3 サイト共通。
 * ビルド時に実ファイルがあるかを確かめ、無い絵は選ばない（同じサイトの別の絵か、従来の記号アイコンで代わりにする）。
 * 画像は site-ops/tools/convert-illustrations.mjs で作る（挿絵・ヒーロー 960×640、吹き出しの人物 240×240。quality 82）。
 */
import { existsSync } from "node:fs";
import path from "node:path";

export const ILLUSTRATION_DIR = "/images/illustrations";
export const illustrationSrc = (file: string) => `${ILLUSTRATION_DIR}/${file}.webp`;

const cache = new Map<string, boolean>();
export const hasIllustration = (file: string) => {
  if (!cache.has(file)) cache.set(file, existsSync(path.join(process.cwd(), "public", ILLUSTRATION_DIR, `${file}.webp`)));
  return cache.get(file)!;
};
