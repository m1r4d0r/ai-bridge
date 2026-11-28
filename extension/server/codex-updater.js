// Codex CLI 설치·업데이트 (Node·npm 불필요).
// npm 저장소에서 이 PC용 Codex 패키지(@openai/codex@<버전>-win32-x64)를 직접 받아
// 무결성 값(sha512)을 확인하고 config.codexDir/<버전>/ 에 푼다.
// 하루 한 번 최신 버전을 확인해 더 새 버전이면 같은 방식으로 받는다.
// 생성 작업과 겹치지 않도록 호출하는 쪽에서 대기열에 넣어 실행한다.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { config } from "./config.js";
import { INSTALLED_MARK, PLATFORM, compareVersions, exeInPackage, installedCodexVersion, runCodexShort } from "./codex.js";

export { compareVersions };

const DAY_MS = 24 * 60 * 60 * 1000;
const REGISTRY = "https://registry.npmjs.org/@openai/codex";
const WINDOWS_TAR = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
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

export async function fetchLatestCodexVersion() {
  const res = await fetch(`${REGISTRY}/latest`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`npm 저장소 응답 ${res.status}`);
  return (await res.json()).version;
}

/**
 * Codex <version>("latest" 가능)을 받아 config.codexDir/<버전>/ 에 설치한다.
 * onProgress(받은 MB, 전체 MB)로 진행 상황을 알린다. 설치한 버전을 돌려준다.
 */
export async function installCodex(version = "latest", { onProgress } = {}) {
  const resolved = version === "latest" ? await fetchLatestCodexVersion() : version;
  const metaRes = await fetch(`${REGISTRY}/${resolved}-${PLATFORM.suffix}`, { signal: AbortSignal.timeout(15000) });
  if (!metaRes.ok) throw new Error(`Codex ${resolved} (${PLATFORM.suffix}) 정보를 찾지 못했습니다 (${metaRes.status}).`);
  const { dist } = await metaRes.json();
  if (!dist?.tarball || !dist?.integrity?.startsWith("sha512-")) throw new Error("npm 저장소의 Codex 파일 정보가 올바르지 않습니다.");

  // 버전 폴더에 바로 풀고, 확인이 끝나면 완료 표시(INSTALLED_MARK)를 남긴다. 표시 없는 폴더는 쓰지 않는다.
  // (큰 폴더 이름 바꾸기는 백신이 새 exe를 검사하는 동안 실패하기 쉬워서 하지 않는다.)
  fs.mkdirSync(config.codexDir, { recursive: true });
  const target = path.join(config.codexDir, resolved);
  const tgz = `${target}.tgz`;
  if (fs.existsSync(path.join(target, INSTALLED_MARK))) return resolved;
  removeDir(target);

  let ok = false;
  try {
    const res = await fetch(dist.tarball, { signal: AbortSignal.timeout(20 * 60 * 1000) });
    if (!res.ok || !res.body) throw new Error(`Codex 내려받기 실패 (${res.status})`);
    const total = Number(res.headers.get("content-length")) || 0;
    const hash = crypto.createHash("sha512");
    let received = 0;
    let lastReport = 0;
    await pipeline(
      Readable.fromWeb(res.body),
      new Transform({
        transform(chunk, _enc, cb) {
          hash.update(chunk);
          received += chunk.length;
          if (onProgress && received - lastReport > 20 * 1024 * 1024) {
            lastReport = received;
            onProgress(Math.round(received / 1048576), Math.round(total / 1048576));
          }
          cb(null, chunk);
        },
      }),
      fs.createWriteStream(tgz),
    );
    if (`sha512-${hash.digest("base64")}` !== dist.integrity) {
      throw new Error("받은 Codex 파일의 무결성 값이 npm 저장소 값과 달라 설치하지 않았습니다.");
    }

    fs.mkdirSync(target, { recursive: true });
    await new Promise((resolve, reject) =>
      execFile(WINDOWS_TAR, ["-xzf", tgz, "-C", target], { windowsHide: true }, (err, _o, stderr) =>
        err ? reject(new Error(`압축 풀기 실패: ${stderr || err.message}`)) : resolve(),
      ),
    );
    const exe = exeInPackage(path.join(target, "package"));
    const check = await runCodexShort(["--version"], { codex: { exe, source: "managed" }, timeoutMs: 60000 });
    if (!check.ok || !check.text.includes(resolved)) {
      throw new Error(`받은 Codex가 실행되지 않습니다: ${check.text.split("\n")[0]}`);
    }
    fs.writeFileSync(path.join(target, INSTALLED_MARK), new Date().toISOString(), "utf8");
    ok = true;
  } finally {
    removeFile(tgz);
    if (!ok) removeDir(target);
  }
  removeOldManaged(resolved);
  return resolved;
}

/** 방금 설치한 버전 말고 예전에 받아 둔 Codex와 덜 받은 폴더를 지운다 (잠겨 있으면 다음에). */
function removeOldManaged(keep) {
  let names = [];
  try {
    names = fs.readdirSync(config.codexDir);
  } catch {}
  for (const n of names) {
    if (n === keep) continue;
    const full = path.join(config.codexDir, n);
    if (n.endsWith(".tgz")) removeFile(full);
    else if (/^\d+\.\d+\.\d+/.test(n)) removeDir(full);
  }
}

/** 잠깐 잠긴 파일(백신 검사 등)은 몇 번 다시 시도하고, 그래도 안 되면 남겨 둔다. */
function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
  } catch (err) {
    console.error(`[gpt-image-bridge] 지우지 못해 다음에 다시 시도: ${dir} (${err.code ?? err.message})`);
  }
}

function removeFile(file) {
  try {
    fs.rmSync(file, { force: true, maxRetries: 8, retryDelay: 500 });
  } catch {}
}

/**
 * 마지막 확인이 하루 넘게 지났으면 확인하고, 새 버전이 있으면 받아 설치한다.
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
