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

const cred = await import("../server/engines/credstore.js");

// ── cmdkey 출력 읽기 (어느 OS에서나 돈다) ──
// 항목이 없어도 제목 줄에 이름이 나온다. 아래 "실물"은 실제 Windows에서 받아 적은 출력 그대로다.
const G = "gemini:antigravity";
// 영문 Windows 실물
assert.equal(cred.cmdkeyHasTarget(`\r\nCurrently stored credentials for ${G}:\r\n\r\n* NONE *\r\n`, G), false);
assert.equal(cred.cmdkeyHasTarget(`\r\nCurrently stored credentials for ${G}:\r\n\r\n    Target: ${G}\n    Type: Generic \r\n    User: antigravity\r\n    \r\n`, G), true);
// 한글 Windows 실물, 없을 때: 브리지가 읽는 그대로(utf8로 읽어 한글이 깨짐)와 cp949로 바르게 읽은 것
assert.equal(cred.cmdkeyHasTarget(`\r\n${G}\uFFFD\uFFFD \uFFFD\uFFFD\uFFFD\uFFFD \uFFFD\uFFFD\uFFFD\uFFFD \uFFFD\uFFFD\uFFFD\uFFFD\uFFFD \uFFFD\u06B0\uFFFD \uFFFD\uFFFD\uFFFD\uFFFD:\r\n\r\n* \uFFFD\uFFFD\uFFFD\uFFFD *\r\n`, G), false);
assert.equal(cred.cmdkeyHasTarget(`\r\n${G}에 대해 현재 저장된 자격 증명:\r\n\r\n* 없음 *\r\n`, G), false);
// 한글 Windows, 있을 때: 실물이 아직 없다. 영문 출력의 줄 모양에 한글 글자를 넣은 가정 자료다 (실물을 받으면 바꾼다).
assert.equal(cred.cmdkeyHasTarget(`\r\n${G}에 대해 현재 저장된 자격 증명:\r\n\r\n    대상: ${G}\r\n    종류: 일반 \r\n    사용자: antigravity\r\n    \r\n`, G), true);
assert.equal(cred.cmdkeyHasTarget(`\r\n${G}\uFFFD\uFFFD:\r\n\r\n    \uFFFD\uFFFD\uFFFD: ${G}\r\n    \uFFFD\uFFFD\uFFFD\uFFFD: \uFFFD\u03F9\uFFFD \r\n    \uFFFD\uFFFD\uFFFD\uFFFD\uFFFD: antigravity\r\n`, G), true);
// 전체 목록 꼴("LegacyGeneric:target=이름")
assert.equal(cred.cmdkeyHasTarget(`제목\r\n\r\n    Target: LegacyGeneric:target=${G}\r\n    Type: Generic\r\n`, G), true);
// 처음 보는 모양(이름이 더 긴 다른 항목, 빈 출력, 제목뿐)은 "알 수 없음" → 보관함을 직접 읽어 확인하게 된다
assert.equal(cred.cmdkeyHasTarget(`제목\r\n\r\n    Target: ${G}2\r\n    Type: Generic\r\n`, G), null);
assert.equal(cred.cmdkeyHasTarget(`제목\r\n\r\n    Target: x${G}\r\n    Type: Generic\r\n`, G), null);
assert.equal(cred.cmdkeyHasTarget("", G), null);
assert.equal(cred.cmdkeyHasTarget(`Currently stored credentials for ${G}:\r\n`, G), null);
console.log("cmdkey 출력 읽기 시험 통과");

if (process.platform === "linux") {
  try {
    execFileSync("secret-tool", ["--version"], { stdio: "ignore" });
  } catch {
    console.log("secret-tool이 없어 보관함 시험을 건너뜁니다.");
    process.exit(0);
  }
}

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
  assert.equal(await cred.credExistsFast(`${PREFIX}가`), true, "ASCII가 아닌 이름은 직접 확인으로 넘어가야 함");
  assert.equal(await cred.credExistsFast(`${PREFIX}없음`), false);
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
