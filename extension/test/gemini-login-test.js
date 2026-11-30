// Gemini 로그인 판정 시험: 새로 설치한 PC에 다른 프로그램(Antigravity 앱 등)의 로그인 항목이 이미 있을 때.
// 가짜 secret-tool(파일에 저장)과 가짜 agy(로그인 화면을 내거나 답을 내는 스크립트)로 돌리므로 실제 로그인은 건드리지 않는다.
// 보관함 명령을 가짜로 바꿀 수 있는 Linux에서만 돈다.
// 실행: node test/gemini-login-test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

if (process.platform !== "linux") {
  console.log("Gemini 로그인 판정 시험은 Linux에서만 돕니다 (가짜 secret-tool).");
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ab-gemlogin-"));
const bin = path.join(tmp, "bin");
const store = path.join(tmp, "store");
fs.mkdirSync(bin, { recursive: true });
fs.mkdirSync(store, { recursive: true });

// 가짜 secret-tool: service·username 쌍마다 파일 하나.
fs.writeFileSync(
  path.join(bin, "secret-tool"),
  `#!/bin/sh
cmd="$1"; shift
[ "$cmd" = "--version" ] && { echo fake; exit 0; }
[ "$cmd" = "store" ] && shift
f="${store}/$2__$4"
case "$cmd" in
  lookup) [ -f "$f" ] && cat "$f" || exit 1 ;;
  store) cat > "$f" ;;
  clear) [ -f "$f" ] && rm "$f" || exit 1 ;;
esac
`,
  { mode: 0o755 },
);

const dataDir = path.join(tmp, "data");
Object.assign(process.env, {
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  AI_BRIDGE_ROOT: path.join(tmp, "AI 브리지"),
  AI_BRIDGE_DATA_DIR: dataDir,
  AI_BRIDGE_AUTO_UPDATE_CLI: "false",
  AI_BRIDGE_AUTO_UPDATE: "false",
});

// 가짜 agy: FAKE_AGY_MODE=login이면 코드 붙여 넣기 로그인을 띄운 채 기다리고(agy 1.5.20이 실제로 내는 문구), long이면 긴 결과 JSON을, 아니면 짧은 결과 JSON을 낸다.
fs.mkdirSync(path.join(dataDir, "agy"), { recursive: true });
fs.writeFileSync(
  path.join(dataDir, "agy", "agy"),
  `#!/bin/sh
if [ "$FAKE_AGY_MODE" = "login" ]; then
  echo "Authentication required. Please visit the URL to log in:" >&2
  echo "  https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=x" >&2
  echo "" >&2
  echo "Waiting for authentication (timeout 60s)..." >&2
  echo "Or, paste the authorization code here and press Enter:" >&2
  sleep 60
  exit 1
fi
if [ "$FAKE_AGY_MODE" = "long" ]; then
  pad=$(head -c 6000 /dev/zero | tr '\\0' 'x')
  echo '{"status":"SUCCESS","response":"'"$pad"' 아래 코드를 입력하세요","usage":{}}'
  exit 0
fi
echo '{"status":"SUCCESS","response":"로그인은 accounts.google.com 에서 합니다","usage":{}}'
`,
  { mode: 0o755 },
);

const accounts = await import("../server/accounts.js");
const { runProcess } = await import("../server/engines/common.js");
const gemini = (await import("../server/engines/antigravity.js")).default;
const { engineState } = await import("../server/state.js");

const MAIN = accounts.GEMINI_MAIN;
const SAVED = (n) => accounts.GEMINI_PREFIX + n;
const read = (t) => {
  const i = t.indexOf(":");
  const f = path.join(store, `${t.slice(0, i)}__${t.slice(i + 1)}`);
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
};
const write = (t, v) => {
  const i = t.indexOf(":");
  fs.writeFileSync(path.join(store, `${t.slice(0, i)}__${t.slice(i + 1)}`), v);
};

let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`  통과: ${name}`);
};

// 1. 새 설치: 브리지가 만든 적 없는 로그인 항목만 있다
write(MAIN, "앱의-로그인");
let acc = await accounts.geminiAccounts();
assert.deepEqual(acc.names, []);
assert.equal(acc.foreign, true);
let st = await gemini.loginStatus("기본");
assert.equal(st.loggedIn, false);
assert.match(st.text, /AI 브리지로는 아직 로그인하지 않음/);
ok("새 설치: 다른 프로그램의 로그인 항목을 '기본' 로그인으로 치지 않음");

await assert.rejects(accounts.acquireGemini("기본"), (e) => e.kind === "not_logged_in" && /AI 브리지로 로그인하지 않았습니다/.test(e.message));
assert.equal(read(MAIN), "앱의-로그인");
ok("새 설치: 그 로그인으로 실행하지 않고, 항목도 건드리지 않음");

// 2. 로그인 준비 → 실패하면 원래 항목을 되돌린다 (계정 보관본으로 옮기지 않음)
let prev = await accounts.geminiPrepareLogin();
assert.deepEqual(prev, { aside: true });
assert.equal(read(MAIN), null);
assert.equal(read(SAVED("기본")), null);
await accounts.geminiRestore(prev);
assert.equal(read(MAIN), "앱의-로그인");
assert.deepEqual((await accounts.geminiAccounts()).names, []);
ok("로그인 실패: 다른 프로그램의 로그인을 그대로 되돌림");

// 3. 로그인 성공 → 기본 계정이 됨
prev = await accounts.geminiPrepareLogin();
write(MAIN, "브리지-로그인");
await accounts.geminiFinishLogin("기본", "Google AI Pro");
acc = await accounts.geminiAccounts();
assert.deepEqual(acc.names, ["기본"]);
assert.equal(acc.foreign, false);
assert.equal(read(SAVED("기본")), "브리지-로그인");
assert.equal(read("ai-bridge-aside:antigravity"), null);
st = await gemini.loginStatus("기본");
assert.equal(st.text, "로그인됨 (Google AI Pro)");
ok("로그인 성공: 기본 계정으로 보관, 맡겨 둔 항목은 지움");

// 4. 결과 JSON 안의 로그인 주소는 로그인 화면으로 보지 않음
const answer = await gemini.ask({ question: "q", workDir: tmp, timeoutMs: 30000, account: "기본" });
assert.match(answer.answer, /accounts\.google\.com/);
ok("답에 로그인 주소가 있어도 멈추지 않음");

// 4-1. 긴 결과 JSON 줄도 처음부터 한 줄로 본다 (중간에서 잘라 뒷부분만 보면 답 속의 "코드를 입력"에 걸린다)
process.env.FAKE_AGY_MODE = "long";
const long = await gemini.ask({ question: "q", workDir: tmp, timeoutMs: 30000, account: "기본" });
assert.match(long.answer, /코드를 입력/);
assert.ok(long.answer.length > 6000);
assert.deepEqual(engineState("gemini").needsLogin ?? [], []);
ok("긴 답에 '코드를 입력'이 있어도 멈추지 않음");

// 5. 실행 중 로그인 화면으로 빠지면 바로 끄고, 다시 로그인할 때까지 그 계정을 쓰지 않음
process.env.FAKE_AGY_MODE = "login";
const started = Date.now();
await assert.rejects(
  gemini.ask({ question: "q", workDir: tmp, timeoutMs: 30000, account: "기본" }),
  (e) => e.kind === "login" && /로그인을 다시 요구/.test(e.message),
);
assert.ok(Date.now() - started < 10000, "기다리지 않고 바로 멈춰야 함");
assert.deepEqual(engineState("gemini").needsLogin, ["기본"]);
st = await gemini.loginStatus("기본");
assert.equal(st.loggedIn, false);
assert.match(st.text, /로그인 다시 필요/);
await assert.rejects(accounts.acquireGemini("기본"), (e) => e.kind === "not_logged_in");
ok("실행 중 로그인 요구: 바로 멈추고 '로그인 다시 필요'로 표시");

// 6. 같은 계정으로 다시 로그인할 수 있다 (지우라고 하지 않음)
prev = await accounts.geminiPrepareLogin();
write(MAIN, "새-로그인");
await accounts.geminiFinishLogin("기본", null);
assert.deepEqual(engineState("gemini").needsLogin, []);
assert.deepEqual((await accounts.geminiAccounts()).names, ["기본"]);
delete process.env.FAKE_AGY_MODE;
await gemini.ask({ question: "q", workDir: tmp, timeoutMs: 30000, account: "기본" });
ok("다시 로그인하면 바로 다시 쓸 수 있음");

// 7. runProcess의 stopWhen
const r = await runProcess("/bin/sh", ["-c", "echo WAIT; sleep 30"], { timeoutMs: 20000, stopWhen: (o) => /WAIT/.test(o) });
assert.equal(r.stopped, true);
assert.equal(r.timedOut, false);
ok("stopWhen: 조건이 맞으면 바로 끔");

console.log(`\nGemini 로그인 판정 시험 ${passed}개 모두 통과`);
