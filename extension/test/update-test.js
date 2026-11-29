// 자동 업데이트 시험. 이 PC 안에 가짜 GitHub 릴리스 서버를 띄워 확인한다 (인터넷·실제 릴리스 불필요).
// 1) 확인값(sha256)이 틀린 파일은 거절  2) 껍데기와 약속 번호가 다른 core는 재설치 안내
// 3) 정상 새 버전은 그 자리에서 교체 + 도구 목록 변경 알림  4) 다시 시작해도 새 버전 유지
// 5) 받을 버전을 고정하면 그 버전(설치 파일 것)을 씀
// 실행: npm run test:update [껍데기 index.js 경로]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { ZIP_TAR, renameWithRetry } from "../launcher/self-update.js";

const ZIP_PY = `import os, sys, zipfile
zf = zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED)
for top in ("core.json", "server"):
    p = os.path.join(sys.argv[2], top)
    if os.path.isfile(p):
        zf.write(p, top)
    for root, _, files in os.walk(p):
        for f in files:
            full = os.path.join(root, f)
            zf.write(full, os.path.relpath(full, sys.argv[2]))
zf.close()`;

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const launcherPath = process.argv[2] ?? path.join(root, "launcher", "index.js");
const bundledVersion = JSON.parse(fs.readFileSync(path.join(root, "core.json"), "utf8")).version;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gib-update-"));
const files = path.join(tmp, "files");
fs.mkdirSync(files);

let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`  통과: ${name}`);
};

/** 지금 소스의 server/로 버전·약속 번호만 바꾼 core zip을 만든다. */
function makeCore(version, runtime, { breakSha = false } = {}) {
  const dir = path.join(tmp, `core-${version}`);
  fs.cpSync(path.join(root, "server"), path.join(dir, "server"), { recursive: true });
  fs.writeFileSync(path.join(dir, "core.json"), JSON.stringify({ version, runtime }));
  const name = `ai-bridge-core-${version}.zip`;
  const zip = path.join(files, name);
  if (ZIP_TAR) execFileSync(ZIP_TAR, ["-a", "-c", "-f", zip, "-C", dir, "core.json", "server"]);
  else execFileSync("python3", ["-c", ZIP_PY, zip, dir]); // Linux의 GNU tar는 zip을 못 만든다
  const sha = breakSha ? "0".repeat(64) : crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
  fs.writeFileSync(`${zip}.sha256`, `${sha}  ${name}\n`);
}
makeCore("9.9.7", 2, { breakSha: true });
makeCore("9.9.8", 3);
makeCore("9.9.9", 2);

let latest = "9.9.7";
const server = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${server.address().port}`;
  if (req.url === "/repos/test/repo/releases/latest") {
    const name = `ai-bridge-core-${latest}.zip`;
    res.setHeader("Content-Type", "application/json");
    return res.end(
      JSON.stringify({
        tag_name: `v${latest}`,
        html_url: `https://example.test/releases/v${latest}`,
        assets: [name, `${name}.sha256`].map((n) => ({ name: n, browser_download_url: `${base}/files/${n}` })),
      }),
    );
  }
  const file = path.join(files, decodeURIComponent(req.url.replace(/^\/files\//, "")));
  if (req.url.startsWith("/files/") && fs.existsSync(file)) return res.end(fs.readFileSync(file));
  res.statusCode = 404;
  res.end("not found");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

const updatesDir = path.join(tmp, "updates");
async function connect(extraEnv = {}) {
  const client = new Client({ name: "update-test", version: "1.0.0" });
  client.listChangedCount = 0;
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    client.listChangedCount += 1;
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [launcherPath],
      env: {
        ...process.env,
        AI_BRIDGE_UPDATE_API: `http://127.0.0.1:${server.address().port}`,
        AI_BRIDGE_UPDATE_REPO: "test/repo",
        AI_BRIDGE_UPDATES_DIR: updatesDir,
        AI_BRIDGE_ROOT: path.join(tmp, "AI 브리지"),
        AI_BRIDGE_AUTO_UPDATE_CLI: "false",
        AI_BRIDGE_DATA_DIR: path.join(tmp, "data"),
        AI_BRIDGE_AUTO_UPDATE: "true",
        ...extraEnv,
      },
      stderr: "ignore",
    }),
  );
  return client;
}
const callText = async (client, name, args = {}) =>
  (await client.callTool({ name, arguments: args })).content.map((c) => c.text ?? "").join("\n");
const featureVersion = async (client) =>
  (await callText(client, "ai_status")).match(/기능 버전: (\S+)/)[1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let client = await connect();
await sleep(1500); // 시작할 때 자동 확인이 끝나기를 기다림
assert.equal(await featureVersion(client), bundledVersion);

let msg = await callText(client, "ai_setup", { action: "check_update" });
assert.match(msg, /확인값이 맞지 않아/);
assert.equal(await featureVersion(client), bundledVersion);
ok("확인값이 틀린 파일은 적용하지 않음");

latest = "9.9.8";
msg = await callText(client, "ai_setup", { action: "check_update" });
assert.match(msg, /새로 설치해야/);
assert.equal(await featureVersion(client), bundledVersion);
ok("약속 번호(runtime)가 다른 core는 재설치 안내만");

latest = "9.9.9";
const before = client.listChangedCount;
msg = await callText(client, "ai_setup", { action: "check_update" });
assert.match(msg, new RegExp(`${bundledVersion} → 9\\.9\\.9`));
assert.equal(await featureVersion(client), "9.9.9");
const status = await callText(client, "ai_status");
assert.match(status, /지금 쓰는 기능: 9\.9\.9 \(GitHub에서 받은 업데이트\)/);
await sleep(300);
assert.ok(client.listChangedCount > before, "도구 목록 변경 알림이 와야 함");
assert.equal((await client.listTools()).tools.length, 8);
assert.match(await callText(client, "ai_setup", { action: "check_update" }), /최신 상태/);
ok("새 버전 9.9.9를 받자마자 교체, 도구 목록 변경 알림, 도구 8개 유지");
await client.close();

client = await connect();
assert.equal(await featureVersion(client), "9.9.9");
ok("다시 시작해도 받아 둔 9.9.9로 시작");
await client.close();

client = await connect({ AI_BRIDGE_UPDATE_VERSION: bundledVersion });
assert.equal(await featureVersion(client), bundledVersion);
assert.match(await callText(client, "ai_status"), new RegExp(`받을 버전: ${bundledVersion.replace(/\./g, "\\.")} 고정`));
ok(`받을 버전을 ${bundledVersion}으로 고정하면 설치 파일의 기능을 씀`);
await client.close();

// 잠긴 폴더: 안의 파일이 열려 있는 동안(Windows에서는 이름 바꾸기 실패) 기다렸다가 풀리면 바꾼다
const lockedDir = path.join(tmp, "locked.tmp");
fs.mkdirSync(lockedDir);
const fd = fs.openSync(path.join(lockedDir, "a.txt"), "w");
setTimeout(() => fs.closeSync(fd), 1200);
await renameWithRetry(lockedDir, path.join(tmp, "locked"));
assert.ok(fs.existsSync(path.join(tmp, "locked", "a.txt")));
ok("잠깐 잠긴 폴더는 풀릴 때까지 기다렸다가 이름을 바꿈");

server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n업데이트 시험 ${passed}개 모두 통과`);
