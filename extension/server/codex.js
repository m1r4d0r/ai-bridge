// Codex CLI 찾기·실행. `codex exec`의 JSON 이벤트 출력을 모아 돌려준다.
import { spawn, execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { config } from "./config.js";

/** 실패 종류: no_node | not_installed | login | quota | timeout | no_image | codex_error */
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

let cachedNode;
/**
 * PC에 설치된 node.exe 경로. Claude 앱 내장 Node로 서버가 돌 때도
 * Codex와 npm은 PC의 Node로 실행해야 하므로 따로 찾는다. 없으면 null.
 */
export function findNode() {
  if (cachedNode !== undefined) return cachedNode;
  const candidates = [];
  if (/^node(\.exe)?$/i.test(path.basename(process.execPath))) candidates.push(process.execPath);
  try {
    const out = execFileSync("where.exe", ["node"], { encoding: "utf8", windowsHide: true });
    candidates.push(...out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
  } catch {}
  for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
    if (base) candidates.push(path.join(base, "nodejs", "node.exe"));
  }
  cachedNode = candidates.find((p) => fs.existsSync(p)) ?? null;
  return cachedNode;
}

/** npm 전역 설치 폴더(…\node_modules). PC Node 옆의 npm에게 묻고, 안 되면 %APPDATA%\npm. */
let cachedGlobalRoot;
export function npmGlobalRoot() {
  if (cachedGlobalRoot) return cachedGlobalRoot;
  const fallback = path.join(process.env.APPDATA ?? "", "npm", "node_modules");
  try {
    const out = execFileSync("cmd.exe", npmArgs("root -g"), {
      encoding: "utf8",
      windowsHide: true,
      windowsVerbatimArguments: true,
      timeout: 15000,
    });
    cachedGlobalRoot = out.trim().split(/\r?\n/).pop() || fallback;
  } catch {
    cachedGlobalRoot = fallback;
  }
  return cachedGlobalRoot;
}

/** cmd.exe로 npm을 부를 인자. 경로에 공백이 있어도 되도록 전체를 한 번 더 따옴표로 감싼다. */
export function npmArgs(rest) {
  return ["/d", "/s", "/c", `""${npmCmd()}" ${rest}"`];
}

/** PC Node 옆의 npm.cmd. 없으면 PATH의 npm에 맡긴다. */
export function npmCmd() {
  const node = findNode();
  const beside = node ? path.join(path.dirname(node), "npm.cmd") : "";
  return beside && fs.existsSync(beside) ? beside : "npm";
}

export function codexPackageDir() {
  return path.join(npmGlobalRoot(), "@openai", "codex");
}

export function codexJsPath() {
  return path.join(codexPackageDir(), "bin", "codex.js");
}

/** 설치된 Codex CLI 버전. 없으면 null. */
export function installedCodexVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(codexPackageDir(), "package.json"), "utf8")).version;
  } catch {
    return null;
  }
}

/** Codex를 실행할 수 없으면 이유를 담은 CodexError를 던진다. */
export function assertCodexReady() {
  if (!findNode()) {
    throw new CodexError(
      "no_node",
      "PC에 Node.js가 없습니다. https://nodejs.org 에서 LTS(24 권장)를 설치한 뒤 Claude를 다시 시작하세요.",
    );
  }
  if (!fs.existsSync(codexJsPath())) {
    throw new CodexError(
      "not_installed",
      "Codex CLI가 설치되어 있지 않습니다. gpt_image_setup 도구(action: install_codex)로 설치할 수 있습니다.",
    );
  }
}

/** codex <args>를 짧게 실행해 출력 문자열을 돌려준다 (login status 등). */
export function runCodexShort(args, timeoutMs = 20000) {
  return new Promise((resolve) => {
    execFile(
      findNode(),
      [codexJsPath(), ...args],
      { encoding: "utf8", windowsHide: true, timeout: timeoutMs },
      (err, stdout, stderr) => resolve({ ok: !err, text: `${stdout}\n${stderr}`.trim() }),
    );
  });
}

/**
 * codex exec 한 번 실행.
 * prompt는 stdin으로 넘기고(`-`), 참고 이미지는 --image로 붙인다.
 * 반환: { exitCode, threadId, messages, errors, usage, stderrTail, durationMs }
 */
export function runCodex({ prompt, references = [], cwd, effort }) {
  try {
    assertCodexReady();
  } catch (err) {
    return Promise.reject(err);
  }

  const args = [
    codexJsPath(),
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
  const child = spawn(findNode(), args, {
    cwd,
    env: process.env,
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

/** Windows에서 codex.js가 띄운 하위 프로세스까지 함께 종료한다. */
function killTree(pid) {
  if (!pid) return;
  execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => {});
}
