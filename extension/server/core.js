// 기능 묶음(core)의 입구. 껍데기(launcher)가 이 파일을 불러 도구 정의를 받아 간다.
// 업데이트로 받은 새 core도 같은 모양이어야 껍데기가 그 자리에서 교체할 수 있다.
import { config } from "./config.js";
import { isIdle } from "./queue.js";
import { registerGenerateTool } from "./tools/generate.js";
import { registerReferenceTools } from "./tools/references.js";
import { registerSetupTools } from "./tools/setup.js";

/**
 * ctx: { launcherVersion, selfUpdate: { describe(): Promise<string[]>, checkNow(): Promise<string> } }
 * 반환: { version, tools: [{ name, config, handler }], isIdle() }
 */
export function createCore(ctx) {
  const tools = [];
  const collector = {
    registerTool(name, toolConfig, handler) {
      tools.push({ name, config: toolConfig, handler });
    },
  };
  registerGenerateTool(collector);
  registerReferenceTools(collector);
  registerSetupTools(collector, ctx);
  return { version: config.version, tools, isIdle };
}
