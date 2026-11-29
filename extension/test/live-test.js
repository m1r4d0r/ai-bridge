// 실제 계정으로 하는 시험 (사용량을 조금 쓴다, 3분 안팎).
// 1) generate_image(engines: gpt+gemini, 작은 사본) 한 번 → 먼저 완성된 그림부터, 나머지는 get_job으로
// 2) 같은 순간에 ask_ai(gpt+gemini) → 답이 오는 대로 (Gemini 질문이 Gemini 이미지를 기다리지 않아야 함)
// 3) 모든 답 도착 후 save_ai_report, 기록 md의 시각
// 실행: node test/live-test.js <참고 이미지 경로> [껍데기 launcher/index.js 경로]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
const jobIdOf = (res) => textOf(res).match(/get_job \(job_id: "([^"]+)"\)/)?.[1];
const t0 = Date.now();
const since = () => `${((Date.now() - t0) / 1000).toFixed(0)}초`;
const log = (title, res) => console.log(`■ ${title} (${since()})\n${textOf(res).split("\n").map((l) => "   " + l).join("\n")}`);

/** 남은 결과를 모두 받을 때까지 get_job을 부른다. 각 응답을 기록한다. */
async function drain(first, title) {
  const rounds = [first];
  let id = jobIdOf(first);
  while (id) {
    const next = await call("get_job", { job_id: id });
    log(`${title} get_job`, next);
    rounds.push(next);
    id = jobIdOf(next);
  }
  return rounds;
}

console.log("이미지(GPT+Gemini 한 번에)와 질문(GPT+Gemini)을 같은 순간에 보냄…");
const imgPromise = call("generate_image", {
  engines: ["gpt", "gemini"],
  prompt: "참고 이미지 속 동물을 닮은 통통한 봉제 인형, 흰 배경, 1:1",
  filename: "live_both",
  reference_paths: [`ref${path.extname(reference)}`],
  icon_sizes: [64, 32],
});
const askPromise = call("ask_ai", { question: "포스터 제목을 짓는 좋은 원칙 3가지를 한 문장씩 알려 줘.", title: "포스터 제목 원칙" });

const askFirst = await askPromise;
log("질문 첫 응답", askFirst);
const askRounds = await drain(askFirst, "질문");
const askAll = askRounds.map(textOf).join("\n");
assert.match(askAll, /GPT 답 도착/);
assert.match(askAll, /Gemini 답 도착/);
assert.match(askAll, /모든 답 도착/);
assert.doesNotMatch(askAll, /\[실패\]/);
const askDoneAt = Date.now() - t0;
assert.ok(askDoneAt < 100000, `Gemini 질문이 Gemini 이미지를 기다리지 않아야 함 (모든 답까지 ${askDoneAt / 1000}초)`);
const record = askAll.match(/기록: (\S.*\.md)/)[1].trim();
assert.ok(!(await call("save_ai_report", { record_path: record, report: "두 답 모두 간결성을 첫째로 꼽음." })).isError);
assert.match(fs.readFileSync(record, "utf8"), /결과 반환: .*요청부터[\s\S]*## Claude 비교 보고서/);

const imgFirst = await imgPromise;
log("이미지 첫 응답", imgFirst);
const firstImages = imgFirst.content.filter((c) => c.type === "image").length;
assert.ok(firstImages >= 3, "첫 응답에 먼저 완성된 그림 1장 + 작은 사본 2장");
assert.match(textOf(imgFirst), /그림 도착/);
const imgRounds = await drain(imgFirst, "이미지");
const imgAll = imgRounds.map(textOf).join("\n");
assert.match(imgAll, /GPT 그림 도착/);
assert.match(imgAll, /Gemini 그림 도착/);
assert.match(imgAll, /모든 그림 도착/);
for (const folder of ["GPT", "Gemini"]) {
  const dir = path.join(bridgeRoot, "이미지", folder);
  for (const f of ["live_both.png", "live_both_64px.png", "live_both_32px.png", "live_both.md"]) assert.ok(fs.existsSync(path.join(dir, f)), `${folder}\\${f}`);
  assert.match(fs.readFileSync(path.join(dir, "live_both.md"), "utf8"), /- 결과 반환: .*요청부터/);
}

await client.close();
console.log(`\n실전 시험 통과 (${since()}) · 모든 답 ${(askDoneAt / 1000).toFixed(0)}초 · 결과 폴더: ${bridgeRoot}`);
