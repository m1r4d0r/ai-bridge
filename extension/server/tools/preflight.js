// 엔진을 쓰기 전에 먼저 보는 것: 설치돼 있는가, 로그인돼 있는가.
// 준비가 안 됐으면 일을 시작하지 않고(실패한 뒤에 알리지 않고), 사용자에게 한 문장으로 물어보라는 안내를 돌려준다.
import { DEFAULT_ACCOUNT, geminiReady, pickAccount } from "../accounts.js";
import { ENGINES } from "../engines/index.js";

const NAME = { gpt: "GPT", gemini: "Gemini" };
const SIZE = { gpt: "약 190MB", gemini: "약 240MB" };
const LOGIN_WITH = { gpt: "ChatGPT", gemini: "Google" };
// "GPT로 그리려면" / "GPT에게 물어보려면" (GPT·Gemini 모두 받침 없이 읽혀 "로"가 맞다)
const PHRASE = { image: ["로", "그리려면"], ask: ["에게", "물어보려면"] };

const and = (ids) => ids.map((id) => NAME[id]).join("와 ");
const loginAccount = (id, account) => `${LOGIN_WITH[id]} 계정${account && account !== DEFAULT_ACCOUNT ? `("${account}")` : ""}`;

/**
 * 사용자에게 그대로 물어볼 한 문장.
 * ids: 이번에 쓰려던 엔진 모두. needs: 준비가 안 된 엔진만 { [id]: { need: "install" | "login", account } }.
 */
export function setupSentence(kind, ids, needs) {
  const waiting = ids.filter((id) => needs[id]);
  const ready = ids.filter((id) => !needs[id]);
  const [particle, verb] = PHRASE[kind];
  const head = `${and(waiting)}${particle}${ready.length ? "도" : ""} ${verb}`;
  const installs = waiting.filter((id) => needs[id].need === "install");
  const logins = waiting.filter((id) => needs[id].need === "login");

  if (!logins.length) {
    const size =
      installs.length === 1
        ? `${SIZE[installs[0]]}, 1~3분`
        : `${installs.map((id) => `${NAME[id]} ${SIZE[id]}`).join(", ")}, 몇 분 걸려요`;
    const base = `${head} ${installs.length === 1 ? "엔진을" : "두 엔진을"} 먼저 설치해야 해요 (${size}). 설치할까요?`;
    return ready.length ? `${base} (설치 없이 ${and(ready)}만 쓸 수도 있어요.)` : base;
  }
  if (!installs.length) {
    const accounts = logins.map((id) => loginAccount(id, needs[id].account));
    const base = `${head} ${accounts.join("과 ")}으로 ${logins.length > 1 ? "각각 " : ""}로그인해야 해요. 브라우저에 로그인 창을 열까요?`;
    return ready.length ? `${base} (로그인 없이 ${and(ready)}만 쓸 수도 있어요.)` : base;
  }
  // 하나는 설치, 하나는 로그인
  const parts = waiting.map((id) =>
    needs[id].need === "install" ? `${NAME[id]}는 엔진 설치(${SIZE[id]}, 1~3분)가` : `${NAME[id]}는 ${loginAccount(id, needs[id].account)} 로그인이`,
  );
  return `${parts.join(", ")} 먼저 필요해요. 진행할까요?`;
}

/** Claude에게 줄 안내 글: 무엇이 안 됐는지, 사용자에게 물어볼 문장, 좋다고 하면 할 순서. */
export function setupNotice(kind, ids, needs) {
  const waiting = ids.filter((id) => needs[id]);
  const kinds = new Set(waiting.map((id) => needs[id].need));
  const label = kinds.size > 1 ? "준비 필요" : kinds.has("install") ? "설치 필요" : "로그인 필요";
  const what = waiting.map((id) => `${ENGINES[id].label} ${needs[id].need === "install" ? "엔진 설치" : "로그인"}`).join(", ");
  const steps = waiting.map((id) => {
    const { need, account } = needs[id];
    if (need === "install") return `ai_setup (engine: ${id}, action: install) — 결과에 로그인까지 필요한지 나옵니다. 필요하면 그 안내대로 한 번 더 묻습니다`;
    const acc = account && account !== DEFAULT_ACCOUNT ? `, account: "${account}"` : "";
    return `ai_setup (engine: ${id}, action: login${acc}) — 브라우저에 로그인 탭이 열립니다. 사용자가 로그인을 마쳤다고 하면 다음으로`;
  });
  return [
    `[${label}] 이 PC에서 아직 안 된 것이 있어 시작하지 않았습니다: ${what}.`,
    "사용자에게 아래 한 문장으로만 물어보세요. 다른 PC에 되어 있을 것이라는 추측이나 다른 방법 나열, 프롬프트 설명은 덧붙이지 않습니다.",
    `"${setupSentence(kind, ids, needs)}"`,
    "사용자가 좋다고 하면:",
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    `${steps.length + 1}. 같은 요청을 그대로 다시 실행`,
  ].join("\n");
}

// 이번 실행에서 로그인을 확인한 엔진·계정. 한 번 확인되면 다시 묻지 않는다 (요청마다 엔진을 띄워 확인하지 않도록).
// 그 뒤에 로그인이 풀리면 엔진이 실행 중에 알려 준다.
const verified = new Set();

/** 설치·로그인·계정을 바꾼 뒤에는 다시 확인하게 한다. */
export function forgetChecks() {
  verified.clear();
}

/** 엔진 하나의 준비 상태: "ok" | "install" | "login". */
async function probe(id, account) {
  const engine = ENGINES[id];
  if (!engine.find()) return "install";
  const key = `${id}|${account}`;
  if (verified.has(key)) return "ok";
  let ready;
  if (id === "gemini") {
    ready = await geminiReady(account);
  } else {
    // 확인 자체가 이상하게 끝나면 막지 않는다. "로그인 안 됨"이 분명할 때만 묻는다.
    const st = await engine.loginStatus(account);
    ready = st.loggedIn || !/not logged in|계정 없음/i.test(st.text);
  }
  if (ready) verified.add(key);
  return ready ? "ok" : "login";
}

/**
 * 쓰려는 엔진이 모두 준비됐으면 null, 아니면 Claude에게 줄 안내 글.
 * accountOf: 엔진 id → 사용자가 말한 계정 이름(없으면 기본 계정). check는 시험용.
 */
export async function preflight(kind, ids, accountOf = () => undefined, check = probe) {
  const needs = {};
  await Promise.all(
    ids.map(async (id) => {
      const account = pickAccount(id, accountOf(id));
      const need = await check(id, account).catch(() => "ok");
      if (need !== "ok") needs[id] = { need, account };
    }),
  );
  return Object.keys(needs).length ? setupNotice(kind, ids, needs) : null;
}
