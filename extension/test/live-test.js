// 실제로 Codex를 불러 이미지 한 장을 생성하는 시험 (사용 한도를 조금 쓴다, 1~2분).
// 1) 클립보드 이미지를 참고이미지 폴더에 저장 (클립보드에 이미지가 있을 때만)
// 2) 참고이미지 폴더의 파일을 이름만으로 지정해 생성, 같은 이름 파일이 있으면 _v02로 저장되는지 확인
// 실행: node test/live-test.js <참고로 쓸 이미지 경로> [껍데기 launcher/index.js 경로]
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
const serverPath = process.argv[3] ?? path.join(root, "launcher", "index.js");
assert.ok(reference && fs.existsSync(reference), "참고로 쓸 이미지 경로를 넘겨 주세요");

const imageRoot = path.join(os.homedir(), "Pictures", "gpt-images", "_bridge-test");
const refDir = path.join(imageRoot, "참고이미지");
const outDir = path.join(imageRoot, "결과물", "live");
fs.mkdirSync(refDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

const refName = `ref_${Date.now()}${path.extname(reference)}`;
fs.copyFileSync(reference, path.join(refDir, refName));
const base = `bridge_test_${Date.now()}`;
fs.writeFileSync(path.join(outDir, `${base}.png`), "placeholder");

const client = new Client({ name: "live-test", version: "1.0.0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: {
      ...process.env,
      GPT_IMAGE_OUTPUT_ROOT: imageRoot,
      GPT_IMAGE_AUTO_UPDATE_CODEX: "false",
      GPT_IMAGE_AUTO_UPDATE: "false",
      GPT_IMAGE_UPDATES_DIR: path.join(os.tmpdir(), "gib-live-updates"),
    },
  }),
);

console.log("1) 클립보드 → 참고이미지 폴더");
const clip = await client.callTool({ name: "save_clipboard_image", arguments: { filename: "clipboard_test" } });
const clipText = clip.content.find((c) => c.type === "text").text;
console.log(clipText.split("\n").map((l) => "   " + l).join("\n"));
if (!clip.isError) {
  const img = clip.content.find((c) => c.type === "image");
  const meta = await sharp(Buffer.from(img.data, "base64")).metadata();
  assert.ok(Math.max(meta.width, meta.height) <= 1024);
  assert.ok(fs.existsSync(path.join(refDir, "clipboard_test.png")) || /clipboard_test/.test(clipText));
}

console.log("2) 참고이미지 파일 이름으로 생성 요청…");
const started = Date.now();
const res = await client.callTool(
  {
    name: "generate_gpt_image",
    arguments: {
      prompt: "참고 이미지 속 대상을 따뜻한 색연필 일러스트로, 1:1",
      filename: base,
      folder: outDir,
      reference_paths: [refName],
    },
  },
  undefined,
  { timeout: 6 * 60 * 1000 },
);
const sec = ((Date.now() - started) / 1000).toFixed(1);
await client.close();

const text = res.content.find((c) => c.type === "text")?.text ?? "";
console.log(text.split("\n").map((l) => "   " + l).join("\n"));
assert.ok(!res.isError, "도구가 오류를 돌려줌");

const image = res.content.find((c) => c.type === "image");
const meta = await sharp(Buffer.from(image.data, "base64")).metadata();
assert.equal(meta.format, "jpeg");
assert.ok(Math.max(meta.width, meta.height) <= 1024);

const png = path.join(outDir, `${base}_v02.png`);
const md = path.join(outDir, `${base}_v02.md`);
assert.ok(fs.existsSync(png), "_v02 PNG가 있어야 함");
assert.ok(fs.existsSync(md), "_v02 md가 있어야 함");
assert.equal(fs.readFileSync(path.join(outDir, `${base}.png`), "utf8"), "placeholder", "기존 파일은 그대로");
assert.match(fs.readFileSync(md, "utf8"), new RegExp(refName.replace(".", "\\.")));
assert.match(text, /gpt-image-bridge \d+\.\d+\.\d+ · Codex /);
assert.match(text, /토큰: 입력 \d+ \(캐시 \d+\), 출력 \d+/);
assert.match(fs.readFileSync(md, "utf8"), /고쳐 그리지 말 것/);
assert.ok(!fs.existsSync(path.join(outDir, `${base}_v02_2.png`)), "한 요청에 한 장만");

console.log(`\n실전 시험 통과 · 왕복 ${sec}초 · 미리보기 ${meta.width}×${meta.height}`);
console.log(`PNG: ${png}\n기록: ${md}`);
