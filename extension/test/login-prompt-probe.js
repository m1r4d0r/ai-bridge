// 로그인 화면 탐침: 로그인이 안 됐거나 못 쓰는 상태에서 agy가 실제로 무엇을 내보내는지 그대로 받아 적는다.
// 브리지가 실행하는 방식 그대로(파이프, stdin 닫음, 같은 인자) 돌리고, 결과를 화면과 파일에 남긴다.
// 로그인 보관함과 상태 파일은 읽기만 하고 고치지 않는다. 주소의 긴 값과 토큰처럼 보이는 것은 가린다.
// 실행: node test/login-prompt-probe.js [기다릴 초=40] [결과 파일=login-prompt-probe.txt]
//   AI 브리지(Claude 앱)가 Gemini 작업을 하고 있지 않을 때 돌린다. 브라우저에 로그인 화면이 뜨면 그대로 두거나 닫는다.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { execFile, spawn } from "node:child_process";

const waitSec = Math.max(10, Number(process.argv[2]) || 40);
const outFile = path.resolve(process.argv[3] ?? "login-prompt-probe.txt");

const { SPAWN_GROUP, killTree } = await import("../server/platform.js");
const { classifyFailure } = await import("../server/engines/common.js");
const { cmdkeyHasTarget, credExists, credExistsFast } = await import("../server/engines/credstore.js");
const { GEMINI_MAIN } = await import("../server/accounts.js");
const { engineState } = await import("../server/state.js");
const { default: gemini, LOGIN_PROMPT } = await import("../server/engines/antigravity.js");

const lines = [];
const say = (text = "") => {
  lines.push(text);
  console.log(text);
};

/** 주소의 긴 값, 토큰처럼 보이는 긴 문자열, 사용자 폴더 이름을 가린다. */
function redact(text) {
  return text
    .replace(/([?&][\w.-]+=)([^&\s"'\\]{9,})/g, (_, k, v) => `${k}${v.slice(0, 4)}…(${v.length}자)`)
    .replace(/\b[\w-]{40,}\b/g, (v) => `${v.slice(0, 4)}…(${v.length}자)`)
    .replaceAll(os.homedir(), "~")
    .replaceAll(os.userInfo().username, "<사용자>");
}
const show = (text) => JSON.stringify(redact(text)); // 줄바꿈·색 코드까지 보이게

/** 프로그램을 돌리며 stdout·stderr 조각을 시각과 함께 적는다. limitMs가 지나면 끈다. */
function capture(exe, args, { limitMs, cwd }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const chunks = [];
    let timedOut = false;
    const child = spawn(exe, args, { cwd, stdio: ["pipe", "pipe", "pipe"], ...SPAWN_GROUP });
    for (const stream of ["stdout", "stderr"]) {
      child[stream].setEncoding("utf8");
      child[stream].on("data", (d) => chunks.push({ at: Date.now() - started, stream, text: d }));
    }
    child.stdin.on("error", () => {});
    child.stdin.end("");
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, limitMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ error: err.message, chunks, timedOut, ms: Date.now() - started });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, chunks, timedOut, ms: Date.now() - started });
    });
  });
}

function report(title, r) {
  say(`\n■ ${title}`);
  if (r.error) say(`  실행 실패: ${r.error}`);
  say(`  끝난 모습: ${r.timedOut ? `${(r.ms / 1000).toFixed(1)}초 기다린 뒤 끔 (스스로 끝나지 않음)` : `${(r.ms / 1000).toFixed(1)}초 만에 종료 코드 ${r.code}`}`);
  if (!r.chunks.length) say("  출력: 없음 (stdout·stderr 모두 비어 있음)");
  for (const c of r.chunks) say(`  [${(c.at / 1000).toFixed(1)}초 ${c.stream}] ${show(c.text)}`);
  return r.chunks.map((c) => c.text).join("");
}

say(`로그인 화면 탐침 — ${process.platform} ${process.arch}, Node ${process.version}`);

/** 로그인 항목이 있는지 두 방법으로 본다: 브리지가 평소 쓰는 빠른 확인과, 보관함을 직접 읽는 확인. */
async function credReport(when) {
  const ask = async (fn) => {
    try {
      return (await fn(GEMINI_MAIN)) ? "있음" : "없음";
    } catch (err) {
      return `확인 실패 (${err.message})`;
    }
  };
  say(`로그인 항목(${GEMINI_MAIN}) ${when}: 빠른 확인 ${await ask(credExistsFast)}, 직접 확인 ${await ask(credExists)}`);
}
/**
 * Windows의 빠른 확인이 읽는 cmdkey 출력 그대로 (항목 이름·종류·사용자 이름만 나오고 값은 나오지 않는다).
 * 브리지가 읽는 방식(utf8)과 한글 Windows의 글자표(cp949)로 읽은 것을 함께 적는다.
 */
const cmdkey = (target) =>
  new Promise((resolve) =>
    execFile("cmdkey.exe", [`/list:${target}`], { encoding: "buffer", windowsHide: true, timeout: 10000 }, (err, stdout) => {
      if (err) return resolve(`  cmdkey /list:${target} → 오류 ${err.message}`);
      const utf8 = stdout.toString("utf8");
      const read = { true: "있음", false: "없음", null: "알 수 없음 → 직접 확인으로 넘김" }[String(cmdkeyHasTarget(utf8, target))];
      let korean = "";
      try {
        const text = new TextDecoder("euc-kr").decode(stdout);
        if (text !== utf8) korean = `\n    cp949로 읽으면: ${show(text)}`;
      } catch {}
      resolve(`  cmdkey /list:${target} → 빠른 확인이 읽은 결과: ${read}\n    utf8로 읽으면: ${show(utf8)}${korean}`);
    }),
  );
const save = () => fs.writeFileSync(outFile, `${lines.join("\n")}\n`, "utf8");

await credReport("agy를 한 번도 돌리기 전");
if (process.platform === "win32") {
  say(await cmdkey(GEMINI_MAIN));
  say(await cmdkey("ai-bridge-probe:no-such-item"));
}
if (!gemini.find()) {
  say("\nAntigravity CLI(agy)를 찾지 못해 agy 실행 부분은 건너뜁니다. 위 로그인 항목 확인까지만 적었습니다.");
  save();
  console.log(`\n결과를 ${outFile}에 저장했습니다. 이 파일 내용을 그대로 보내 주세요.`);
  process.exit(0);
}
const agy = await gemini.findWithVersion();
say(`agy: ${agy.version} (${gemini.sourceLabel(agy.source)})`);
await credReport("agy --version 뒤");
const st = engineState("gemini");
say(`브리지 기록: 지금 계정 ${st.current ?? "기본"}, 로그인시킨 계정 [${Object.keys(st.plans ?? {}).join(", ")}], 다시 로그인 필요 [${(st.needsLogin ?? []).join(", ")}]`);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "ab-probe-"));

// 1. 브리지가 그림·질문에 쓰는 실행 그대로
const printArgs = ["-p", "한 단어로만 답해: 안녕", "--output-format", "json", "--print-timeout", `${waitSec}s`, "--sandbox"];
say(`\n실행: agy ${printArgs.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ")}`);
const p = await capture(agy.exe, printArgs, { limitMs: (waitSec + 15) * 1000, cwd: work });
const all = report("agy -p (stdin 닫음, 파이프로 받음)", p);
const hit = all.split(/\r?\n/).find((l) => !l.trim().startsWith("{") && LOGIN_PROMPT.test(l));
say(`  지금 감시 문구(LOGIN_PROMPT)에 걸리는 줄: ${hit ? show(hit.slice(0, 300)) : "없음"}`);
say(`  실패 분류(classifyFailure): ${classifyFailure(all)}`);
await credReport("agy -p 뒤");

// 2. 모델 목록: 로그인이 없을 때 어떻게 끝나는지 (빠른 사전 확인으로 쓸 수 있는지 보려고)
report("agy models", await capture(agy.exe, ["models"], { limitMs: 30000, cwd: work }));

// 3. ACP: 로그인이 필요한지 문구가 아니라 정해진 응답으로 알 수 있는지
say("\n■ agy acp (initialize → session/new)");
await new Promise((resolve) => {
  const child = spawn(agy.exe, ["acp"], { cwd: work, stdio: ["pipe", "pipe", "pipe"], ...SPAWN_GROUP });
  const started = Date.now();
  const at = () => `${((Date.now() - started) / 1000).toFixed(1)}초`;
  let done = false;
  const finish = (why) => {
    if (done) return;
    done = true;
    say(`  끝: ${why}`);
    killTree(child.pid);
    resolve();
  };
  const timer = setTimeout(() => finish("20초 동안 더 응답 없음"), 20000);
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (d) => say(`  [${at()} stderr] ${show(d)}`));
  child.stdin.on("error", () => {});
  child.on("error", (err) => finish(`실행 실패: ${err.message}`));
  child.on("close", (code) => {
    clearTimeout(timer);
    finish(`종료 코드 ${code}`);
  });
  const send = (id, method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    say(`  [${at()} stdout] ${show(line.length > 1500 ? `${line.slice(0, 1500)}…(${line.length}자)` : line)}`);
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.id === 1) send(2, "session/new", { cwd: work, mcpServers: [] });
    if (m.id === 2) finish("session/new 응답 받음");
  });
  send(1, "initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
});

save();
try {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
} catch {} // 방금 끈 agy가 폴더를 아직 잡고 있을 수 있다 (임시 폴더라 남아도 된다)
console.log(`\n결과를 ${outFile}에 저장했습니다. 이 파일 내용을 그대로 보내 주세요.`);
process.exit(0);
