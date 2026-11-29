// 프로그램 상태 파일(~/.ai-bridge/state.json): 업데이트 확인 시각, 다음 응답에 붙일 알림, 엔진별 기록.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

export function readState() {
  try {
    return JSON.parse(fs.readFileSync(config.statePath, "utf8"));
  } catch {
    return {};
  }
}

export function writeState(patch) {
  fs.mkdirSync(path.dirname(config.statePath), { recursive: true });
  const next = { ...readState(), ...patch };
  fs.writeFileSync(config.statePath, JSON.stringify(next, null, 2), "utf8");
  return next;
}

/** 엔진별 상태 한 덩어리를 고친다. */
export function writeEngineState(id, patch) {
  const all = readState().engines ?? {};
  return writeState({ engines: { ...all, [id]: { ...(all[id] ?? {}), ...patch } } });
}

export function engineState(id) {
  return readState().engines?.[id] ?? {};
}

/** 다음 응답에 붙일 알림을 남긴다. */
export function addNotice(text) {
  const { notices = [] } = readState();
  writeState({ notices: [...notices, text] });
}

/** 남아 있는 알림을 꺼내고 지운다. */
export function takeNotices() {
  const { notices = [] } = readState();
  if (notices.length) writeState({ notices: [] });
  return notices;
}
