// 자동 업데이트 시험. 이 PC 안에 가짜 GitHub 서버를 띄워 확인한다 (인터넷·실제 릴리스 불필요).
// 1) 확인값(sha256)이 틀린 파일은 거절 + 직접 받을 곳 알림  2) 껍데기와 약속 번호가 다른 core는 재설치 안내
// 3) 정상 새 버전은 그 자리에서 교체 + 도구 목록 변경 알림  4) 다시 시작해도 새 버전 유지
// 5) 받을 버전을 고정하면 그 버전(설치 파일 것)을 씀
// 6) 릴리스 파일이 안 받아지면 소스 묶음에서 받음  7) 둘 다 안 되면 기록·알림을 남기고, 받을 수 있게 되면 받음
// 8) 응답하지 않는 주소가 섞여 있어도 다른 주소로 받음
// 실행: npm run test:update [껍데기 index.js 경로]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import zlib from "node:zlib";
import { httpGet } from "../launcher/net.js";
import { ZIP_TAR, renameWithRetry } from "../launcher/self-update.js";
import { unzipEntries } from "../launcher/zip.js";

// zip <base> 안의 <이름들>을 묶는다 (Linux의 GNU tar는 zip을 못 만든다)
const ZIP_PY = `import os, sys, zipfile
zf = zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED)
base = sys.argv[2]
for top in sys.argv[3:]:
    p = os.path.join(base, top)
    if os.path.isfile(p):
        zf.write(p, top)
    for root, _, files in os.walk(p):
        for f in files:
            full = os.path.join(root, f)
            zf.write(full, os.path.relpath(full, base))
zf.close()`;

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const launcherPath = process.argv[2] ?? path.join(root, "launcher", "index.js");
const bundledVersion = JSON.parse(fs.readFileSync(path.join(root, "core.json"), "utf8")).version;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gib-update-"));
const files = path.join(tmp, "files");
const archives = path.join(tmp, "archives");
fs.mkdirSync(files);
fs.mkdirSync(archives);

let passed = 0;
const ok = (name) => {
  passed += 1;
  console.log(`  통과: ${name}`);
};

function zipInto(zip, base, ...names) {
  if (ZIP_TAR) execFileSync(ZIP_TAR, ["-a", "-c", "-f", zip, "-C", base, ...names]);
  else execFileSync("python3", ["-c", ZIP_PY, zip, base, ...names]);
}

/** 지금 소스의 server/로 버전·약속 번호만 바꾼 core 폴더를 만든다. */
function coreDir(version, runtime) {
  const dir = path.join(tmp, `core-${version}`);
  fs.cpSync(path.join(root, "server"), path.join(dir, "server"), { recursive: true });
  fs.writeFileSync(path.join(dir, "core.json"), JSON.stringify({ version, runtime }));
  return dir;
}

/** 릴리스 파일(core zip과 .sha256)을 만든다. */
function makeCore(version, runtime, { breakSha = false } = {}) {
  const name = `ai-bridge-core-${version}.zip`;
  const zip = path.join(files, name);
  zipInto(zip, coreDir(version, runtime), "core.json", "server");
  const sha = breakSha ? "0".repeat(64) : crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
  fs.writeFileSync(`${zip}.sha256`, `${sha}  ${name}\n`);
}

/** 이름이 UTF-8인 zip을 직접 쓴다 (영어 Windows의 tar.exe는 한글 이름에서 죽어서 시험 자료를 만들지 못한다). */
function writeZip(zipPath, entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const packed = zlib.deflateRawSync(data);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); // 푸는 데 필요한 버전
    head.writeUInt16LE(0x0800, 2); // 이름이 UTF-8
    head.writeUInt16LE(8, 4); // deflate
    head.writeUInt32LE(0x00210000, 6); // 시각·날짜 (1980-01-01)
    head.writeUInt32LE(zlib.crc32(data) >>> 0, 10);
    head.writeUInt32LE(packed.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(nameBuf.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), head, nameBuf, packed]);
    const tail = Buffer.alloc(14); // 설명 길이·디스크·속성(모두 0) + 파일 내용 위치
    tail.writeUInt32LE(offset, 10);
    centrals.push(Buffer.concat([Buffer.from([0x50, 0x4b, 0x01, 0x02, 20, 0]), head, tail, nameBuf]));
    locals.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  fs.writeFileSync(zipPath, Buffer.concat([...locals, central, end]));
}

/** GitHub가 주는 소스 묶음처럼 "<저장소>-<버전>/extension/…" 꼴의 zip을 만든다 (릴리스 파일은 없음). */
function makeArchive(version, runtime) {
  const top = `repo-${version}`;
  const dir = coreDir(version, runtime);
  const entries = [
    { name: `${top}/README.md`, data: Buffer.from("# test\n") },
    { name: `${top}/docs/한글 문서.md`, data: Buffer.from("# 소스 묶음에 든 다른 파일\n") },
  ];
  for (const rel of fs.readdirSync(dir, { recursive: true })) {
    const full = path.join(dir, rel);
    if (fs.statSync(full).isFile()) entries.push({ name: `${top}/extension/${rel.split(path.sep).join("/")}`, data: fs.readFileSync(full) });
  }
  writeZip(path.join(archives, `${version}.zip`), entries);
}

makeCore("9.9.7", 2, { breakSha: true });
makeCore("9.9.8", 3);
makeCore("9.9.9", 2);
makeArchive("9.9.10", 2);

let latest = "9.9.7";
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url);
  if (url === "/test/repo/releases/latest") {
    res.writeHead(302, { Location: `/test/repo/releases/tag/v${latest}` });
    return res.end();
  }
  if (url.startsWith("/test/repo/releases/tag/")) return res.end("release page");
  let file = null;
  let m = /^\/test\/repo\/releases\/download\/v[^/]+\/([^/]+)$/.exec(url);
  if (m) file = path.join(files, m[1]);
  m = /^\/archive\/test\/repo\/zip\/refs\/tags\/v([^/]+)$/.exec(url);
  if (m) file = path.join(archives, `${m[1]}.zip`);
  if (file && fs.existsSync(file)) return res.end(fs.readFileSync(file));
  res.statusCode = 404;
  res.end("not found");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const updatesDir = path.join(tmp, "updates");
const readState = () => JSON.parse(fs.readFileSync(path.join(updatesDir, "state.json"), "utf8"));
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
        AI_BRIDGE_UPDATE_WEB: `http://127.0.0.1:${port}`,
        AI_BRIDGE_UPDATE_ARCHIVE: `http://127.0.0.1:${port}/archive`,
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
let first = await callText(client, "ai_status");
assert.equal(first.match(/기능 버전: (\S+)/)[1], bundledVersion);
assert.match(first, /새 버전 9\.9\.7이\(가\) 있지만 자동으로 받지 못했습니다/, "시작할 때 못 받은 새 버전은 다음 응답에 알림으로 붙어야 함");
assert.match(first, /https:\/\/github\.com\/test\/repo\/releases\/tag\/v9\.9\.7/, "알림에 직접 받을 곳이 있어야 함");
assert.doesNotMatch(await callText(client, "list_reference_images"), /자동으로 받지 못했습니다/, "같은 알림은 한 번만");

let msg = await callText(client, "ai_setup", { action: "check_update" });
assert.match(msg, /확인값이 맞지 않아/);
assert.equal(await featureVersion(client), bundledVersion);
assert.equal(readState().failure.stage, "verify");
ok("확인값이 틀린 파일은 적용하지 않고, 직접 받을 곳을 알림으로 한 번 보여 줌");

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
assert.doesNotMatch(status, /업데이트 문제/, "성공하면 지난 실패 기록은 지워져야 함");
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

// 릴리스 파일 서버가 막힌 곳: 9.9.10은 릴리스 파일이 없고(404) 소스 묶음만 있다
client = await connect();
await sleep(1000);
assert.equal(await featureVersion(client), "9.9.9");
latest = "9.9.10";
msg = await callText(client, "ai_setup", { action: "check_update" });
assert.match(msg, /9\.9\.9 → 9\.9\.10/);
assert.equal(await featureVersion(client), "9.9.10");
assert.deepEqual(
  fs.readdirSync(updatesDir).sort(),
  ["9.9.10", "state.json"],
  "받는 데 쓴 임시 파일·폴더와 옛 버전 폴더는 남지 않아야 함",
);
ok("릴리스 파일이 안 받아지면 소스 묶음에서 꺼내 적용 (한글 이름 파일이 든 묶음)");

// 어느 길로도 못 받는 새 버전: 기록을 남기고, 확인한 것으로 치지 않는다
const checkedAt = readState().lastCheck;
latest = "9.9.11";
msg = await callText(client, "ai_setup", { action: "check_update" });
assert.match(msg, /새 버전 9\.9\.11이\(가\) 있지만 자동으로 받지 못했습니다/);
assert.match(msg, /releases\/tag\/v9\.9\.11/);
assert.equal(await featureVersion(client), "9.9.10");
let st = readState();
assert.equal(st.lastCheck, checkedAt, "실패한 확인은 마지막 확인 시각을 바꾸지 않아야 함 (곧 다시 시도하도록)");
assert.deepEqual([st.failure.stage, st.failure.version, st.failure.count], ["download", "9.9.11", 1]);
assert.match(await callText(client, "ai_status"), /업데이트 문제 .*연달아 1번[\s\S]*직접 받기: https:\/\/github\.com\/test\/repo\/releases\/tag\/v9\.9\.11/);
await client.close();

client = await connect();
await sleep(1500);
first = await callText(client, "ai_status");
assert.match(first, /새 버전 9\.9\.11이\(가\) 있지만 자동으로 받지 못했습니다/, "자동 확인의 실패는 알림으로 보여야 함");
assert.doesNotMatch(await callText(client, "ai_status"), /자동으로 받지 못했습니다/);
assert.equal(readState().failure.count, 2);
makeCore("9.9.11", 2); // 이제 받을 수 있게 됨
msg = await callText(client, "ai_setup", { action: "check_update" });
assert.match(msg, /9\.9\.10 → 9\.9\.11/);
assert.equal(readState().failure, null);
ok("둘 다 못 받으면 기록·알림(릴리스 주소)을 남기고, 받을 수 있게 되면 받음");
await client.close();

// zip 직접 읽기: 이 운영체제의 도구(tar·python)가 만든 zip에서 고른 파일만 꺼내고, 원래 파일과 같은지 본다
const picked = unzipEntries(fs.readFileSync(path.join(files, "ai-bridge-core-9.9.9.zip")), (n) => n === "core.json" || n === "server/core.js");
assert.deepEqual(picked.map((e) => e.name).sort(), ["core.json", "server/core.js"]);
assert.deepEqual(picked.find((e) => e.name === "server/core.js").data, fs.readFileSync(path.join(root, "server", "core.js")));
assert.equal(JSON.parse(picked.find((e) => e.name === "core.json").data).version, "9.9.9");
const korean = unzipEntries(fs.readFileSync(path.join(archives, "9.9.10.zip")), (n) => n.endsWith(".md"));
assert.deepEqual(korean.map((e) => e.name).sort(), ["repo-9.9.10/README.md", "repo-9.9.10/docs/한글 문서.md"]);
assert.throws(() => unzipEntries(Buffer.from("zip이 아닌 것"), () => true), /zip 파일이 아닙니다/);
ok("zip 직접 읽기: 고른 파일만, 한글 이름, 깨진 파일 거절");

// 응답하지 않는 주소가 앞에 있어도 다음 주소로 받는다 (이름 하나에 주소 여럿인 서버)
const twoAddresses = async () => [
  { address: "127.0.0.2", family: 4 }, // 아무도 듣지 않는 주소
  { address: "127.0.0.1", family: 4 },
];
let res = await httpGet(`http://update.test:${port}/test/repo/releases/latest`, {
  method: "HEAD",
  resolve: twoAddresses,
  connectTimeoutMs: 1500,
});
assert.equal(res.status, 200);
assert.match(res.url, /\/releases\/tag\/v9\.9\.11$/);
res = await httpGet(`http://update.test:${port}/test/repo/releases/download/v9.9.11/ai-bridge-core-9.9.11.zip.sha256`, {
  resolve: twoAddresses,
  connectTimeoutMs: 1500,
});
assert.match(res.body.toString("utf8"), /^[0-9a-f]{64} {2}ai-bridge-core-9\.9\.11\.zip/);

// 연결은 되는데 아무 답도 없는 서버(학교망에서 본 모양): 기다리다 끝내고, 시도한 주소를 알려 준다
const sockets = [];
const silent = net.createServer((s) => sockets.push(s));
await new Promise((r) => silent.listen(0, "127.0.0.1", r));
await assert.rejects(
  httpGet(`http://127.0.0.1:${silent.address().port}/x`, { connectTimeoutMs: 700 }),
  (err) => /연결하지 못했습니다/.test(err.message) && err.tried.join() === "127.0.0.1",
);
for (const s of sockets) s.destroy();
silent.close();
ok("응답 없는 주소는 건너뛰고 다음 주소로 받음, 모두 안 되면 시도한 주소를 알려 줌");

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
