// 엔진들이 같이 쓰는 것: 오류 종류, 프로그램 실행, 내려받기, 버전 비교.
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { SPAWN_GROUP, killTree } from "../platform.js";

export { killTree };

/** 실패 종류: not_installed | not_logged_in | login | quota | plan | timeout | no_image | engine_error */
export class EngineError extends Error {
  constructor(kind, message, detail = "") {
    super(message);
    this.kind = kind;
    this.detail = detail;
  }
}

const LOGIN_PATTERN =
  /not logged in|logged out|log ?in again|please sign in|authentication required|unauthori[sz]ed|\b401\b|token (is )?(expired|invalid|revoked)|refresh token|sign in again/i;
const QUOTA_PATTERN =
  /usage limit|rate.?limit|\b429\b|quota|too many requests|limit (reached|exceeded)|hit your .*limit|resource.?exhausted|try again (in|at|later)/i;

/** 오류 문구로 로그인 만료·한도 초과를 가려낸다. 어느 쪽도 아니면 engine_error. */
export function classifyFailure(text) {
  if (LOGIN_PATTERN.test(text)) return "login";
  if (QUOTA_PATTERN.test(text)) return "quota";
  return "engine_error";
}

/** "0.172.0" 비교. a가 더 크면 양수. */
export function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

/**
 * 프로그램을 실행하고 끝날 때까지 기다린다.
 * onLine(stdout 한 줄)으로 이벤트를 넘기고, 제한 시간이 지나면 하위 프로세스까지 끈다.
 * stopWhen(새로 나온 출력: 줄의 처음부터, 끝나지 않은 줄 포함)이 참이면 그 자리에서 끈다 (로그인 화면처럼 기다려 봐야 끝나지 않는 상태).
 * 반환: { code, stdout, stderr, timedOut, stopped, durationMs }
 */
export function runProcess(exe, args, { cwd, env = process.env, input, timeoutMs = 0, onLine, stopWhen } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(exe, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], ...SPAWN_GROUP });
    let stdout = "";
    let stderr = "";
    let buffered = "";
    let timedOut = false;
    let stopped = false;
    // 끝나지 않은 줄은 stdout·stderr 따로, 줄의 처음부터 들고 있는다.
    // 중간에서 자르거나 두 출력을 섞으면 긴 결과 JSON 줄의 뒷부분이 새 줄처럼 보인다.
    const unfinished = { stdout: "", stderr: "" };
    const watch = (stream, d) => {
      if (!stopWhen || stopped) return;
      const text = unfinished[stream] + d;
      unfinished[stream] = text.slice(text.lastIndexOf("\n") + 1);
      if (stopWhen(text)) {
        stopped = true;
        killTree(child.pid);
      }
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      stdout += d;
      watch("stdout", d);
      if (!onLine) return;
      buffered += d;
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop();
      lines.forEach((l) => l && onLine(l));
    });
    child.stderr.on("data", (d) => {
      stderr += d;
      watch("stderr", d);
      if (stderr.length > 20000) stderr = stderr.slice(-20000);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "", "utf8");
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          killTree(child.pid);
        }, timeoutMs)
      : null;
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new EngineError("engine_error", `${path.basename(exe)} 실행 실패: ${err.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (onLine && buffered) onLine(buffered);
      resolve({ code, stdout, stderr: stderr.trim(), timedOut, stopped, durationMs: Date.now() - started });
    });
  });
}

/** 짧게 실행해 출력만 받는다 (--version, login status 등). */
export function runShort(exe, args, { env = process.env, timeoutMs = 30000, cwd } = {}) {
  return new Promise((resolve) => {
    execFile(exe, args, { encoding: "utf8", windowsHide: true, timeout: timeoutMs, env, cwd }, (err, stdout, stderr) =>
      resolve({ ok: !err, text: `${stdout ?? ""}\n${stderr ?? ""}`.trim() }),
    );
  });
}

/**
 * url을 dest 파일로 내려받으며 해시를 계산한다. algorithm: "sha512" 등.
 * 반환: { hex, base64 } 해시 값.
 */
export async function downloadWithHash(url, dest, algorithm, { timeoutMs = 20 * 60 * 1000 } = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok || !res.body) throw new Error(`내려받기 실패 (${res.status}): ${url}`);
  const hash = crypto.createHash(algorithm);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await pipeline(
    Readable.fromWeb(res.body),
    new Transform({
      transform(chunk, _enc, cb) {
        hash.update(chunk);
        cb(null, chunk);
      },
    }),
    fs.createWriteStream(dest),
  );
  const digest = hash.digest();
  return { hex: digest.toString("hex"), base64: digest.toString("base64") };
}

/** 잠깐 잠긴 파일(백신 검사 등)은 몇 번 다시 시도하고, 그래도 안 되면 남겨 둔다. */
export function removePath(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
  } catch (err) {
    console.error(`[ai-bridge] 지우지 못해 다음에 다시 시도: ${p} (${err.code ?? err.message})`);
  }
}

/** 질문에 붙이는 읽기 전용 규칙. */
export const ANSWER_ONLY_RULE =
  "[작업 규칙: 질문에 바로 답만 할 것. 파일을 만들거나 고치지 말고, 명령을 실행하지 말고, 계획서를 쓰거나 승인을 요청하지 말 것.]";
