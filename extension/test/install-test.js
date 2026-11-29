// 엔진 CLI를 Node·npm 없이 받아 설치하는 시험 (실제로 내려받는다: Codex 약 190MB, Antigravity).
// 실행: node test/install-test.js <빈 폴더> [gpt|gemini|all]
//   설치 위치는 <빈 폴더>\codex, <빈 폴더>\agy (AI_BRIDGE_DATA_DIR로 씀). 실제 사용 위치는 건드리지 않는다.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const [dir, which = "all"] = process.argv.slice(2);
assert.ok(dir, "설치할 빈 폴더를 넘겨 주세요");
process.env.AI_BRIDGE_DATA_DIR = path.resolve(dir);

const { runShort } = await import("../server/engines/common.js");
const codex = (await import("../server/engines/codex.js")).default;
const agy = (await import("../server/engines/antigravity.js")).default;

if (which === "all" || which === "gpt") {
  const t = Date.now();
  const v = await codex.install("latest");
  const found = codex.find();
  assert.equal(found.source, "managed", "같은 버전이면 받아 둔 것을 써야 함");
  const check = await runShort(found.exe, ["--version"]);
  assert.ok(check.text.includes(v));
  assert.ok(!fs.readdirSync(path.join(dir, "codex")).some((n) => n.endsWith(".tgz")), "압축 파일이 남지 않아야 함");
  console.log(`GPT(Codex) ${v} 설치 (${((Date.now() - t) / 1000).toFixed(0)}초): ${found.exe}`);
}

if (which === "all" || which === "gemini") {
  const t = Date.now();
  const v = await agy.install();
  const found = await agy.findWithVersion();
  assert.equal(found.source, "managed");
  assert.equal(found.version, v);
  console.log(`Gemini(Antigravity) ${v} 설치 (${((Date.now() - t) / 1000).toFixed(0)}초): ${found.exe}`);
}
console.log("설치 시험 통과");
