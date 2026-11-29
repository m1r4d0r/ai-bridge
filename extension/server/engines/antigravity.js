// Gemini 엔진: Google Antigravity CLI(agy, Google 계정 로그인). 이미지는 Nano Banana 2로 그려진다.
// 로그인은 Windows 자격 증명 관리자의 항목 gemini:antigravity 하나에 저장된다.
// 로그인 안 된 상태로 agy -p를 실행하면 브라우저 로그인을 멋대로 띄우므로, 실행 전에 항목이 있는지 먼저 본다.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { config } from "../config.js";
import { listImages } from "../images.js";
import { addNotice, engineState, writeEngineState } from "../state.js";
import { ANSWER_ONLY_RULE, EngineError, classifyFailure, downloadWithHash, killTree, runProcess, runShort } from "./common.js";

const DOWNLOAD_BASE = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app";
const CREDENTIAL_TARGET = "gemini:antigravity";
const managedExe = () => path.join(config.dataDir, "agy", "agy.exe");
const officialExe = () => path.join(process.env.LOCALAPPDATA ?? "", "agy", "bin", "agy.exe");
const platform = process.arch === "arm64" ? "windows_arm64" : "windows_amd64";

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

/** 자격 증명 관리자에 Antigravity 로그인이 있는지 (값은 읽지 않음). */
async function hasCredential() {
  const r = await runShort("cmdkey.exe", [`/list:${CREDENTIAL_TARGET}`], { timeoutMs: 10000 });
  return r.text.toLowerCase().includes(CREDENTIAL_TARGET);
}

async function requireReady() {
  const agy = engine.find();
  if (!agy) throw new EngineError("not_installed", "Antigravity CLI가 없습니다. ai_setup (engine: gemini, action: install)로 설치할 수 있습니다.");
  if (!(await hasCredential())) {
    throw new EngineError("not_logged_in", "Antigravity에 로그인되어 있지 않습니다. ai_setup (engine: gemini, action: login)으로 로그인하세요.");
  }
  return agy;
}

function usageText(u) {
  if (!u) return null;
  return `토큰: 입력 ${u.input_tokens ?? "?"} (캐시 ${u.cache_read_tokens ?? 0}), 출력 ${u.output_tokens ?? "?"} (생각 ${u.thinking_tokens ?? 0})`;
}

/** agy -p 한 번. JSON 응답 { status, response, usage, duration_seconds, conversation_id }을 돌려준다. */
async function print(agy, { prompt, cwd, model, effort, timeoutMs }) {
  const sec = Math.max(30, Math.round(timeoutMs / 1000));
  const args = ["-p", prompt, "--output-format", "json", "--print-timeout", `${sec}s`, "--sandbox"];
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  const r = await runProcess(agy.exe, args, { cwd, timeoutMs: timeoutMs + 30000 });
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
    throw new EngineError(classifyFailure(text), text || `Antigravity가 종료 코드 ${r.code}로 끝났습니다.`);
  }
  return data;
}

/** ACP 서버(agy acp)와 줄 단위 JSON-RPC로 주고받는 작은 클라이언트. */
function acpClient(exe) {
  const child = spawn(exe, ["acp"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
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
      if (fs.existsSync(exe)) return { exe, source, version: null };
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

  /** Google 공식 설치 스크립트와 같은 방식: 배포 정보(manifest)의 sha512를 확인하고 ~/.ai-bridge/agy/agy.exe에 둔다. */
  async install() {
    const res = await fetch(`${DOWNLOAD_BASE}/manifests/${platform}.json`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Antigravity 배포 정보를 받지 못했습니다 (${res.status}).`);
    const { version, url, sha512 } = await res.json();
    const dest = managedExe();
    const tmp = `${dest}.download`;
    const hash = await downloadWithHash(url, tmp, "sha512", { timeoutMs: 10 * 60 * 1000 });
    if (hash.hex !== String(sha512).toLowerCase()) {
      fs.rmSync(tmp, { force: true });
      throw new Error("받은 Antigravity 파일의 확인값이 맞지 않아 설치하지 않았습니다.");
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

  async loginStatus() {
    if (!engine.find()) return { loggedIn: false, text: "Antigravity 없음" };
    if (loginInProgress) return { loggedIn: false, text: "브라우저 로그인을 기다리는 중" };
    const loggedIn = await hasCredential();
    const { plan } = engineState("gemini");
    return { loggedIn, text: loggedIn ? `로그인됨${plan ? ` (${plan})` : ""}` : "로그인 안 됨", plan };
  },

  /**
   * ACP로 Google 로그인: 기본 브라우저에 로그인 탭이 열리고, 로그인하면 자동 완료된다 (코드 붙여 넣기 없음).
   * 기다리는 동안 응답을 붙잡지 않도록 바로 돌려주고, 완료되면 다음 응답에 알림을 붙인다.
   */
  async startLogin() {
    const agy = engine.find();
    if (!agy) throw new EngineError("not_installed", "Antigravity CLI가 없습니다. 먼저 설치하세요.");
    if (await hasCredential()) {
      const { plan } = engineState("gemini");
      return `이미 로그인되어 있습니다${plan ? ` (${plan})` : ""}. 다른 계정으로 바꾸는 기능은 다음 버전에서 제공합니다.`;
    }
    if (loginInProgress) return "브라우저 로그인을 이미 기다리는 중입니다. 열린 Google 로그인 탭에서 로그인을 마쳐 주세요.";

    const acp = acpClient(agy.exe);
    const init = await acp.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
    if (!init.result?.authMethods?.some((m) => m.id === "oauth-personal")) {
      acp.close();
      throw new EngineError("engine_error", "이 Antigravity 버전은 브라우저 로그인을 지원하지 않습니다.");
    }
    const timeout = setTimeout(() => acp.close(), 10 * 60 * 1000);
    loginInProgress = acp
      .request("authenticate", { methodId: "oauth-personal" })
      .then((r) => {
        const plan = r.result?._meta?.antigravity?.tier?.name;
        if (r.error) addNotice(`Gemini 로그인 실패: ${r.error.message ?? JSON.stringify(r.error)}`);
        else {
          writeEngineState("gemini", { plan: plan ?? null, loggedInAt: Date.now() });
          addNotice(`Gemini(Antigravity) 로그인 완료${plan ? `: ${plan}` : ""}`);
        }
      })
      .finally(() => {
        clearTimeout(timeout);
        acp.close();
        loginInProgress = null;
      });
    return "브라우저에 Google 로그인 탭을 열었습니다. 로그인하면 자동으로 끝납니다 (\"Sign-in received\" 화면이 나오면 완료). 끝나면 ai_status로 확인하세요.";
  },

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
  async generateImage({ prompt, references, workDir, model, effort, allowRedraw, timeoutMs }) {
    const agy = await requireReady();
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

    const data = await print(agy, { prompt: text, cwd: workDir, model, effort, timeoutMs });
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
  },

  async ask({ question, workDir, model, effort, timeoutMs }) {
    const agy = await requireReady();
    const data = await print(agy, { prompt: `${question}\n\n${ANSWER_ONLY_RULE}`, cwd: workDir, model, effort, timeoutMs });
    const answer = (data.response ?? "").trim();
    if (!answer) throw new EngineError("engine_error", "Antigravity가 답을 돌려주지 않았습니다.");
    return { answer, usageText: usageText(data.usage), durationMs: Math.round((data.duration_seconds ?? 0) * 1000) };
  },
};

export default engine;
