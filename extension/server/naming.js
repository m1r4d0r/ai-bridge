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

/** 지정 폴더가 없으면 결과물\YYYY-MM-DD. 상대 경로는 결과물 폴더 아래로 본다. */
export function resolveFolder(folder, now = new Date()) {
  const raw = stripQuotes(folder);
  if (!raw) return path.join(config.outputsDir, dateStamp(now));
  return path.isAbsolute(raw) ? path.normalize(raw) : path.join(config.outputsDir, raw);
}

/** 파일 이름에 쓸 수 없는 글자를 _로 바꾸고, 붙어 온 확장자는 뗀다. */
export function cleanBaseName(filename, now = new Date()) {
  let name = stripQuotes(filename);
  if (!name) return `gpt_${timeStamp(now)}`;
  name = name.replace(/\.(png|jpe?g|webp|md)$/i, "");
  name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").trim();
  return name || `gpt_${timeStamp(now)}`;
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

export function stripQuotes(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^["']+|["']+$/g, "").trim();
}
