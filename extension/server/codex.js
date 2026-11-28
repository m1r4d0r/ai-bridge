// Codex CLI 찾기·실행. Node 없이 codex.exe를 직접 실행하고, `codex exec`의 JSON 이벤트 출력을 모아 돌려준다.
// 쓸 수 있는 Codex는 두 곳에서 찾는다:
//   managed: 이 확장 프로그램이 받아 둔 것 (config.codexDir/<버전>/package/vendor/<triple>/bin/codex.exe)
//   npm:     사용자가 npm으로 전역 설치한 것 (…\npm\node_modules\@openai\codex)
// 둘 다 있으면 버전이 높은 쪽, 같으면 managed를 쓴다.
import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { config } from "./config.js";

/** 실패 종류: not_installed | login | quota | timeout | no_image | codex_error */
export class CodexError extends Error {
  constructor(kind, message, detail = "") {
    super(message);
    this.kind = kind;
    this.detail = detail;
  }
}

const LOGIN_PATTERN =
  /not logged in|logged out|log ?in again|codex login|unauthori[sz]ed|\b401\b|token (is )?(expired|invalid|revoked)|refresh token|sign in again/i;
const QUOTA_PATTERN =
  /usage limit|rate.?limit|\b429\b|quota|too many requests|limit (reached|exceeded)|hit your .*limit|try again (in|at|later)/i;

/** 오류 문구로 로그인 만료·한도 초과를 가려낸다. 어느 쪽도 아니면 codex_error. */
export function classifyFailure(text) {
  if (LOGIN_PATTERN.test(text)) return "login";
  if (QUOTA_PATTERN.test(text)) return "quota";
  return "codex_error";
}

/** 이 PC에 맞는 Codex 플랫폼 이름. npm 패키지 접미사와 실행 파일 폴더 이름. */
export const PLATFORM =
  process.arch === "arm64"
    ? { suffix: "win32-arm64", triple: "aarch64-pc-windows-msvc" }
    : { suffix: "win32-x64", triple: "x86_64-pc-windows-msvc" };

/** 압축을 푼 Codex 패키지 폴더(package/ 위) 안의 codex.exe 경로. */
export function exeInPackage(packageDir) {
  return path.join(packageDir, "vendor", PLATFORM.triple, "bin", "codex.exe");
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

/** 받아 둔 Codex 버전 폴더에 설치가 끝났다는 표시로 남기는 파일. */
export const INSTALLED_MARK = ".installed";

/** 확장 프로그램이 받아 둔 Codex들 (설치가 끝난 것만, 버전 높은 순). */
export function managedInstalls() {
  let names = [];
  try {
    names = fs.readdirSync(config.codexDir);
  } catch {}
  return names
    .filter((n) => /^\d+\.\d+\.\d+$/.test(n) && fs.existsSync(path.join(config.codexDir, n, INSTALLED_MARK)))
    .map((version) => ({ version, exe: exeInPackage(path.join(config.codexDir, version, "package")), source: "managed" }))
    .filter((c) => fs.existsSync(c.exe))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** npm 전역 설치 폴더(…\node_modules) 후보. Node 없이 찾을 수 있는 위치만 본다. */
function npmGlobalRoots() {
  const roots = [];
  if (process.env.npm_config_prefix) roots.push(path.join(process.env.npm_config_prefix, "node_modules"));
  if (process.env.APPDATA) roots.push(path.join(process.env.APPDATA, "npm", "node_modules"));
  return roots;
}

/** npm으로 전역 설치된 Codex. 없으면 null. */
export function npmInstall() {
  for (const root of npmGlobalRoots()) {
    const pkgDir = path.join(root, "@openai", "codex");
    let version;
    try {
      version = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8")).version;
    } catch {
      continue;
    }
    const platformPkg = `codex-${PLATFORM.suffix}`;
    const exe = [path.join(pkgDir, "node_modules", "@openai", platformPkg), path.join(root, "@openai", platformPkg)]
      .map(exeInPackage)
      .find((p) => fs.existsSync(p));
    if (exe) return { version, exe, source: "npm", packageRoot: pkgDir };
  }
  return null;
}

/** 지금 쓸 Codex: { version, exe, source, packageRoot? }. 없으면 null. */
export function findCodex() {
  const candidates = [...managedInstalls().slice(0, 1), npmInstall()].filter(Boolean);
  candidates.sort((a, b) => compareVersions(b.version, a.version) || (a.source === "managed" ? -1 : 1));
  return candidates[0] ?? null;
}

export function installedCodexVersion() {
  return findCodex()?.version ?? null;
}

/** Codex를 실행할 수 없으면 이유를 담은 CodexError를 던진다. 쓸 Codex를 돌려준다. */
export function requireCodex() {
  const codex = findCodex();
  if (!codex) {
    throw new CodexError(
      "not_installed",
      "Codex CLI가 없습니다. gpt_image_setup 도구(action: install_codex)로 설치할 수 있습니다.",
    );
  }
  return codex;
}

/** codex.exe에 넘길 환경. npm 설치본이면 npm 래퍼(codex.js)가 붙이는 값과 같게 맞춘다. */
function codexEnv(codex) {
  const env = { ...process.env };
  delete env.CODEX_MANAGED_BY_NPM;
  if (codex.source === "npm") {
    env.CODEX_MANAGED_PACKAGE_ROOT = codex.packageRoot;
    env.CODEX_MANAGED_BY_NPM = "1";
  }
  return env;
}

/** codex <args>를 짧게 실행해 출력 문자열을 돌려준다 (login status, --version 등). */
export function runCodexShort(args, { timeoutMs = 20000, codex = findCodex() } = {}) {
  if (!codex) return Promise.resolve({ ok: false, text: "Codex CLI 없음" });
  return new Promise((resolve) => {
    execFile(
      codex.exe,
      args,
      { encoding: "utf8", windowsHide: true, timeout: timeoutMs, env: codexEnv(codex) },
      (err, stdout, stderr) => resolve({ ok: !err, text: `${stdout}\n${stderr}`.trim() }),
    );
  });
}

/** codex <args>를 띄워 둔다 (login처럼 사용자가 브라우저에서 마칠 때까지 기다리는 명령). */
export function spawnCodex(args) {
  const codex = requireCodex();
  return spawn(codex.exe, args, { windowsHide: true, env: codexEnv(codex) });
}

/**
 * codex exec 한 번 실행.
 * prompt는 stdin으로 넘기고(`-`), 참고 이미지는 --image로 붙인다.
 * 반환: { exitCode, threadId, messages, errors, usage, stderrTail, durationMs }
 */
export function runCodex({ prompt, references = [], cwd, effort }) {
  let codex;
  try {
    codex = requireCodex();
  } catch (err) {
    return Promise.reject(err);
  }

  const args = [
    "exec",
    "--skip-git-repo-check",
    "-s",
    "workspace-write",
    "-c",
    `model_reasoning_effort="${effort}"`,
    "--json",
    "--color",
    "never",
    "-",
  ];
  for (const ref of references) args.push("--image", ref);

  const started = Date.now();
  const child = spawn(codex.exe, args, {
    cwd,
    env: codexEnv(codex),
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  const result = {
    exitCode: null,
    threadId: null,
    messages: [],
    errors: [],
    usage: null,
    stderrTail: "",
    durationMs: 0,
  };
  const stderrLines = [];
  let timedOut = false;

  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const event = parseJson(line);
    if (!event) return;
    if (event.type === "thread.started") result.threadId = event.thread_id;
    if (event.type === "turn.completed") result.usage = event.usage ?? null;
    if (event.type === "item.completed" && event.item?.type === "agent_message") {
      result.messages.push(event.item.text);
    }
    if (event.type === "item.completed" && event.item?.type === "error") {
      result.errors.push(event.item.message);
    }
    if (event.type === "error") result.errors.push(event.message);
    if (event.type === "turn.failed") result.errors.push(event.error?.message ?? JSON.stringify(event));
  });

  readline.createInterface({ input: child.stderr }).on("line", (line) => {
    stderrLines.push(line);
    if (stderrLines.length > 60) stderrLines.shift();
  });

  child.stdin.on("error", () => {});
  child.stdin.end(prompt, "utf8");

  const timer = setTimeout(() => {
    timedOut = true;
    killTree(child.pid);
  }, config.timeoutMs);

  return new Promise((resolve, reject) => {
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new CodexError("codex_error", `Codex 실행 실패: ${err.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      result.exitCode = code;
      result.durationMs = Date.now() - started;
      result.stderrTail = stderrLines
        .filter((l) => !/^Reading (prompt|additional input) from stdin/.test(l))
        .join("\n")
        .trim();

      if (timedOut) {
        const err = new CodexError(
          "timeout",
          `제한 시간 ${Math.round(config.timeoutMs / 1000)}초가 지나 Codex 실행을 중단했습니다.`,
          result.stderrTail,
        );
        err.result = result;
        return reject(err);
      }
      if (code !== 0) {
        const text = [...result.errors, result.stderrTail].filter(Boolean).join("\n").trim();
        const err = new CodexError(classifyFailure(text), text || `Codex가 종료 코드 ${code}로 끝났습니다.`);
        err.result = result;
        return reject(err);
      }
      resolve(result);
    });
  });
}

function parseJson(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** codex.exe가 띄운 하위 프로세스까지 함께 종료한다. */
function killTree(pid) {
  if (!pid) return;
  execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => {});
}
