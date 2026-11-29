// 결과 메시지·기록에 붙이는 버전 한 줄: AI 브리지 기능 버전과 엔진 CLI 버전.
import { config } from "./config.js";
import { ENGINES, findInstall } from "./engines/index.js";

export async function versionLine() {
  const parts = [`AI 브리지 ${config.version}`];
  for (const engine of Object.values(ENGINES)) {
    const found = await findInstall(engine).catch(() => null);
    parts.push(`${engine.id === "gpt" ? "Codex" : "Antigravity"} ${found?.version ?? "없음"}`);
  }
  return parts.join(" · ");
}
