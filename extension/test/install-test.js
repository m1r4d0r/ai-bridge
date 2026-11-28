// npm 없이 Codex를 받아 설치하는 시험 (실제로 약 190MB를 내려받는다).
// 실행: node test/install-test.js <설치할 폴더>
//   예) node test/install-test.js %TEMP%\gib-codex  → 이후 GPT_IMAGE_CODEX_DIR=그 폴더로 live-test를 돌리면
//       받아 둔 Codex로 생성까지 확인할 수 있다.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
assert.ok(dir, "설치할 폴더를 넘겨 주세요");
process.env.GPT_IMAGE_CODEX_DIR = path.resolve(dir);

const { config } = await import("../server/config.js");
const { installCodex, fetchLatestCodexVersion } = await import("../server/codex-updater.js");
const { findCodex, managedInstalls, runCodexShort } = await import("../server/codex.js");

const latest = await fetchLatestCodexVersion();
console.log(`최신 Codex ${latest} 설치 → ${config.codexDir}`);
const started = Date.now();
const installed = await installCodex("latest", {
  onProgress: (mb, total) => process.stdout.write(`  ${mb}/${total}MB\r`),
});
const sec = ((Date.now() - started) / 1000).toFixed(0);
assert.equal(installed, latest);

const managed = managedInstalls();
assert.equal(managed[0].version, latest);
assert.ok(fs.existsSync(managed[0].exe));
const found = findCodex();
assert.equal(found.source, "managed", "같은 버전이면 받아 둔 것을 써야 함");
const v = await runCodexShort(["--version"], { codex: found });
assert.ok(v.ok && v.text.includes(latest), v.text);
const login = await runCodexShort(["login", "status"], { codex: found });
console.log(`\n설치 완료 (${sec}초): ${found.exe}`);
console.log(`codex --version: ${v.text.split("\n")[0]}`);
console.log(`login status: ${login.text.split("\n")[0]}`);
assert.ok(!fs.readdirSync(config.codexDir).some((n) => n.endsWith(".tgz")), "내려받은 압축 파일이 남지 않아야 함");
console.log("설치 시험 통과");
