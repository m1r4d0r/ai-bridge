// 생성 이미지 찾기, 참고 이미지 경로 해석, 참고이미지 폴더 목록.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
const REFERENCE_EXT = /\.(png|jpe?g|webp|gif)$/i;

/**
 * 1순위: <codexHome>/generated_images/<세션ID>/ 안의 이미지.
 * 세션 ID가 없거나 비어 있으면, 작업 폴더와 generated_images 아래에서 실행 시작 이후 생긴 이미지.
 * 만들어진 순서대로 정렬해 돌려준다.
 */
export function findGeneratedImages({ threadId, startedAt, workDir }) {
  const generatedRoot = path.join(config.codexHome, "generated_images");

  if (threadId) {
    const found = listImages(path.join(generatedRoot, threadId), IMAGE_EXT);
    if (found.length) return found;
  }

  const since = startedAt - 2000;
  const recent = [
    ...listImages(workDir, IMAGE_EXT, true),
    ...listImages(generatedRoot, IMAGE_EXT, true),
  ].filter((f) => f.mtimeMs >= since);
  return dedupe(recent).sort((a, b) => a.mtimeMs - b.mtimeMs);
}

function listImages(dir, pattern, recursive = false) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory() && recursive) out.push(...listImages(full, pattern, true));
    else if (e.isFile() && pattern.test(e.name)) {
      const st = fs.statSync(full);
      out.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
    }
  }
  return out.sort((a, b) => a.mtimeMs - b.mtimeMs);
}

function dedupe(files) {
  const seen = new Set();
  return files.filter((f) => !seen.has(f.path) && seen.add(f.path));
}

/**
 * 참고 이미지 목록을 실제 파일 경로로 바꾼다.
 * 절대 경로는 그대로, 파일 이름이나 상대 경로는 참고이미지 폴더 기준으로 찾는다.
 */
export function resolveReferences(items = []) {
  if (items.length > config.maxReferences) {
    throw new Error(`참고 이미지는 최대 ${config.maxReferences}장입니다 (받은 수: ${items.length}).`);
  }
  return items.map((raw) => {
    const cleaned = String(raw).trim().replace(/^["']+|["']+$/g, "");
    const p = path.isAbsolute(cleaned) ? cleaned : path.join(config.referencesDir, cleaned);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) {
      throw new Error(
        `참고 이미지를 찾을 수 없습니다: ${raw}\n(파일 이름만 쓰면 ${config.referencesDir} 안에서 찾습니다)`,
      );
    }
    if (!REFERENCE_EXT.test(p)) {
      throw new Error(`참고 이미지는 png·jpg·webp·gif만 됩니다: ${raw}`);
    }
    return path.normalize(p);
  });
}

/** 참고이미지 폴더의 이미지들 (최근 것 먼저). */
export function listReferenceImages() {
  return listImages(config.referencesDir, REFERENCE_EXT, true).sort((a, b) => b.mtimeMs - a.mtimeMs);
}
