// 서버 전체에서 쓰는 경로와 설정값.
// 값은 Claude 확장 프로그램 설정 화면 → manifest.json의 env → 여기 순서로 들어온다.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = os.homedir();
// 기능 묶음(core)의 최상위 폴더. 확장 프로그램에 들어 있던 것이든 업데이트로 받은 것이든 core.json이 있다.
const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max", "ultra"];
export const ENGINE_IDS = ["gpt", "gemini"];

/** 설정 칸이 비어 있으면 Claude가 "${user_config.x}"를 그대로 넘기므로 빈 값으로 본다. */
export function envValue(name) {
  const v = (process.env[name] ?? "").trim();
  return v === "" || v.includes("${") ? "" : v;
}

const flag = (name, fallback = true) => {
  const v = envValue(name).toLowerCase();
  return v === "" ? fallback : v !== "false";
};
const choice = (name, allowed, fallback) => {
  const v = envValue(name).toLowerCase();
  return allowed.includes(v) ? v : fallback;
};
const seconds = (name, fallback, min, max) => {
  const n = Number(envValue(name));
  return (Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : fallback) * 1000;
};

/** Windows "문서" 폴더 (OneDrive 등으로 옮겨져 있으면 그 위치). */
function documentsDir() {
  try {
    const out = execFileSync(
      "reg.exe",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Shell Folders", "/v", "Personal"],
      { encoding: "utf8", windowsHide: true, timeout: 5000 },
    );
    const m = out.match(/Personal\s+REG_\w+\s+(.+)/);
    if (m && fs.existsSync(m[1].trim())) return m[1].trim();
  } catch {}
  return path.join(home, "Documents");
}

const root = envValue("AI_BRIDGE_ROOT") || path.join(documentsDir(), "AI 브리지");
// 프로그램이 쓰는 파일. Store판 Claude는 확장 프로그램이 AppData에 새로 만드는 폴더를 숨은 위치로 돌리므로 사용자 폴더 아래에 둔다.
const dataDir = envValue("AI_BRIDGE_DATA_DIR") || path.join(home, ".ai-bridge");

export const config = {
  // 기능 묶음(core) 버전
  version: JSON.parse(fs.readFileSync(path.join(coreRoot, "core.json"), "utf8")).version,

  // 사용자가 보는 폴더
  root,
  imagesDir: path.join(root, "이미지"),
  referencesDir: path.join(root, "참고이미지"),
  answersDir: path.join(root, "질문답변"),

  // 프로그램 파일
  dataDir,
  workRoot: path.join(dataDir, "work"),
  statePath: path.join(dataDir, "state.json"),

  // 켜고 끄는 기능
  imageEnabled: flag("AI_BRIDGE_IMAGE"),
  askEnabled: flag("AI_BRIDGE_ASK"),

  defaultEngine: choice("AI_BRIDGE_DEFAULT_ENGINE", ENGINE_IDS, "gpt"),
  engines: {
    gpt: {
      model: envValue("AI_BRIDGE_GPT_MODEL"),
      effort: choice("AI_BRIDGE_GPT_EFFORT", EFFORT_LEVELS, "high"),
    },
    gemini: {
      model: envValue("AI_BRIDGE_GEMINI_MODEL"),
      effort: choice("AI_BRIDGE_GEMINI_EFFORT", EFFORT_LEVELS, "high"),
    },
  },

  imageTimeoutMs: seconds("AI_BRIDGE_IMAGE_TIMEOUT_SEC", 400, 60, 1200),
  askTimeoutMs: seconds("AI_BRIDGE_ASK_TIMEOUT_SEC", 180, 30, 900),
  // 도구가 응답 전에 기다리는 최대 시간. Claude 쪽 대기 한도(약 140초)보다 짧게 두고, 넘으면 작업 번호를 돌려준다
  responseWaitMs: seconds("AI_BRIDGE_WAIT_SEC", 100, 10, 600),
  autoUpdateCli: flag("AI_BRIDGE_AUTO_UPDATE_CLI"),

  previewMaxSide: 1024,
  previewQuality: 85,
  maxReferences: 4,
};
