// Gemini 엔진: Google Antigravity CLI(agy, Google 계정 로그인). 이미지는 Nano Banana 2로 그려진다.
// 로그인은 운영체제의 로그인 보관함 항목 하나(서비스 gemini, 계정 antigravity)에 저장된다:
// Windows 자격 증명 관리자 gemini:antigravity, macOS 키체인, Linux Secret Service.
// 로그인 안 된 상태로 agy -p를 실행하면 코드를 붙여 넣는 로그인을 멋대로 띄우므로,
// 브리지가 직접 로그인시킨 계정으로만 실행하고(accounts.js), 실행 중 로그인 화면으로 빠지면 바로 끄고 그 계정을 다시 로그인하게 한다.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {
  DEFAULT_ACCOUNT,
  GEMINI_MAIN,
  acquireGemini,
  geminiAccounts,
  geminiFinishLogin,
  geminiMarkNeedsLogin,
  geminiPrepareLogin,
  geminiRestore,
  releaseGemini,
} from "../accounts.js";
import { config } from "../config.js";
import { listImages } from "../images.js";
import { exclusive } from "../queue.js";
import { addNotice, engineState } from "../state.js";
import { IS_WIN, SPAWN_GROUP, exeName, extractTarGz, findInPath } from "../platform.js";
import { ANSWER_ONLY_RULE, EngineError, classifyFailure, downloadWithHash, killTree, removePath, runProcess, runShort } from "./common.js";
import { credExistsFast } from "./credstore.js";

/** Antigravity는 추론 강도를 max까지 받는다. */
const agyEffort = (effort) => (effort === "ultra" ? "max" : effort);

const DOWNLOAD_BASE = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app";
const managedExe = () => path.join(config.dataDir, "agy", exeName("agy"));
/** 공식 설치본: Windows는 %LOCALAPPDATA%\agy\bin, macOS·Linux는 PATH에 있는 agy. */
const officialExe = () => (IS_WIN ? path.join(process.env.LOCALAPPDATA ?? "", "agy", "bin", "agy.exe") : findInPath("agy"));
// 배포 정보 이름: windows_amd64, darwin_arm64, linux_amd64 …
const platform = `${IS_WIN ? "windows" : process.platform}_${process.arch === "arm64" ? "arm64" : "amd64"}`;

const versionCache = new Map();
let loginInProgress = null;

async function versionOf(exe) {
  const st = fs.statSync(exe);
  const key = `${exe}|${st.mtimeMs}`;
  if (!versionCache.has(key)) {
    const r = await runShort(exe, ["--version"], { timeoutMs: 20000 });
    versionCache.set(key, r.text.match(/\d+\.\d+\.\d+/)?.[0] ?? "?");
  }
  return versionCache.get(key);
}

/** 로그인 보관함에 Antigravity 로그인이 있는지. */
const hasCredential = () => credExistsFast(GEMINI_MAIN);

/**
 * 설치를 확인하고 account 계정으로 fn(agy)을 실행한다.
 * 같은 계정 작업은 동시에 돌고, 다른 계정이 필요하면 지금 계정 작업이 끝난 뒤 바꿔서 시작한다.
 */
async function withAccount(account, fn) {
  const agy = engine.find();
  if (!agy) throw new EngineError("not_installed", "Gemini 엔진(Antigravity CLI)이 이 PC에 설치되어 있지 않습니다. ai_setup (engine: gemini, action: install)로 설치할 수 있습니다.");
  if (loginInProgress) throw new EngineError("not_logged_in", "Gemini 브라우저 로그인을 기다리는 중입니다. 로그인을 마친 뒤 다시 요청하세요.");
  await acquireGemini(account);
  try {
    return await fn(agy);
  } finally {
    releaseGemini();
  }
}

function usageText(u) {
  if (!u) return null;
  return `토큰: 입력 ${u.input_tokens ?? "?"} (캐시 ${u.cache_read_tokens ?? 0}), 출력 ${u.output_tokens ?? "?"} (생각 ${u.thinking_tokens ?? 0})`;
}

// agy가 로그인을 요구하며 멈출 때 stderr에 내는 것들. agy 1.5.20(Windows)에서 받아 적은 실제 출력:
//   Authentication required. Please visit the URL to log in:
//     https://accounts.google.com/o/oauth2/auth?…
//   Waiting for authentication (timeout 60s)...
//   Or, paste the authorization code here and press Enter:
// 버전이 바뀌어 문구가 달라질 때를 대비해 비슷한 표현도 함께 본다. 결과 JSON 줄(모델의 답이 들어 있음)은 보지 않는다.
// 문구 확인: node test/login-prompt-probe.js
export const LOGIN_PROMPT =
  /please visit the url to log in|waiting for authentication|accounts\.google\.com|\/o\/oauth2|authorization code|paste (the |your )?(auth(orization)? )?code|enter (the |your )?(auth(orization)? )?code|sign in with google|코드를 (붙여|입력)/i;

/** agy -p 한 번. JSON 응답 { status, response, usage, duration_seconds, conversation_id }을 돌려준다. */
async function print(agy, { prompt, cwd, model, effort, timeoutMs, account }) {
  const sec = Math.max(30, Math.round(timeoutMs / 1000));
  const args = ["-p", prompt, "--output-format", "json", "--print-timeout", `${sec}s`, "--sandbox"];
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  const r = await runProcess(agy.exe, args, {
    cwd,
    timeoutMs: timeoutMs + 30000,
    stopWhen: (output) => output.split(/\r?\n/).some((l) => !l.trim().startsWith("{") && LOGIN_PROMPT.test(l)),
  });
  if (r.stopped) {
    geminiMarkNeedsLogin(account);
    throw new EngineError(
      "login",
      `Antigravity가 로그인을 다시 요구해서 실행을 멈췄습니다 (계정 "${account}"). ` +
        `ai_setup (engine: gemini, action: login${account === DEFAULT_ACCOUNT ? "" : `, account: "${account}"`})으로 다시 로그인하세요. 브라우저에 열린 코드 붙여 넣기 화면은 닫아도 됩니다.`,
    );
  }
  const jsonLine = r.stdout
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.trim().startsWith("{"));
  let data = null;
  try {
    data = jsonLine ? JSON.parse(jsonLine) : null;
  } catch {}
  if (r.timedOut) throw new EngineError("timeout", `제한 시간 ${sec}초가 지나 Antigravity 실행을 중단했습니다.`, r.stderr);
  if (!data || data.status !== "SUCCESS") {
    const text = [data?.response, data?.error, r.stderr, data ? "" : r.stdout].filter(Boolean).join("\n").trim();
    const kind = classifyFailure(text);
    if (kind === "login") geminiMarkNeedsLogin(account);
    throw new EngineError(kind, text || `Antigravity가 종료 코드 ${r.code}로 끝났습니다.`);
  }
  return data;
}

/** ACP 서버(agy acp)와 줄 단위 JSON-RPC로 주고받는 작은 클라이언트. */
function acpClient(exe) {
  const child = spawn(exe, ["acp"], { stdio: ["pipe", "pipe", "pipe"], ...SPAWN_GROUP });
  let id = 0;
  const pending = new Map();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.id != null && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  });
  child.stdin.on("error", () => {});
  return {
    child,
    request(method, params) {
      return new Promise((resolve) => {
        const msg = { jsonrpc: "2.0", id: ++id, method, params };
        pending.set(msg.id, resolve);
        child.stdin.write(`${JSON.stringify(msg)}\n`);
      });
    },
    close() {
      killTree(child.pid);
    },
  };
}

const engine = {
  id: "gemini",
  label: "Gemini (Antigravity)",
  folder: "Gemini",
  filePrefix: "gemini",
  autoUpdates: false, // agy는 스스로 백그라운드에서 업데이트한다

  find() {
    for (const [exe, source] of [
      [managedExe(), "managed"],
      [officialExe(), "official"],
    ]) {
      if (exe && fs.existsSync(exe)) return { exe, source, version: null };
    }
    return null;
  },

  async findWithVersion() {
    const agy = engine.find();
    if (agy) agy.version = await versionOf(agy.exe);
    return agy;
  },

  sourceLabel(source) {
    return { managed: "AI 브리지가 받은 것", official: "공식 설치본" }[source] ?? source;
  },

  /**
   * Google 공식 설치 스크립트와 같은 방식: 배포 정보(manifest)의 sha512를 확인하고 ~/.ai-bridge/agy/agy[.exe]에 둔다.
   * Windows는 실행 파일 그대로, macOS·Linux는 실행 파일 하나(antigravity)가 든 tar.gz로 온다.
   */
  async install() {
    const res = await fetch(`${DOWNLOAD_BASE}/manifests/${platform}.json`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Antigravity 배포 정보를 받지 못했습니다 (${res.status}).`);
    const { version, url, sha512 } = await res.json();
    const dest = managedExe();
    const download = `${dest}.download`;
    const hash = await downloadWithHash(url, download, "sha512", { timeoutMs: 10 * 60 * 1000 });
    if (hash.hex !== String(sha512).toLowerCase()) {
      fs.rmSync(download, { force: true });
      throw new Error("받은 Antigravity 파일의 확인값이 맞지 않아 설치하지 않았습니다.");
    }
    let tmp = download;
    if (!IS_WIN) {
      const unpackDir = `${dest}.unpack`;
      removePath(unpackDir);
      fs.mkdirSync(unpackDir, { recursive: true });
      try {
        await extractTarGz(download, unpackDir);
      } finally {
        fs.rmSync(download, { force: true });
      }
      const inner = ["antigravity", "agy"].map((n) => path.join(unpackDir, n)).find((p) => fs.existsSync(p));
      if (!inner) throw new Error("받은 Antigravity 꾸러미에서 실행 파일을 찾지 못했습니다.");
      fs.chmodSync(inner, 0o755);
      tmp = `${dest}.download`;
      fs.renameSync(inner, tmp);
      removePath(unpackDir);
    }
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(tmp, dest);
        break;
      } catch (err) {
        if (i >= 10) throw err;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    return version;
  },

  /** agy update를 실행한다. 반환: { from, to }. */
  async update() {
    const agy = await engine.findWithVersion();
    if (!agy) throw new EngineError("not_installed", "Antigravity CLI가 없습니다.");
    await runShort(agy.exe, ["update"], { timeoutMs: 5 * 60 * 1000 });
    versionCache.clear();
    const after = await versionOf(agy.exe);
    return { from: agy.version, to: after };
  },

  async accounts() {
    return geminiAccounts();
  },

  async loginStatus(account = DEFAULT_ACCOUNT) {
    if (!engine.find()) return { loggedIn: false, text: "Antigravity 없음" };
    if (loginInProgress) return { loggedIn: false, text: "브라우저 로그인을 기다리는 중" };
    const { names, plans, foreign, stale } = await geminiAccounts();
    const loggedIn = names.includes(account);
    const plan = plans[account] ?? engineState("gemini").plan ?? null;
    if (loggedIn) return { loggedIn, text: `로그인됨${plan ? ` (${plan})` : ""}`, plan };
    if (stale.includes(account)) return { loggedIn, text: "로그인 다시 필요 (실행 중 로그인을 요구함)" };
    if (foreign && account === DEFAULT_ACCOUNT) {
      return { loggedIn, text: "로그인 안 됨 (다른 프로그램의 Google 로그인은 있지만 AI 브리지로는 아직 로그인하지 않음)" };
    }
    return { loggedIn, text: "로그인 안 됨" };
  },

  /**
   * ACP로 Google 로그인: 기본 브라우저에 로그인 탭이 열리고, 로그인하면 자동 완료된다 (코드 붙여 넣기 없음).
   * 지금 로그인을 옮겨 두고 비운 뒤 로그인하고, 끝나면 그 이름으로 보관한다. 실패하면 비우기 전 로그인을 되돌린다.
   * 이미 있는 계정이면 다시 로그인해서 바꾼다.
   * Gemini 대기열을 붙잡고 진행하므로 로그인 중에는 다른 계정으로 실행되지 않는다.
   * 기다리는 동안 응답을 붙잡지 않도록 브라우저를 연 뒤 바로 돌려주고, 완료되면 다음 응답에 알림을 붙인다.
   */
  async startLogin(account = DEFAULT_ACCOUNT) {
    const agy = engine.find();
    if (!agy) throw new EngineError("not_installed", "Antigravity CLI가 없습니다. 먼저 설치하세요.");
    if (loginInProgress) return "브라우저 로그인을 이미 기다리는 중입니다. 열린 Google 로그인 탭에서 로그인을 마쳐 주세요.";
    const { names } = await geminiAccounts();
    const relogin = names.includes(account);

    let opened;
    const openedSignal = new Promise((resolve) => (opened = resolve));
    const job = exclusive("gemini", async () => {
      let previous = null;
      let acp = null;
      const timeout = setTimeout(() => acp?.close(), 10 * 60 * 1000);
      try {
        previous = await geminiPrepareLogin();
        acp = acpClient(agy.exe);
        const init = await acp.request("initialize", {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        });
        if (!init.result?.authMethods?.some((m) => m.id === "oauth-personal")) {
          throw new Error("이 Antigravity 버전은 브라우저 로그인을 지원하지 않습니다.");
        }
        const auth = acp.request("authenticate", { methodId: "oauth-personal" });
        opened(null);
        const r = await auth;
        if (r.error || !(await hasCredential())) throw new Error(r.error?.message ?? "로그인이 끝나지 않았습니다.");
        const plan = r.result?._meta?.antigravity?.tier?.name ?? null;
        await geminiFinishLogin(account, plan);
        addNotice(`Gemini 계정 "${account}" 로그인 완료${plan ? `: ${plan}` : ""}`);
      } catch (err) {
        await geminiRestore(previous).catch(() => {});
        addNotice(`Gemini 계정 "${account}" 로그인 실패: ${err.message}${previous ? " (로그인 전 상태로 되돌렸습니다)" : ""}`);
        opened(err);
      } finally {
        clearTimeout(timeout);
        acp?.close();
        loginInProgress = null;
      }
    });
    loginInProgress = job;
    const err = await openedSignal;
    if (err) throw new EngineError("engine_error", `Gemini 로그인을 시작하지 못했습니다: ${err.message}`);
    return `브라우저에 Google 로그인 탭을 열었습니다 (Gemini 계정 "${account}"${relogin ? ", 다시 로그인" : ""}). 원하는 Google 계정을 골라 로그인하면 자동으로 끝납니다 ("Sign-in received" 화면이 나오면 완료). 끝나면 ai_status로 확인하세요.`;
  },

  /** 지금 들어가 있는 계정이 쓸 수 있는 모델. */
  async models() {
    const agy = engine.find();
    if (!agy || !(await hasCredential())) return null;
    const r = await runShort(agy.exe, ["models"], { timeoutMs: 30000 });
    const list = r.text
      .split(/\r?\n/)
      .map((l) => l.split("\t"))
      .filter((p) => p.length === 2)
      .map(([slug, name]) => ({ slug: slug.trim(), name: name.trim() }));
    return list.length ? list : null;
  },

  /** 이미지 생성: 빈 작업 폴더에 참고 이미지를 복사해 두고, 결과를 그 폴더에 PNG로 저장하게 한다. */
  async generateImage({ prompt, references, workDir, model, effort, allowRedraw, timeoutMs, account = DEFAULT_ACCOUNT }) {
    return withAccount(account, async (agy) => {
    const refNames = references.map((src, i) => {
      const name = `ref${i + 1}${path.extname(src).toLowerCase()}`;
      fs.copyFileSync(src, path.join(workDir, name));
      return name;
    });
    let text = prompt;
    if (refNames.length) text += `\n\n[참고 이미지 ${refNames.length}장 (이 폴더): ${refNames.join(", ")}]`;
    text +=
      "\n\n[작업 규칙: 생성한 이미지는 이 폴더에 PNG로 저장할 것(한 장이면 result.png)." +
      (allowRedraw ? "" : " 생성 결과를 다시 검토하거나 고쳐 그리지 말 것.") +
      " 이미지 외의 파일은 만들지 말 것.]";

    const data = await print(agy, { prompt: text, cwd: workDir, model, effort: agyEffort(effort), timeoutMs, account });
    const files = listImages(workDir).filter((f) => !refNames.includes(path.basename(f.path)));
    if (!files.length) {
      throw new EngineError("no_image", "Antigravity 실행은 끝났지만 생성된 이미지가 없습니다." + (data.response ? `\n응답:\n${data.response.trim()}` : ""));
    }
    return {
      files: files.map((f) => f.path),
      messages: [data.response ?? ""].filter((m) => m.trim()),
      usageText: usageText(data.usage),
      sessionId: data.conversation_id,
      durationMs: Math.round((data.duration_seconds ?? 0) * 1000),
      enginePrompt: text,
    };
    });
  },

  async ask({ question, workDir, model, effort, timeoutMs, account = DEFAULT_ACCOUNT }) {
    const data = await withAccount(account, (agy) =>
      print(agy, { prompt: `${question}\n\n${ANSWER_ONLY_RULE}`, cwd: workDir, model, effort: agyEffort(effort), timeoutMs, account }),
    );
    const answer = (data.response ?? "").trim();
    if (!answer) throw new EngineError("engine_error", "Antigravity가 답을 돌려주지 않았습니다.");
    return { answer, usageText: usageText(data.usage), durationMs: Math.round((data.duration_seconds ?? 0) * 1000) };
  },
};

export default engine;
