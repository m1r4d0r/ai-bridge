// GPT 엔진: Codex CLI (ChatGPT 로그인). Node 없이 codex 실행 파일(Windows는 codex.exe)을 직접 실행한다.
// 쓸 수 있는 Codex는 두 곳에서 찾는다:
//   managed: 이 확장 프로그램이 받아 둔 것 (~/.ai-bridge/codex/<버전>/package/vendor/<triple>/bin/codex[.exe])
//   npm:     사용자가 npm으로 전역 설치한 것 (…/node_modules/@openai/codex)
// 둘 다 있으면 버전이 높은 쪽, 같으면 managed를 쓴다.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_ACCOUNT, gptAccounts, gptHome, requireGptAccount } from "../accounts.js";
import { config } from "../config.js";
import { listImages } from "../images.js";
import {
  ANSWER_ONLY_RULE,
  EngineError,
  classifyFailure,
  compareVersions,
  downloadWithHash,
  removePath,
  runProcess,
  runShort,
} from "./common.js";
import { IS_WIN, exeName, extractTarGz } from "../platform.js";

const REGISTRY = "https://registry.npmjs.org/@openai/codex";
const INSTALLED_MARK = ".installed";
const managedDir = () => path.join(config.dataDir, "codex");

// npm 저장소의 운영체제별 Codex 꾸러미(@openai/codex@<버전>-<suffix>)와 그 안의 폴더 이름
const PLATFORMS = {
  "win32-x64": "x86_64-pc-windows-msvc",
  "win32-arm64": "aarch64-pc-windows-msvc",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "linux-x64": "x86_64-unknown-linux-musl",
  "linux-arm64": "aarch64-unknown-linux-musl",
};
const suffix = `${process.platform}-${process.arch === "arm64" ? "arm64" : "x64"}`;
export const PLATFORM = { suffix, triple: PLATFORMS[suffix] ?? PLATFORMS["win32-x64"] };

// Codex가 생성 뒤 결과를 다시 보고 고쳐 그리면 시간·토큰이 두 배 가까이 든다. 기본으로 막는다.
export const SINGLE_PASS_RULE =
  "[작업 규칙: 요청받은 이미지만 생성할 것. 생성 결과를 다시 검토하거나 고쳐 그리지 말 것. 이미지 외의 파일은 만들지 말 것.]";

// 무료 ChatGPT 계정 등에서 이미지 도구가 막혀 있을 때 Codex가 하는 말
const NO_IMAGE_TOOL = /이미지 생성 도구를 사용할 수 없|image[_ ]gen(eration)? tool.*(not available|unavailable)|OPENAI_API_KEY/i;

export function exeInPackage(packageDir) {
  return path.join(packageDir, "vendor", PLATFORM.triple, "bin", exeName("codex"));
}

/** 확장 프로그램이 받아 둔 Codex들 (설치가 끝난 것만, 버전 높은 순). */
export function managedInstalls() {
  let names = [];
  try {
    names = fs.readdirSync(managedDir());
  } catch {}
  return names
    .filter((n) => /^\d+\.\d+\.\d+$/.test(n) && fs.existsSync(path.join(managedDir(), n, INSTALLED_MARK)))
    .map((version) => ({ version, exe: exeInPackage(path.join(managedDir(), version, "package")), source: "managed" }))
    .filter((c) => fs.existsSync(c.exe))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** npm으로 전역 설치된 Codex. 없으면 null. */
export function npmInstall() {
  const roots = [];
  // npm 전역 폴더: Windows는 <prefix>\node_modules, macOS·Linux는 <prefix>/lib/node_modules
  const prefixes = [process.env.npm_config_prefix];
  if (IS_WIN) prefixes.push(process.env.APPDATA && path.join(process.env.APPDATA, "npm"));
  else prefixes.push("/usr/local", "/opt/homebrew", "/usr", path.join(os.homedir(), ".npm-global"), path.join(os.homedir(), ".local"));
  for (const p of prefixes.filter(Boolean)) roots.push(IS_WIN ? path.join(p, "node_modules") : path.join(p, "lib", "node_modules"));
  for (const root of roots) {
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

/** codex에 넘길 환경: 계정의 로그인 폴더(CODEX_HOME). npm 설치본이면 npm 래퍼(codex.js)가 붙이는 값과 같게 맞춘다. */
function codexEnv(codex, home) {
  const env = { ...process.env };
  if (home) env.CODEX_HOME = home;
  delete env.CODEX_MANAGED_BY_NPM;
  if (codex.source === "npm") {
    env.CODEX_MANAGED_PACKAGE_ROOT = codex.packageRoot;
    env.CODEX_MANAGED_BY_NPM = "1";
  }
  return env;
}

function requireCodex() {
  const codex = engine.find();
  if (!codex) {
    throw new EngineError("not_installed", "GPT 엔진(Codex CLI)이 이 PC에 설치되어 있지 않습니다. ai_setup (engine: gpt, action: install)로 설치할 수 있습니다.");
  }
  return codex;
}

function usageText(usage) {
  if (!usage) return null;
  return `토큰: 입력 ${usage.input_tokens ?? "?"} (캐시 ${usage.cached_input_tokens ?? 0}), 출력 ${usage.output_tokens ?? "?"}`;
}

/** codex exec 한 번: JSON 이벤트에서 세션 ID·메시지·오류·사용량을 모은다. */
async function exec(codex, { prompt, sandbox, references = [], cwd, model, effort, timeoutMs, home }) {
  const args = ["exec", "--skip-git-repo-check", "-s", sandbox, "-c", `model_reasoning_effort="${effort}"`];
  if (model) args.push("-m", model);
  args.push("--json", "--color", "never", "-");
  for (const ref of references) args.push("--image", ref);

  const out = { threadId: null, messages: [], errors: [], usage: null };
  const r = await runProcess(codex.exe, args, {
    cwd,
    env: codexEnv(codex, home),
    input: prompt,
    timeoutMs,
    onLine: (line) => {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      if (e.type === "thread.started") out.threadId = e.thread_id;
      if (e.type === "turn.completed") out.usage = e.usage ?? null;
      if (e.type === "item.completed" && e.item?.type === "agent_message" && e.item.text?.trim()) out.messages.push(e.item.text);
      if (e.type === "item.completed" && e.item?.type === "error") out.errors.push(e.item.message);
      if (e.type === "error") out.errors.push(e.message);
      if (e.type === "turn.failed") out.errors.push(e.error?.message ?? JSON.stringify(e));
    },
  });
  const stderr = r.stderr
    .split("\n")
    .filter((l) => !/^Reading (prompt|additional input) from stdin/.test(l))
    .join("\n")
    .trim();
  if (r.timedOut) {
    throw new EngineError("timeout", `제한 시간 ${Math.round(timeoutMs / 1000)}초가 지나 Codex 실행을 중단했습니다.`, stderr);
  }
  if (r.code !== 0) {
    const text = [...out.errors, stderr].filter(Boolean).join("\n").trim();
    throw new EngineError(classifyFailure(text), text || `Codex가 종료 코드 ${r.code}로 끝났습니다.`);
  }
  return { ...out, durationMs: r.durationMs };
}

export async function fetchLatestVersion() {
  const res = await fetch(`${REGISTRY}/latest`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`npm 저장소 응답 ${res.status}`);
  return (await res.json()).version;
}

const engine = {
  id: "gpt",
  label: "GPT (Codex)",
  folder: "GPT",
  filePrefix: "gpt",
  autoUpdates: true,

  find() {
    const candidates = [...managedInstalls().slice(0, 1), npmInstall()].filter(Boolean);
    candidates.sort((a, b) => compareVersions(b.version, a.version) || (a.source === "managed" ? -1 : 1));
    return candidates[0] ?? null;
  },

  sourceLabel(source) {
    return { managed: "AI 브리지가 받은 것", npm: "npm으로 설치된 것" }[source] ?? source;
  },

  /** Codex <version>("latest" 가능)을 npm 저장소에서 받아 ~/.ai-bridge/codex/<버전>에 설치. */
  async install(version = "latest") {
    const resolved = version === "latest" ? await fetchLatestVersion() : version;
    const metaRes = await fetch(`${REGISTRY}/${resolved}-${PLATFORM.suffix}`, { signal: AbortSignal.timeout(15000) });
    if (!metaRes.ok) throw new Error(`Codex ${resolved} (${PLATFORM.suffix}) 정보를 찾지 못했습니다 (${metaRes.status}).`);
    const { dist } = await metaRes.json();
    if (!dist?.tarball || !dist?.integrity?.startsWith("sha512-")) throw new Error("npm 저장소의 Codex 파일 정보가 올바르지 않습니다.");

    // 버전 폴더에 바로 풀고, 확인이 끝나면 완료 표시를 남긴다. 표시 없는 폴더는 쓰지 않는다.
    // (큰 폴더 이름 바꾸기는 백신이 새 exe를 검사하는 동안 실패하기 쉬워서 하지 않는다.)
    const target = path.join(managedDir(), resolved);
    const tgz = `${target}.tgz`;
    if (fs.existsSync(path.join(target, INSTALLED_MARK))) return resolved;
    removePath(target);
    let ok = false;
    try {
      const hash = await downloadWithHash(dist.tarball, tgz, "sha512");
      if (`sha512-${hash.base64}` !== dist.integrity) {
        throw new Error("받은 Codex 파일의 무결성 값이 npm 저장소 값과 달라 설치하지 않았습니다.");
      }
      fs.mkdirSync(target, { recursive: true });
      await extractTarGz(tgz, target);
      const exe = exeInPackage(path.join(target, "package"));
      const check = await runShort(exe, ["--version"], { timeoutMs: 60000 });
      if (!check.ok || !check.text.includes(resolved)) throw new Error(`받은 Codex가 실행되지 않습니다: ${check.text.split("\n")[0]}`);
      fs.writeFileSync(path.join(target, INSTALLED_MARK), new Date().toISOString(), "utf8");
      ok = true;
    } finally {
      removePath(tgz);
      if (!ok) removePath(target);
    }
    for (const n of fs.readdirSync(managedDir())) {
      if (n !== resolved && /^\d+\.\d+\.\d+/.test(n)) removePath(path.join(managedDir(), n));
    }
    return resolved;
  },

  /** 최신 버전이 더 높으면 받아 설치. 반환: { from, to } (바뀌지 않았으면 from === to). */
  async update() {
    const current = engine.find()?.version ?? null;
    const latest = await fetchLatestVersion();
    if (current && compareVersions(latest, current) <= 0) return { from: current, to: current, latest };
    const to = await engine.install(latest);
    return { from: current, to, latest };
  },

  async accounts() {
    return { names: gptAccounts(), current: null };
  },

  async loginStatus(account = DEFAULT_ACCOUNT) {
    const codex = engine.find();
    if (!codex) return { loggedIn: false, text: "Codex 없음" };
    if (account !== DEFAULT_ACCOUNT && !fs.existsSync(gptHome(account))) return { loggedIn: false, text: "계정 없음" };
    const r = await runShort(codex.exe, ["login", "status"], { env: codexEnv(codex, gptHome(account)) });
    const first = r.text.split("\n")[0];
    const loggedIn = /logged in/i.test(r.text) && !/not logged in/i.test(r.text);
    return { loggedIn, text: loggedIn ? `로그인됨 (${first.replace(/^Logged in using\s*/i, "") || "ChatGPT"})` : `로그인 안 됨 (${first})` };
  },

  /**
   * codex login: 기본 브라우저에 로그인 탭을 열고, 로그인하면 PC 안의 주소로 자동 완료된다.
   * account가 새 이름이면 그 계정의 로그인 폴더를 만들어 거기에 로그인한다.
   */
  startLogin(account = DEFAULT_ACCOUNT) {
    const codex = requireCodex();
    const home = gptHome(account);
    fs.mkdirSync(home, { recursive: true });
    return new Promise((resolve) => {
      const child = spawn(codex.exe, ["login"], { windowsHide: true, env: codexEnv(codex, home) });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("error", (err) => resolve(`로그인 창을 열지 못했습니다: ${err.message}`));
      setTimeout(() => {
        const url = out.match(/https:\/\/\S+/)?.[0];
        resolve(
          `브라우저에 ChatGPT 로그인 탭을 열었습니다 (GPT 계정 "${account}"). 로그인을 마친 뒤 ai_status로 확인하세요.` +
            (url
              ? `\n브라우저가 다른 ChatGPT 계정으로 이미 로그인돼 있으면 그 탭은 닫고, 이 주소를 InPrivate 창에 붙여 넣어 원하는 계정으로 로그인하세요:\n${url}`
              : ""),
        );
      }, 6000);
    });
  },

  /** 계정이 쓸 수 있는 모델 (Codex가 계정별로 받아 두는 models_cache.json, 한 번이라도 실행한 뒤에 생긴다). */
  async models(account = DEFAULT_ACCOUNT) {
    try {
      const cache = JSON.parse(fs.readFileSync(path.join(gptHome(account), "models_cache.json"), "utf8"));
      const list = (cache.models ?? [])
        .filter((m) => m.visibility !== "hide")
        .map((m) => ({ slug: m.slug, name: m.display_name ?? m.slug, efforts: (m.supported_reasoning_levels ?? []).map((l) => l.effort) }));
      return list.length ? list : null;
    } catch {
      return null;
    }
  },

  /** 이미지 생성. 결과 파일은 계정 로그인 폴더의 generated_images/<세션ID>/ 에서 찾는다. */
  async generateImage({ prompt, references, workDir, model, effort, allowRedraw, timeoutMs, account = DEFAULT_ACCOUNT }) {
    const codex = requireCodex();
    const home = requireGptAccount(account);
    let text = /^\s*\$imagegen\b/.test(prompt) ? prompt : `$imagegen ${prompt}`;
    if (references.length) {
      text += `\n\n[참고 이미지 ${references.length}장 첨부: ${references.map((r, i) => `${i + 1}) ${path.basename(r)}`).join(", ")}]`;
    }
    if (!allowRedraw) text += `\n\n${SINGLE_PASS_RULE}`;

    const startedAt = Date.now();
    const r = await exec(codex, { prompt: text, sandbox: "workspace-write", references, cwd: workDir, model, effort, timeoutMs, home });
    const generatedRoot = path.join(home, "generated_images");
    let files = r.threadId ? listImages(path.join(generatedRoot, r.threadId)) : [];
    if (!files.length) {
      files = [...listImages(workDir, { recursive: true }), ...listImages(generatedRoot, { recursive: true })].filter(
        (f) => f.mtimeMs >= startedAt - 2000,
      );
    }
    if (!files.length) {
      const said = r.messages.join("\n").trim();
      if (NO_IMAGE_TOOL.test(said)) {
        throw new EngineError(
          "plan",
          "이 ChatGPT 계정(요금제)에서는 Codex 이미지 생성을 쓸 수 없습니다. ChatGPT 유료 요금제가 필요합니다. 무료로 쓰려면 Gemini 엔진(engine: gemini)을 쓰세요.",
          said,
        );
      }
      throw new EngineError("no_image", "Codex 실행은 끝났지만 생성된 이미지가 없습니다." + (said ? `\nCodex 응답:\n${said}` : ""));
    }
    return {
      files: files.map((f) => f.path),
      messages: r.messages,
      usageText: usageText(r.usage),
      sessionId: r.threadId,
      durationMs: r.durationMs,
      enginePrompt: text,
    };
  },

  /** 질문: 읽기 전용 샌드박스. 마지막 메시지를 답으로 쓴다. */
  async ask({ question, workDir, model, effort, timeoutMs, account = DEFAULT_ACCOUNT }) {
    const codex = requireCodex();
    const r = await exec(codex, {
      prompt: `${question}\n\n${ANSWER_ONLY_RULE}`,
      sandbox: "read-only",
      cwd: workDir,
      model,
      effort,
      timeoutMs,
      home: requireGptAccount(account),
    });
    const answer = r.messages[r.messages.length - 1] ?? "";
    if (!answer.trim()) throw new EngineError("engine_error", "Codex가 답을 돌려주지 않았습니다.");
    return { answer, usageText: usageText(r.usage), durationMs: r.durationMs };
  },
};

export default engine;
