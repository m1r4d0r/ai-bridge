// Codex CLI 업데이트: 하루 한 번 npm 저장소의 최신 버전을 확인하고, 더 새 버전이면 설치한다.
// 생성 작업과 겹치지 않도록 호출하는 쪽에서 대기열에 넣어 실행한다.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { installedCodexVersion, npmArgs } from "./codex.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const statePath = () => path.join(config.tempRoot, "state.json");

export function readState() {
  try {
    return JSON.parse(fs.readFileSync(statePath(), "utf8"));
  } catch {
    return {};
  }
}

function writeState(patch) {
  fs.mkdirSync(config.tempRoot, { recursive: true });
  fs.writeFileSync(statePath(), JSON.stringify({ ...readState(), ...patch }, null, 2), "utf8");
}

/** "0.172.0" 비교. a가 더 크면 양수. 숫자 부분만 본다. */
export function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

export async function fetchLatestCodexVersion() {
  const res = await fetch("https://registry.npmjs.org/@openai/codex/latest", {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`npm 저장소 응답 ${res.status}`);
  return (await res.json()).version;
}

/** npm i -g @openai/codex@<version>. 성공하면 설치된 버전을 돌려준다. */
export function installCodex(version = "latest") {
  return new Promise((resolve, reject) => {
    execFile(
      "cmd.exe",
      npmArgs(`install -g @openai/codex@${version}`),
      { windowsHide: true, windowsVerbatimArguments: true, timeout: 5 * 60 * 1000, encoding: "utf8" },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || stdout || err.message).trim()));
        resolve(installedCodexVersion());
      },
    );
  });
}

/**
 * 마지막 확인이 하루 넘게 지났으면 확인하고, 새 버전이 있으면 설치한다.
 * 결과 알림은 state.notice에 남겨 다음 응답에 붙인다.
 */
export async function updateCodexIfDue({ force = false } = {}) {
  if (!config.autoUpdateCodex && !force) return;
  const state = readState();
  if (!force && state.lastCheck && Date.now() - state.lastCheck < DAY_MS) return;

  const current = installedCodexVersion();
  if (!current) return;
  try {
    const latest = await fetchLatestCodexVersion();
    writeState({ lastCheck: Date.now(), latestCodex: latest });
    if (compareVersions(latest, current) <= 0) return;
    const installed = await installCodex(latest);
    writeState({ notice: `Codex CLI를 ${current} → ${installed}(으)로 업데이트했습니다.` });
  } catch (err) {
    writeState({ lastCheck: Date.now(), notice: `Codex 업데이트 확인 실패: ${err.message.split("\n")[0]}` });
  }
}

/** 남아 있는 알림을 꺼내고 지운다. */
export function takeNotice() {
  const { notice } = readState();
  if (notice) writeState({ notice: null });
  return notice ?? null;
}
