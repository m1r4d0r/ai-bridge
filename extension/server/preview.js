// 대화에 보여 줄 미리보기(JPEG, 긴 변 1024px)와 원본 해상도.
import sharp from "sharp";
import { config } from "./config.js";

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
