// 이미지를 실제로 생성하지 않고 확인할 수 있는 것들을 시험한다.
// 실행: npm test
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gib-offline-"));

// 설정 화면이 비어 있을 때 Claude가 넘기는 모양 그대로 흉내 낸다.
process.env.GPT_IMAGE_OUTPUT_ROOT = tmp;
process.env.GPT_IMAGE_EFFORT = "아무거나";
process.env.GPT_IMAGE_TIMEOUT_SEC = "${user_config.timeout_sec}";
process.env.GPT_IMAGE_AUTO_UPDATE_CODEX = "false";
process.env.GPT_IMAGE_AUTO_UPDATE = "false";
process.env.GPT_IMAGE_UPDATES_DIR = path.join(tmp, "updates");
process.env.GPT_IMAGE_CODEX_DIR = path.join(tmp, "codex");

const sharp = (await import("sharp")).default;
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
const { config } = await import("../server/config.js");
const { cleanBaseName, nextFreeName, resolveFolder } = await import("../server/naming.js");
const { buildCodexPrompt, usageLine, SINGLE_PASS_RULE } = await import("../server/generate.js");
const { classifyFailure, findCodex, npmInstall, exeInPackage, INSTALLED_MARK } = await import("../server/codex.js");
const { compareVersions } = await import("../server/codex-updater.js");
const { resolveReferences, listReferenceImages } = await import("../server/images.js");
const { makePreview } = await import("../server/preview.js");
const { writeRecord } = await import("../server/record.js");
const { enqueue } = await import("../server/queue.js");

let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`  통과: ${name}`);
};

// 설정값
assert.equal(config.imageRoot, tmp);
assert.equal(config.outputsDir, path.join(tmp, "결과물"));
assert.equal(config.referencesDir, path.join(tmp, "참고이미지"));
assert.equal(config.reasoningEffort, "high");
assert.equal(config.timeoutMs, 300000);
assert.equal(config.autoUpdateCodex, false);
assert.equal(config.version, JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")).version);
ok("설정: 빈 칸·잘못된 값은 기본값, 버전은 manifest와 일치");

// 파일 이름·폴더
assert.equal(cleanBaseName("포스터.png"), "포스터");
assert.equal(cleanBaseName('a:b*c?"d'), "a_b_c__d");
assert.match(cleanBaseName(undefined, new Date(2026, 10, 27, 9, 5, 3)), /^gpt_20261127_090503$/);
assert.equal(resolveFolder(undefined, new Date(2026, 0, 2)), path.join(tmp, "결과물", "2026-01-02"));
assert.equal(resolveFolder("포스터"), path.join(tmp, "결과물", "포스터"));
assert.equal(resolveFolder("D:\\작업\\그림"), "D:\\작업\\그림");
ok("파일 이름 정리, 결과물\\날짜 폴더");

fs.mkdirSync(path.join(tmp, "v"), { recursive: true });
const vdir = path.join(tmp, "v");
assert.equal(nextFreeName(vdir, "cat"), "cat");
fs.writeFileSync(path.join(vdir, "cat.png"), "");
assert.equal(nextFreeName(vdir, "cat"), "cat_v02");
fs.writeFileSync(path.join(vdir, "cat_v02.md"), "");
assert.equal(nextFreeName(vdir, "cat"), "cat_v03");
ok("같은 이름이면 _v02, _v03으로 올림");

// Codex 지시
const rule = `\n\n${SINGLE_PASS_RULE}`;
assert.equal(buildCodexPrompt("고양이", []), `$imagegen 고양이${rule}`);
assert.equal(buildCodexPrompt("$imagegen 고양이", []), `$imagegen 고양이${rule}`);
assert.equal(
  buildCodexPrompt("고양이", ["C:\\a\\ref1.png", "C:\\b\\ref2.jpg"]),
  `$imagegen 고양이\n\n[참고 이미지 2장 첨부: 1) ref1.png, 2) ref2.jpg]${rule}`,
);
assert.equal(buildCodexPrompt("고양이", [], { allowRedraw: true }), "$imagegen 고양이");
assert.equal(usageLine({ input_tokens: 53817, cached_input_tokens: 39552, output_tokens: 207 }), "토큰: 입력 53817 (캐시 39552), 출력 207");
ok("$imagegen 접두·참고 이미지 안내·한 번만 그리기 규칙 (allow_redraw면 규칙 없음), 토큰 줄");

// 오류 분류, 버전 비교
assert.equal(classifyFailure("Error: 401 Unauthorized"), "login");
assert.equal(classifyFailure("You've hit your usage limit. Try again in 3 hours"), "quota");
assert.equal(classifyFailure("stream disconnected"), "codex_error");
assert.ok(compareVersions("0.173.0", "0.172.0") > 0);
assert.ok(compareVersions("0.172.0", "0.172.0") === 0);
assert.ok(compareVersions("0.99.0", "0.172.0") < 0);
ok("로그인 만료·한도 초과 구분, 버전 비교");

// 참고 이미지
const big = path.join(tmp, "big.png");
await sharp({ create: { width: 3000, height: 1700, channels: 4, background: "#f80" } }).png().toFile(big);
fs.mkdirSync(path.join(config.referencesDir, "모음"), { recursive: true });
fs.copyFileSync(big, path.join(config.referencesDir, "ref.png"));
fs.copyFileSync(big, path.join(config.referencesDir, "모음", "ref2.png"));
assert.deepEqual(resolveReferences(["ref.png", "모음\\ref2.png", big]), [
  path.join(config.referencesDir, "ref.png"),
  path.join(config.referencesDir, "모음", "ref2.png"),
  big,
]);
assert.throws(() => resolveReferences(["없음.png"]), /찾을 수 없습니다/);
assert.throws(() => resolveReferences(["a", "b", "c", "d", "e"]), /최대 4장/);
assert.equal(listReferenceImages().length, 2);
ok("참고 이미지: 파일 이름은 참고이미지 폴더에서 찾음");

// 미리보기
const pv = await makePreview(big);
assert.deepEqual([pv.width, pv.height], [3000, 1700]);
assert.equal(Math.max(pv.previewWidth, pv.previewHeight), 1024);
assert.equal((await sharp(Buffer.from(pv.base64, "base64")).metadata()).format, "jpeg");
ok(`미리보기 ${pv.previewWidth}×${pv.previewHeight} JPEG (원본 3000×1700)`);

// 기록 md
const md = path.join(tmp, "rec.md");
writeRecord(md, {
  baseName: "rec",
  createdAt: new Date(),
  durationMs: 61234,
  prompt: "프롬프트 안에 ``` 백틱",
  codexPrompt: "$imagegen 프롬프트 안에 ``` 백틱",
  references: ["C:\\ref.png"],
  saved: [{ path: "C:\\x\\rec.png", width: 10, height: 20 }],
  threadId: "abc",
  messages: ["완성했습니다."],
  usageText: "토큰: 입력 1 (캐시 0), 출력 2",
  effort: "high",
  versions: "gpt-image-bridge 1.2.0 · Codex 0.172.0",
});
const mdText = fs.readFileSync(md, "utf8");
assert.match(mdText, /````text\n프롬프트 안에 ``` 백틱\n````/);
assert.match(mdText, /걸린 시간: 61\.2초/);
assert.match(mdText, /버전: gpt-image-bridge 1\.2\.0/);
assert.match(mdText, /토큰: 입력 1 \(캐시 0\), 출력 2/);
ok("기록 md 작성");

// 대기열
const order = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jobs = [30, 5, 1].map((ms, i) =>
  enqueue(async () => {
    order.push(`start${i}`);
    await sleep(ms);
    order.push(`end${i}`);
    return i;
  }),
);
assert.deepEqual(jobs.map((j) => j.ahead), [0, 1, 2]);
assert.deepEqual(await Promise.all(jobs.map((j) => j.result)), [0, 1, 2]);
assert.deepEqual(order, ["start0", "end0", "start1", "end1", "start2", "end2"]);
ok("동시 요청은 한 번에 하나씩 순서대로");

// Codex 찾기: npm 설치본, 받아 둔 것(managed)이 더 새 버전이면 그것, 같은 버전이면 managed
const npm = npmInstall();
assert.ok(npm, "이 PC의 npm Codex를 찾아야 함");
assert.equal(findCodex().source, "npm");
const fakeManaged = (version, { finished = true } = {}) => {
  const exe = exeInPackage(path.join(config.codexDir, version, "package"));
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, "");
  if (finished) fs.writeFileSync(path.join(config.codexDir, version, INSTALLED_MARK), "");
};
fakeManaged("9.9.8", { finished: false });
assert.equal(findCodex().source, "npm", "설치가 끝나지 않은 폴더는 쓰지 않음");
fakeManaged("9.9.9");
assert.deepEqual([findCodex().version, findCodex().source], ["9.9.9", "managed"]);
fs.rmSync(config.codexDir, { recursive: true, force: true });
fakeManaged(npm.version);
assert.equal(findCodex().source, "managed");
fs.rmSync(config.codexDir, { recursive: true, force: true });
assert.match(findCodex().exe, /codex\.exe$/);
ok(`Codex 찾기: npm ${npm.version} · 받아 둔 것이 새것이거나 같으면 그것 (Node 불필요)`);

// MCP 서버 연결
const serverPath = process.argv[2] ?? path.join(root, "launcher", "index.js");
const client = new Client({ name: "offline-test", version: "1.0.0" });
await client.connect(
  new StdioClientTransport({ command: process.execPath, args: [serverPath], env: { ...process.env }, stderr: "ignore" }),
);
const { tools } = await client.listTools();
assert.deepEqual(
  tools.map((t) => t.name).sort(),
  ["generate_gpt_image", "gpt_image_setup", "gpt_image_status", "list_reference_images", "save_clipboard_image"],
);
const gen = tools.find((t) => t.name === "generate_gpt_image");
assert.deepEqual(gen.inputSchema.required, ["prompt"]);
assert.deepEqual(gen.inputSchema.properties.reasoning_effort.enum, ["low", "medium", "high", "xhigh"]);
assert.equal(gen.inputSchema.properties.allow_redraw.type, "boolean");
ok("서버 연결·도구 5개");

const listed = await client.callTool({ name: "list_reference_images", arguments: {} });
assert.match(listed.content[0].text, /ref\.png/);
ok("참고이미지 목록 도구");

const missing = await client.callTool({ name: "generate_gpt_image", arguments: { prompt: "x", reference_paths: ["없는파일.png"] } });
assert.equal(missing.isError, true);
assert.match(missing.content[0].text, /참고 이미지를 찾을 수 없습니다/);
ok("없는 참고 이미지는 생성 전에 거절");

const status = await client.callTool({ name: "gpt_image_status", arguments: {} });
const st = status.content[0].text;
assert.ok(st.includes(`gpt-image-bridge 기능: ${config.version}`));
assert.match(st, /설치된 확장 프로그램\(껍데기\): \d/);
assert.ok(st.includes("업데이트 받는 곳: https://github.com/m1r4d0r/gpt-image-bridge/releases"));
assert.ok(st.includes("자동 업데이트: 꺼짐"));
assert.deepEqual(tools.find((t) => t.name === "gpt_image_setup").inputSchema.properties.action.enum, ["install_codex", "update_codex", "login", "check_update"]);
assert.match(st, /ChatGPT 로그인: 됨/);
console.log(st.split("\n").map((l) => "      " + l).join("\n"));
ok("상태 도구: 버전·로그인 확인");

await client.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n오프라인 시험 ${passed}개 모두 통과`);
