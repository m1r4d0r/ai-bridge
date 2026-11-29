// 실제 계정으로 하는 시험 (사용량을 조금 쓴다, 3~4분).
// 1) GPT·Gemini 이미지를 동시에 생성 (Gemini는 참고 이미지 포함), 같은 이름이면 _v02
// 2) ask_ai로 두 엔진에 같은 질문 → save_ai_report로 보고서 붙이기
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

console.log("1) GPT·Gemini 이미지 동시 생성…");
const started = Date.now();
const [gpt, gemini] = await Promise.all([
  call("generate_image", { engine: "gpt", prompt: "창가에서 낮잠 자는 주황 고양이, 수채화, 1:1", filename: "live_gpt" }),
  call("generate_image", { engine: "gemini", prompt: "참고 이미지 속 동물을 닮은 통통한 봉제 인형, 1:1", filename: "live_gemini", reference_paths: [`ref${path.extname(reference)}`] }),
]);
console.log(`   (둘 다 끝나는 데 ${((Date.now() - started) / 1000).toFixed(0)}초)`);
for (const [name, res, folder, file] of [
  ["GPT", gpt, "GPT", "live_gpt_v02"],
  ["Gemini", gemini, "Gemini", "live_gemini"],
]) {
  console.log(`   ■ ${name}\n${indent(textOf(res))}`);
  assert.ok(!res.isError, `${name} 생성 실패`);
  const img = res.content.find((c) => c.type === "image");
  const meta = await sharp(Buffer.from(img.data, "base64")).metadata();
  assert.ok(meta.format === "jpeg" && Math.max(meta.width, meta.height) <= 1024);
  const dir = path.join(bridgeRoot, "이미지", folder);
  const png = fs.readdirSync(dir).find((f) => f.startsWith(file) && /\.(png|jpe?g|webp)$/i.test(f));
  assert.ok(png, `${name} 결과 파일이 ${dir}에 있어야 함`);
  assert.ok(fs.existsSync(path.join(dir, `${file}.md`)), `${name} 기록 md`);
  assert.match(textOf(res), /토큰: 입력 \d+/);
  assert.match(textOf(res), /AI 브리지 \d+\.\d+\.\d+ · Codex .* · Antigravity /);
}
assert.equal(fs.readFileSync(path.join(bridgeRoot, "이미지", "GPT", "live_gpt.png"), "utf8"), "placeholder", "기존 파일은 그대로");

console.log("2) 두 AI에게 질문…");
const ask = await call("ask_ai", { question: "포스터 제목을 짓는 좋은 원칙 3가지를 한 문장씩 알려 줘.", title: "포스터 제목 원칙" });
const askText = textOf(ask);
console.log(indent(askText));
assert.ok(!ask.isError);
assert.match(askText, /■ GPT \(Codex\)[\s\S]*■ Gemini \(Antigravity\)/);
assert.doesNotMatch(askText, /\[실패\]/);
const record = askText.match(/기록: (.+\.md)/)[1].trim();
const saved = await call("save_ai_report", { record_path: record, report: "두 답 모두 간결성을 첫째로 꼽음." });
assert.ok(!saved.isError, textOf(saved));
assert.match(fs.readFileSync(record, "utf8"), /## Claude 비교 보고서\n\n두 답 모두/);

await client.close();
console.log(`\n실전 시험 통과 · 결과 폴더: ${bridgeRoot}`);
