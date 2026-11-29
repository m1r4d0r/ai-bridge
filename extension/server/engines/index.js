// 엔진 목록과 고르기.
import { config, ENGINE_IDS } from "../config.js";
import antigravity from "./antigravity.js";
import codex from "./codex.js";

export const ENGINES = { gpt: codex, gemini: antigravity };
export { ENGINE_IDS };

export function getEngine(id) {
  const engine = ENGINES[id ?? config.defaultEngine];
  if (!engine) throw new Error(`알 수 없는 엔진: ${id} (gpt 또는 gemini)`);
  return engine;
}

/** 엔진 설치 정보(버전 포함). Antigravity는 버전을 따로 물어봐야 한다. */
export async function findInstall(engine) {
  return engine.findWithVersion ? engine.findWithVersion() : engine.find();
}
