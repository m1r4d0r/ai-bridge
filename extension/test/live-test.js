// 실제 계정으로 하는 시험 (사용량을 조금 쓴다, 3~4분).
// 1) GPT 이미지 + 작은 사본(64·32·16) — 기다리는 시간 안에 끝나 바로 받음, 같은 이름이면 _v02
// 2) Gemini 이미지(참고 이미지) — 20초만 기다려 작업 번호를 받고 get_job으로 받아 옴
// 3) ask_ai — 15초만 기다려 먼저 끝난 답을 받고 get_job으로 나머지 → save_ai_report
// 4) 기록 md에 시각 네 개가 채워졌는지
// 실행: node test/live-test.js <참고 이미지 경로> [껍데기 launcher/index.js 경로]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const reference = process.argv[2];
const launcher = process.argv[3] ?? path.join(root, "launcher", "index.js");
assert.ok(reference && fs.existsSync(reference), "참고로 쓸 이미지 경로를 넘겨 주세요");

const base = path.join(os.tmpdir(), `ab-live-${Date.now()}`);
const bridgeRoot = path.join(base, "AI 브리지");
fs.mkdirSync(path.join(bridgeRoot, "참고이미지"), { recursive: true });
fs.copyFileSync(reference, path.join(bridgeRoot, "참고이미지", `ref${path.extname(reference)}`));
fs.mkdirSync(path.join(bridgeRoot, "이미지", "GPT"), { recursive: true });
fs.writeFileSync(path.join(bridgeRoot, "이미지", "GPT", "live_gpt.png"), "placeholder");

const client = new Client({ name: "live-test", version: "1.0.0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [launcher],
    env: {
      ...process.env,
      AI_BRIDGE_ROOT: bridgeRoot,
      AI_BRIDGE_DATA_DIR: path.join(base, "data"),
      AI_BRIDGE_AUTO_UPDATE: "false",
      AI_BRIDGE_AUTO_UPDATE_CLI: "false",
      AI_BRIDGE_UPDATES_DIR: path.join(base, "updates"),
    },
  }),
);
const call = (name, args) => client.callTool({ name, arguments: args }, undefined, { timeout: 10 * 60 * 1000 });
const textOf = (res) => res.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
const indent = (s) => s.split("\n").map((l) => "   " + l).join("\n");
const jobIdOf = (res) => textOf(res).match(/작업 번호: (\S+)/)?.[1];
const t0 = Date.now();
const since = () => `${((Date.now() - t0) / 1000).toFixed(0)}초`;

console.log("1·2·3) GPT 이미지, Gemini 이미지, 질문을 동시에 시작…");
const [gpt, geminiFirst, askFirst] = await Promise.all([
  call("generate_image", { engine: "gpt", prompt: "세 개의 고리가 맞물린 앱 아이콘, 흰 배경, 1:1", filename: "live_gpt", icon_sizes: [64, 32, 16] }),
  call("generate_image", { engine: "gemini", prompt: "참고 이미지 속 동물을 닮은 통통한 봉제 인형, 1:1", filename: "live_gemini", reference_paths: [`ref${path.extname(reference)}`], wait_sec: 20 }),
  call("ask_ai", { question: "포스터 제목을 짓는 좋은 원칙 3가지를 한 문장씩 알려 줘.", title: "포스터 제목 원칙", wait_sec: 15 }),
]);

console.log(`■ GPT (${since()})\n${indent(textOf(gpt))}`);
assert.ok(!gpt.isError, "GPT 생성 실패");
const images = gpt.content.filter((c) => c.type === "image");
assert.equal(images.length, 4, "미리보기 1장 + 작은 사본 3장");
for (const s of [64, 32, 16]) {
  const p = path.join(bridgeRoot, "이미지", "GPT", `live_gpt_v02_${s}px.png`);
  assert.equal((await sharp(p).metadata()).width, s);
}
const gptMd = fs.readFileSync(path.join(bridgeRoot, "이미지", "GPT", "live_gpt_v02.md"), "utf8");
assert.match(gptMd, /- 요청 받음: .*\n- 엔진 시작: .*\n- 엔진 끝: .*\n- 결과 반환: .*요청부터/);
assert.equal(fs.readFileSync(path.join(bridgeRoot, "이미지", "GPT", "live_gpt.png"), "utf8"), "placeholder", "기존 파일은 그대로");

console.log(`■ Gemini 첫 응답 (${since()})\n${indent(textOf(geminiFirst))}`);
const gemJob = jobIdOf(geminiFirst);
assert.ok(gemJob, "Gemini는 20초 안에 안 끝나 작업 번호를 돌려줘야 함");

console.log(`■ 질문 첫 응답 (${since()})\n${indent(textOf(askFirst))}`);
const askJob = jobIdOf(askFirst);
let askFinal = askFirst;
if (askJob) {
  askFinal = await call("get_job", { job_id: askJob, wait_sec: 200 });
  console.log(`■ 질문 get_job (${since()})\n${indent(textOf(askFinal))}`);
}
const askText = textOf(askFinal);
assert.match(askText, /■ GPT \(Codex\)[\s\S]*■ Gemini \(Antigravity\)/);
assert.doesNotMatch(askText, /\[실패\]/);
const record = askText.match(/기록: (.+\.md)/)[1].trim();
assert.ok(!(await call("save_ai_report", { record_path: record, report: "두 답 모두 간결성을 첫째로 꼽음." })).isError);
assert.match(fs.readFileSync(record, "utf8"), /결과 반환: .*요청부터[\s\S]*실제 \d\d:\d\d:\d\d → [\s\S]*## Claude 비교 보고서/);

let gemini = await call("get_job", { job_id: gemJob, wait_sec: 300 });
while (jobIdOf(gemini) && textOf(gemini).includes("진행 중")) gemini = await call("get_job", { job_id: gemJob, wait_sec: 300 });
console.log(`■ Gemini get_job (${since()})\n${indent(textOf(gemini))}`);
assert.ok(!gemini.isError, "Gemini 생성 실패");
assert.ok(fs.existsSync(path.join(bridgeRoot, "이미지", "Gemini", "live_gemini.png")));
assert.match(fs.readFileSync(path.join(bridgeRoot, "이미지", "Gemini", "live_gemini.md"), "utf8"), /- 결과 반환: .*요청부터/);

await client.close();
console.log(`\n실전 시험 통과 (${since()}) · 결과 폴더: ${bridgeRoot}`);
