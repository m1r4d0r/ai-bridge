// 대화에 보여 줄 미리보기(JPEG, 긴 변 1024px)와 원본 해상도, 아이콘 확인용 작은 사본.
import path from "node:path";
import sharp from "sharp";
import { config } from "./config.js";

/**
 * 원본 옆에 <이름>_<크기>px.png 작은 사본을 저장한다 (투명 배경 유지, 정사각형 안에 맞춤).
 * 반환: [{ size, path, base64 }]
 */
export async function saveSmallCopies(imagePath, sizes) {
  const out = [];
  const { dir, name } = path.parse(imagePath);
  for (const size of [...new Set(sizes)].filter((s) => s >= 8 && s <= 512).sort((a, b) => b - a)) {
    const dest = path.join(dir, `${name}_${size}px.png`);
    const data = await sharp(imagePath)
      .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: "lanczos3" })
      .png()
      .toBuffer();
    await sharp(data).toFile(dest);
    out.push({ size, path: dest, base64: data.toString("base64") });
  }
  return out;
}

export async function makePreview(imagePath) {
  const meta = await sharp(imagePath).metadata();
  const { data, info } = await sharp(imagePath)
    .resize(config.previewMaxSide, config.previewMaxSide, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: config.previewQuality, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });

  return {
    base64: data.toString("base64"),
    bytes: data.length,
    width: meta.width,
    height: meta.height,
    previewWidth: info.width,
    previewHeight: info.height,
  };
}
