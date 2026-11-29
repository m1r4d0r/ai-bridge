// 엔진 CLI 자동 업데이트: 하루 한 번 확인하고, 더 새 버전이면 받는다 (스스로 업데이트하는 엔진은 건너뜀).
// 그 엔진에서 도는 작업이 없을 때만 혼자(exclusive) 실행한다. 도는 중이면 다음 기회로 미룬다.
import { config } from "./config.js";
import { ENGINES } from "./engines/index.js";
import { exclusive, isIdle } from "./queue.js";
import { addNotice, engineState, writeEngineState } from "./state.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 하루가 지난 엔진만 확인한다. */
export function scheduleCliUpdates({ force = false } = {}) {
  if (!config.autoUpdateCli && !force) return;
  for (const engine of Object.values(ENGINES)) {
    if (!engine.autoUpdates || !engine.find()) continue;
    const { lastCheck } = engineState(engine.id);
    if (!force && lastCheck && Date.now() - lastCheck < DAY_MS) continue;
    if (!force && !isIdle(engine.id)) continue;
    writeEngineState(engine.id, { lastCheck: Date.now() });
    exclusive(engine.id, async () => {
      try {
        const r = await engine.update();
        writeEngineState(engine.id, { latest: r.latest ?? r.to });
        if (r.from !== r.to) addNotice(`${engine.label} CLI를 ${r.from ?? "없음"} → ${r.to}(으)로 업데이트했습니다.`);
      } catch (err) {
        addNotice(`${engine.label} 업데이트 확인 실패: ${String(err.message).split("\n")[0]}`);
      }
    });
  }
}
