// 서버 전체에서 쓰는 경로와 설정값.
// 값은 Claude 확장 프로그램 설정 화면 → manifest.json의 env → 여기 순서로 들어온다.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = os.homedir();
// 기능 묶음(core)의 최상위 폴더. 확장 프로그램에 들어 있던 것이든 업데이트로 받은 것이든 core.json이 있다.
const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh"];

/** 설정 칸이 비어 있으면 Claude가 "${user_config.x}"를 그대로 넘기므로 빈 값으로 본다. */
function envValue(name) {
  const v = (process.env[name] ?? "").trim();
  return v === "" || v.includes("${") ? "" : v;
}

function effortValue() {
  const v = envValue("GPT_IMAGE_EFFORT").toLowerCase();
  return EFFORT_LEVELS.includes(v) ? v : "high";
}

function numberValue(name, fallback, min, max) {
  const n = Number(envValue(name));
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : fallback;
}

const imageRoot = envValue("GPT_IMAGE_OUTPUT_ROOT") || path.join(home, "Pictures", "gpt-images");

export const config = {
  // 기능 묶음(core) 버전
  version: JSON.parse(fs.readFileSync(path.join(coreRoot, "core.json"), "utf8")).version,

  // 이미지 기본 폴더와 그 아래 두 하위 폴더
  imageRoot,
  outputsDir: path.join(imageRoot, "결과물"),
  referencesDir: path.join(imageRoot, "참고이미지"),

  // Codex 홈 폴더(로그인·설정). 생성 이미지는 <codexHome>/generated_images/<세션ID>/ 아래에 생긴다
  codexHome: process.env.CODEX_HOME || path.join(home, ".codex"),

  // 이 확장 프로그램이 직접 받아 두는 Codex 실행 파일 폴더. 확장 프로그램을 업데이트·재설치해도 남는다
  codexDir:
    envValue("GPT_IMAGE_CODEX_DIR") ||
    path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "gpt-image-bridge", "codex"),

  // 기본 추론 강도 (도구 호출마다 바꿀 수 있음)
  reasoningEffort: effortValue(),

  timeoutMs: numberValue("GPT_IMAGE_TIMEOUT_SEC", 300, 60, 900) * 1000,

  autoUpdateCodex: envValue("GPT_IMAGE_AUTO_UPDATE_CODEX") !== "false",

  // 실행마다 만드는 임시 작업 폴더, 업데이트 확인 기록 등 지워져도 되는 파일
  tempRoot: path.join(os.tmpdir(), "gpt-image-bridge"),

  previewMaxSide: 1024,
  previewQuality: 85,
  maxReferences: 4,
};
