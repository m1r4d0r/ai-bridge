// 로그인 보관함(credstore) 시험: 시험 전용 이름(ai-bridge-test:…)으로 쓰기·복사·바꿔 끼우기·목록·지우기.
// 실제 Gemini 로그인(gemini:antigravity)은 건드리지 않는다.
// Windows: 자격 증명 관리자, macOS: 키체인, Linux: secret-tool(없으면 건너뜀).
// 실행: node test/credstore-test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ab-cred-"));
process.env.AI_BRIDGE_DATA_DIR = path.join(tmp, "data");

if (process.platform === "linux") {
  try {
    execFileSync("secret-tool", ["--version"], { stdio: "ignore" });
  } catch {
    console.log("secret-tool이 없어 보관함 시험을 건너뜁니다.");
    process.exit(0);
  }
}

const cred = await import("../server/engines/credstore.js");
const MAIN = "ai-bridge-test:main";
const PREFIX = "ai-bridge-test:slot:";

/** 시험 항목에 값을 넣는다. Windows는 cmdkey, macOS는 security, Linux는 secret-tool. */
function put(target, value) {
  const i = target.indexOf(":");
  const [service, account] = [target.slice(0, i), target.slice(i + 1)];
  if (process.platform === "win32") execFileSync("cmdkey.exe", [`/generic:${target}`, `/user:${account}`, `/pass:${value}`], { stdio: "ignore" });
  else if (process.platform === "darwin") execFileSync("/usr/bin/security", ["add-generic-password", "-U", "-s", service, "-a", account, "-w", value]);
  else execFileSync("secret-tool", ["store", "--label=ai-bridge-test", "service", service, "username", account], { input: value });
}
function get(target) {
  const i = target.indexOf(":");
  const [service, account] = [target.slice(0, i), target.slice(i + 1)];
  if (process.platform === "darwin") return execFileSync("/usr/bin/security", ["find-generic-password", "-s", service, "-a", account, "-w"], { encoding: "utf8" }).trim();
  if (process.platform === "linux") return execFileSync("secret-tool", ["lookup", "service", service, "username", account], { encoding: "utf8" });
  return null; // Windows는 값을 꺼내 보지 않고 있는지만 본다
}

// cmdkey 출력 읽기: 항목이 없어도 첫 줄에 이름이 나온다 (실제 Windows 출력 그대로)
assert.equal(cred.cmdkeyHasTarget("\r\nCurrently stored credentials for gemini:antigravity:\r\n\r\n* NONE *\r\n", "gemini:antigravity"), false);
assert.equal(
  cred.cmdkeyHasTarget("\r\nCurrently stored credentials for gemini:antigravity:\r\n\r\n    Target: gemini:antigravity\n    Type: Generic \r\n    User: antigravity\r\n    \r\n", "gemini:antigravity"),
  true,
);
// 전체 목록 꼴("LegacyGeneric:target=이름")과 다른 언어의 글자, 이름이 더 긴 다른 항목
assert.equal(cred.cmdkeyHasTarget("제목\r\n\r\n    대상: LegacyGeneric:target=gemini:antigravity\r\n    종류: 일반\r\n", "gemini:antigravity"), true);
assert.equal(cred.cmdkeyHasTarget("제목\r\n\r\n    Target: gemini:antigravity2\r\n", "gemini:antigravity"), false);
assert.equal(cred.cmdkeyHasTarget("제목\r\n\r\n    Target: xgemini:antigravity\r\n", "gemini:antigravity"), false);

try {
  assert.equal(await cred.credExists(MAIN), false);
  assert.equal(await cred.credExistsFast(MAIN), false, "없는 항목을 있다고 하면 안 됨");
  put(MAIN, "go-keyring-base64:QQ==");
  assert.equal(await cred.credExists(MAIN), true);
  // 틀리면 cmdkey가 실제로 낸 출력을 보여 준다 (항목 이름·종류·사용자 이름만 나오고 값은 나오지 않는다)
  const listing = process.platform === "win32" ? JSON.stringify(execFileSync("cmdkey.exe", [`/list:${MAIN}`], { encoding: "utf8" })) : "";
  assert.equal(await cred.credExistsFast(MAIN), true, `있는 항목을 없다고 함 ${listing}`);
  await cred.credCopy(MAIN, `${PREFIX}가`);
  assert.equal(await cred.credExists(`${PREFIX}가`), true);
  if (get(MAIN) !== null) assert.equal(get(`${PREFIX}가`), get(MAIN));

  put(MAIN, "go-keyring-base64:Qg==");
  await cred.credSwap(MAIN, `${PREFIX}나`, `${PREFIX}가`);
  assert.deepEqual((await cred.credList(PREFIX)).sort(), [`${PREFIX}가`, `${PREFIX}나`].sort());
  if (get(MAIN) !== null) {
    assert.equal(get(MAIN), "go-keyring-base64:QQ==", "가 계정 값이 들어가야 함");
    assert.equal(get(`${PREFIX}나`), "go-keyring-base64:Qg==", "바꾸기 전 값이 나 계정에 보관돼야 함");
  }
  await assert.rejects(cred.credSwap(MAIN, `${PREFIX}다`, `${PREFIX}없음`), /missing/);
  assert.equal(await cred.credExists(MAIN), true, "없는 계정으로 바꾸려다 실패해도 지금 로그인은 그대로");
  await cred.credDelete(`${PREFIX}다`); // Windows는 실패 전에 지금 값을 보관해 둔다 (해는 없음)

  assert.equal(await cred.credDelete(`${PREFIX}나`), true);
  assert.deepEqual(await cred.credList(PREFIX), [`${PREFIX}가`]);
  assert.equal(await cred.credDelete(MAIN), true);
  assert.equal(await cred.credExistsFast(MAIN), false, "지운 항목을 있다고 하면 안 됨");
  console.log(`보관함 시험 통과 (${process.platform})`);
} finally {
  for (const t of [MAIN, `${PREFIX}가`, `${PREFIX}나`, `${PREFIX}다`]) await cred.credDelete(t).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
