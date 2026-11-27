#!/usr/bin/env node
// gpt-image-bridge 확장 프로그램 진입점(껍데기). stdio MCP 서버를 열고 기능 묶음(core)을 불러 도구로 등록한다.
// 새 core는 GitHub 릴리스에서 받아 작업이 없을 때 교체한다. 로그는 stderr로만 쓴다.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CoreHost } from "./core-host.js";
import { SelfUpdater } from "./self-update.js";

const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const launcherVersion = JSON.parse(fs.readFileSync(path.join(extRoot, "manifest.json"), "utf8")).version;

const server = new McpServer({ name: "gpt-image-bridge", version: launcherVersion });
const updater = new SelfUpdater({ extRoot });
const host = new CoreHost({ server, updater, launcherVersion });

const first = updater.initialCore();
try {
  await host.load(first.dir, first.source);
} catch (err) {
  if (first.source === "bundled") throw err;
  console.error(`[gpt-image-bridge] 받아 둔 core ${first.version}을(를) 불러오지 못해 설치 파일의 core를 씁니다:`, err);
  updater.markBad(first.version);
  updater.markActive(null);
  await host.load(updater.bundledDir, "bundled");
}

await server.connect(new StdioServerTransport());
console.error(
  `[gpt-image-bridge] 껍데기 ${launcherVersion} · 기능 ${host.core.version} (${host.source}) · 업데이트 ${updater.enabled ? updater.releasesUrl : "꺼짐"}`,
);

if (updater.isDue()) {
  host.checkAndApply().then(
    (msg) => console.error(`[gpt-image-bridge] ${msg}`),
    (err) => console.error("[gpt-image-bridge] 업데이트 확인 실패:", err.message),
  );
}
