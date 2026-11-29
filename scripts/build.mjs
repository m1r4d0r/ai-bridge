// 확장 프로그램 소스(extension/)로 릴리스 파일을 만든다.
//   dist/release-<버전>/ai-bridge-<버전>.mcpb          처음 설치용 (껍데기 + core + 패키지)
//   dist/release-<버전>/ai-bridge-core-<버전>.zip      자동 업데이트용 core
//   dist/release-<버전>/ai-bridge-core-<버전>.zip.sha256
//   dist/release-<버전>/gpt-image-bridge-core-<버전>.zip(.sha256)  1.x 껍데기에 재설치를 안내하기 위한 같은 파일의 예전 이름
// 실행: node scripts/build.mjs
import { execFileSync, execSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MCPB_CLI = "@anthropic-ai/mcpb@2.1.2";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "extension");
const dist = path.join(root, "dist");
const stage = path.join(dist, "stage");

const read = (f) => JSON.parse(fs.readFileSync(path.join(src, f), "utf8"));
const manifest = read("manifest.json");
const versions = { manifest: manifest.version, package: read("package.json").version, core: read("core.json").version };
if (new Set(Object.values(versions)).size !== 1) {
  throw new Error(`버전 불일치: ${JSON.stringify(versions)}`);
}
const version = manifest.version;
const out = path.join(dist, `release-${version}`);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// 1) core zip: core.json + server/
const coreZip = path.join(out, `ai-bridge-core-${version}.zip`);
const windowsTar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
execFileSync(windowsTar, ["-a", "-c", "-f", coreZip, "-C", src, "core.json", "server"], { stdio: "inherit" });
const sha = crypto.createHash("sha256").update(fs.readFileSync(coreZip)).digest("hex");
fs.writeFileSync(`${coreZip}.sha256`, `${sha}  ${path.basename(coreZip)}\n`, "utf8");

// 1.x(gpt-image-bridge) 껍데기는 예전 이름으로 core를 찾는다. 같은 파일을 예전 이름으로도 두면
// 1.x가 받아 약속 번호(runtime)가 다른 것을 보고 "새로 설치해야 합니다" 안내를 띄운다.
const legacyZip = path.join(out, `gpt-image-bridge-core-${version}.zip`);
fs.copyFileSync(coreZip, legacyZip);
fs.writeFileSync(`${legacyZip}.sha256`, `${sha}  ${path.basename(legacyZip)}\n`, "utf8");

// 2) mcpb: 필요한 파일만 복사 → 실행용 패키지 설치 → 검사 → 묶기
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
for (const item of ["manifest.json", "package.json", "core.json", "icon.png", "launcher", "server"]) {
  fs.cpSync(path.join(src, item), path.join(stage, item), { recursive: true });
}
const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: "inherit" });
run("npm install --omit=dev --no-audit --no-fund --no-package-lock", stage);
run(`npx -y ${MCPB_CLI} validate manifest.json`, stage);
const mcpb = path.join(out, `ai-bridge-${version}.mcpb`);
run(`npx -y ${MCPB_CLI} pack . "${mcpb}"`, stage);
fs.rmSync(stage, { recursive: true, force: true });

const size = (f) => `${(fs.statSync(f).size / 1024 / 1024).toFixed(2)}MB`;
console.log(`\n완성: ${out}`);
console.log(`- ${path.basename(mcpb)} (${size(mcpb)})`);
console.log(`- ${path.basename(coreZip)} (${size(coreZip)}) sha256 ${sha}`);
console.log(`- ${path.basename(coreZip)}.sha256`);
