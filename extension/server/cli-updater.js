// 엔진 CLI 자동 업데이트: 하루 한 번 확인하고, 더 새 버전이면 받는다 (스스로 업데이트하는 엔진은 건너뜀).
// 생성 작업과 겹치지 않도록 그 엔진의 대기열에 넣어 실행한다.
import { config } from "./config.js";
import { ENGINES } from "./engines/index.js";
import { enqueue } from "./queue.js";
import { addNotice, engineState, writeEngineState } from "./state.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 하루가 지난 엔진만 확인을 대기열에 넣는다. */
export function scheduleCliUpdates({ force = false } = {}) {
  if (!config.autoUpdateCli && !force) return;
  for (const engine of Object.values(ENGINES)) {
    if (!engine.autoUpdates || !engine.find()) continue;
    const { lastCheck } = engineState(engine.id);
    if (!force && lastCheck && Date.now() - lastCheck < DAY_MS) continue;
    writeEngineState(engine.id, { lastCheck: Date.now() });
    enqueue(engine.id, async () => {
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
