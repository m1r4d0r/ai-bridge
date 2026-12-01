// 엔진을 쓰기 전에 먼저 보는 것: 설치돼 있는가.
// 없으면 일을 시작하지 않고(실패한 뒤에 알리지 않고), 사용자에게 설치할지 한 문장으로 물어보라는 안내를 돌려준다.
import { ENGINES } from "../engines/index.js";

const NAME = { gpt: "GPT", gemini: "Gemini" };
const SIZE = { gpt: "약 190MB", gemini: "약 240MB" };
// "GPT로 그리려면" / "GPT에게 물어보려면" (GPT·Gemini 모두 받침 없이 읽혀 "로"가 맞다)
const PHRASE = { image: ["로", "그리려면"], ask: ["에게", "물어보려면"] };

const isInstalled = (id) => Boolean(ENGINES[id].find());
const and = (ids) => ids.map((id) => NAME[id]).join("와 ");

/** 사용자에게 그대로 물어볼 한 문장. ids: 이번에 쓰려던 엔진 모두, missing: 그중 설치 안 된 엔진. */
export function installSentence(kind, ids, missing) {
  const ready = ids.filter((id) => !missing.includes(id));
  const [particle, verb] = PHRASE[kind];
  const size =
    missing.length === 1
      ? `${SIZE[missing[0]]}, 1~3분`
      : `${missing.map((id) => `${NAME[id]} ${SIZE[id]}`).join(", ")}, 몇 분 걸려요`;
  const what = missing.length === 1 ? "엔진을" : "두 엔진을";
  const base = `${and(missing)}${particle}${ready.length ? "도" : ""} ${verb} ${what} 먼저 설치해야 해요 (${size}). 설치할까요?`;
  return ready.length ? `${base} (설치 없이 ${and(ready)}만 쓸 수도 있어요.)` : base;
}

/**
 * 쓰려는 엔진이 모두 설치돼 있으면 null. 아니면 Claude에게 줄 안내 글.
 * installed는 시험용 (엔진 id → 설치 여부).
 */
export function installNotice(kind, ids, installed = isInstalled) {
  const missing = ids.filter((id) => !installed(id));
  if (!missing.length) return null;
  const labels = missing.map((id) => ENGINES[id].label).join(", ");
  return [
    `[설치 필요] 이 PC에는 ${labels} 엔진이 아직 설치되어 있지 않아 시작하지 않았습니다.`,
    "사용자에게 아래 한 문장으로만 물어보세요. 다른 PC에 설치돼 있을 것이라는 추측이나 다른 방법 나열, 프롬프트 설명은 덧붙이지 않습니다.",
    `"${installSentence(kind, ids, missing)}"`,
    "사용자가 좋다고 하면:",
    ...missing.map((id, i) => `${i + 1}. ai_setup (engine: ${id}, action: install)`),
    `${missing.length + 1}. 설치 결과에 로그인이 필요하다고 나오면 ai_setup (action: login) — 사용자는 열린 브라우저에서 로그인만 하면 됩니다`,
    `${missing.length + 2}. 같은 요청을 그대로 다시 실행`,
  ].join("\n");
}
