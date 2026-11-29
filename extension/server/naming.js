// 저장 폴더·파일 이름 결정. 같은 이름이 있으면 _v02, _v03 … 으로 올린다.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

const pad = (n) => String(n).padStart(2, "0");

export function dateStamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function timeStamp(d = new Date()) {
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

/** 이미지 저장 폴더: 지정이 없으면 이미지\<엔진 폴더>. 상대 경로는 그 엔진 폴더 아래로 본다. */
export function resolveImageFolder(engineFolder, folder) {
  const base = path.join(config.imagesDir, engineFolder);
  const raw = stripQuotes(folder);
  if (!raw) return base;
  return path.isAbsolute(raw) ? path.normalize(raw) : path.join(base, raw);
}

/** 파일 이름에 쓸 수 없는 글자를 _로 바꾸고, 붙어 온 확장자는 뗀다. 없으면 <prefix>_YYYYMMDD_HHMMSS. */
export function cleanBaseName(filename, prefix, now = new Date()) {
  const fallback = `${prefix}_${timeStamp(now)}`;
  let name = stripQuotes(filename);
  if (!name) return fallback;
  name = name.replace(/\.(png|jpe?g|webp|md)$/i, "");
  name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").trim();
  return name || fallback;
}

const OCCUPYING_EXT = [".png", ".jpg", ".jpeg", ".webp", ".md"];

/** folder 안에서 같은 이름의 이미지·기록 파일이 하나도 없는 이름을 찾는다. */
export function nextFreeName(folder, base) {
  const taken = (name) => OCCUPYING_EXT.some((ext) => fs.existsSync(path.join(folder, name + ext)));
  if (!taken(base)) return base;
  for (let v = 2; v < 1000; v++) {
    const candidate = `${base}_v${pad(v)}`;
    if (!taken(candidate)) return candidate;
  }
  throw new Error(`"${base}" 이름의 버전이 너무 많습니다 (v999 초과).`);
}

/** 질문 기록 파일 이름: 2026-11-29_1503_<질문 앞부분>. */
export function answerBaseName(question, now = new Date()) {
  const head = String(question)
    .replace(/\s+/g, " ")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
    .trim()
    .slice(0, 30)
    .replace(/[. ]+$/, "");
  return `${dateStamp(now)}_${pad(now.getHours())}${pad(now.getMinutes())}_${head || "질문"}`;
}

export function stripQuotes(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^["']+|["']+$/g, "").trim();
}
