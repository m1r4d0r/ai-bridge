// 엔진별 계정(로그인) 관리.
// GPT(Codex): 계정마다 로그인 폴더(CODEX_HOME). "기본"은 ~/.codex(또는 CODEX_HOME 환경 변수), 나머지는 ~/.ai-bridge/profiles/gpt/<이름>.
// Gemini(Antigravity): 로그인은 운영체제 로그인 보관함의 gemini:antigravity 하나뿐이라, 계정마다 ai-bridge:antigravity:<이름>에 보관해 두고
//   다른 계정이 필요할 때 지금 값을 보관하고 그 계정 값을 바꿔 넣는다 (engines/credstore.js). 값은 화면·기록에 내보내지 않는다.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "./config.js";
import { credCopy, credDelete, credExistsFast, credList, credSwap } from "./engines/credstore.js";
import { EngineError } from "./engines/common.js";
import { engineState, writeEngineState } from "./state.js";

export const DEFAULT_ACCOUNT = "기본";
export const GEMINI_MAIN = "gemini:antigravity";
export const GEMINI_PREFIX = "ai-bridge:antigravity:";

/** 계정 이름 확인: 비면 기본 계정. 파일·항목 이름에 쓸 수 없는 글자는 거절. */
export function accountName(name) {
  const n = String(name ?? "").trim();
  if (!n) return null;
  if (n.length > 30 || /[<>:"/\\|?*\x00-\x1f]/.test(n) || /^\.+$/.test(n)) {
    throw new Error(`계정 이름으로 쓸 수 없습니다: "${n}" (30자 이하, \\ / : * ? " < > | 제외)`);
  }
  return n;
}

/** 엔진의 기본 계정 (ai_setup use_account로 바꾼 것, 없으면 "기본"). */
export function defaultAccount(engineId) {
  return engineState(engineId).defaultAccount ?? DEFAULT_ACCOUNT;
}

export function setDefaultAccount(engineId, name) {
  writeEngineState(engineId, { defaultAccount: name });
}

/** 이번 실행에 쓸 계정: 지정한 것, 없으면 기본 계정. */
export function pickAccount(engineId, name) {
  return accountName(name) ?? defaultAccount(engineId);
}

// ── GPT (Codex) ───────────────────────────────────────────────

const gptProfilesDir = () => path.join(config.dataDir, "profiles", "gpt");

/** 계정의 Codex 로그인 폴더. */
export function gptHome(name) {
  if (name === DEFAULT_ACCOUNT) return process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  return path.join(gptProfilesDir(), name);
}

export function gptAccounts() {
  let names = [];
  try {
    names = fs.readdirSync(gptProfilesDir(), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {}
  return [DEFAULT_ACCOUNT, ...names.filter((n) => n !== DEFAULT_ACCOUNT)];
}

/** 이미 있는 GPT 계정이어야 실행할 수 있다. */
export function requireGptAccount(name) {
  if (name !== DEFAULT_ACCOUNT && !fs.existsSync(gptHome(name))) {
    throw new EngineError("not_logged_in", `GPT 계정 "${name}"이 없습니다. ai_setup (engine: gpt, action: login, account: "${name}")으로 추가하세요.`);
  }
  return gptHome(name);
}

// ── Gemini (Antigravity) ──────────────────────────────────────

const geminiCurrent = () => engineState("gemini").current ?? DEFAULT_ACCOUNT;
const mainExists = () => credExistsFast(GEMINI_MAIN);

/**
 * 브리지가 직접 로그인시킨 계정인지. 로그인이 끝날 때 plans에 이름이 남는다 (2.1 이전 판은 plan 하나).
 * gemini:antigravity 항목은 Antigravity 앱 등과 같이 쓰므로, 항목이 있다는 것만으로는 이 계정이라고 믿지 않는다.
 * 실행 중 로그인 화면으로 빠진 계정(needsLogin)도 다시 로그인할 때까지 믿지 않는다.
 */
function madeByBridge(name) {
  const st = engineState("gemini");
  if ((st.needsLogin ?? []).includes(name)) return false;
  return Object.hasOwn(st.plans ?? {}, name) || (name === DEFAULT_ACCOUNT && Object.hasOwn(st, "plan"));
}

/**
 * 보관된 Gemini 계정들과 지금 들어가 있는 계정.
 * foreign: 로그인 항목은 있지만 브리지가 만든 것이 아님 (Antigravity 앱의 로그인이 남아 있는 새 설치 등).
 */
export async function geminiAccounts() {
  const st = engineState("gemini");
  const stale = st.needsLogin ?? [];
  const saved = (await credList(GEMINI_PREFIX)).map((t) => t.slice(GEMINI_PREFIX.length)).filter((n) => !stale.includes(n));
  const current = geminiCurrent();
  const present = await mainExists();
  const active = present && madeByBridge(current);
  const names = [...new Set([...(active ? [current] : []), ...saved])];
  return { names, current: active ? current : null, foreign: present && !active, stale, plans: st.plans ?? {} };
}

const notLoggedIn = (name) =>
  new EngineError(
    "not_logged_in",
    name === DEFAULT_ACCOUNT
      ? "Gemini는 아직 AI 브리지로 로그인하지 않았습니다. ai_setup (engine: gemini, action: login)으로 로그인하세요."
      : `Gemini 계정 "${name}"이 없습니다. ai_setup (engine: gemini, action: login, account: "${name}")으로 추가하세요.`,
  );

/**
 * name 계정을 들어가 있게 한다.
 * 이미 그 계정이면 빠른 확인 한 번으로 끝. 바꿔야 하면 지금 로그인을 그 계정 보관본에 저장하고
 * name의 보관본을 넣는다 (Windows는 PowerShell 한 번). 보관은 바꿀 때만 하면 충분하다.
 * 브리지가 만들지 않은 로그인은 보관하지 않고, name의 보관본이 없으면 그 로그인으로 실행하지 않는다.
 */
async function geminiActivate(name) {
  if ((engineState("gemini").needsLogin ?? []).includes(name)) throw notLoggedIn(name);
  const current = geminiCurrent();
  const active = (await mainExists()) && madeByBridge(current);
  if (active && current === name) return;
  try {
    if (active) await credSwap(GEMINI_MAIN, GEMINI_PREFIX + current, GEMINI_PREFIX + name);
    else await credCopy(GEMINI_PREFIX + name, GEMINI_MAIN);
  } catch (err) {
    if (/missing/.test(err.message)) throw notLoggedIn(name);
    throw err;
  }
  writeEngineState("gemini", { current: name });
}

/**
 * name 계정으로 바로 실행할 수 있는지 가볍게 본다 (실행 전 점검용. 보관함의 값은 읽지 않는다).
 * geminiActivate가 성공할 조건과 같다: 지금 들어가 있는 계정이거나, 그 계정의 보관본이 있거나.
 */
export async function geminiReady(name) {
  if ((engineState("gemini").needsLogin ?? []).includes(name)) return false;
  if ((await mainExists()) && madeByBridge(geminiCurrent()) && geminiCurrent() === name) return true;
  return credExistsFast(GEMINI_PREFIX + name);
}

/** 실행 중 로그인 화면으로 빠진 계정: 다시 로그인할 때까지 쓰지 않는다. */
export function geminiMarkNeedsLogin(name) {
  const list = engineState("gemini").needsLogin ?? [];
  if (!list.includes(name)) writeEngineState("gemini", { needsLogin: [...list, name] });
}

// 계정 문지기: Gemini 로그인 자리는 하나라, 같은 계정 작업은 동시에 돌고
// 다른 계정 작업은 지금 계정의 작업이 모두 끝난 뒤 계정을 바꿔서 시작한다.
const gate = { account: null, users: 0, ready: null, waiters: [] };

/** account 계정으로 Gemini를 쓸 차례를 받는다. 다 쓰면 반드시 releaseGemini(). */
export async function acquireGemini(account) {
  for (;;) {
    if (gate.users === 0) {
      gate.users = 1;
      gate.account = account;
      gate.ready = geminiActivate(account);
      try {
        await gate.ready;
      } catch (err) {
        releaseGemini();
        throw err;
      }
      return;
    }
    if (gate.account === account) {
      gate.users += 1;
      try {
        await gate.ready;
      } catch (err) {
        releaseGemini();
        throw err;
      }
      return;
    }
    await new Promise((resolve) => gate.waiters.push(resolve));
  }
}

export function releaseGemini() {
  gate.users -= 1;
  if (gate.users === 0) gate.waiters.splice(0).forEach((resolve) => resolve());
}

// 브리지가 만들지 않은 로그인(Antigravity 앱 등)을 로그인하는 동안 잠시 맡겨 두는 자리. 계정 목록에는 나오지 않는다.
const GEMINI_ASIDE = "ai-bridge-aside:antigravity";

/**
 * 로그인을 위해 지금 로그인 항목을 비운다. 이미 있는 계정을 다시 로그인할 때도 같다.
 * 브리지가 만든 로그인은 그 계정 보관본에, 아닌 것은 맡김 자리에 옮겨 둔다.
 * 반환: 실패했을 때 되돌릴 정보 { account } 또는 { aside: true }, 비어 있었으면 null.
 */
export async function geminiPrepareLogin() {
  if (!(await mainExists())) return null;
  const current = geminiCurrent();
  const previous = madeByBridge(current) ? { account: current } : { aside: true };
  await credCopy(GEMINI_MAIN, previous.account ? GEMINI_PREFIX + current : GEMINI_ASIDE);
  await credDelete(GEMINI_MAIN);
  return previous;
}

/** 새 로그인이 끝나면 name 계정으로 보관하고 요금제를 기록. */
export async function geminiFinishLogin(name, plan) {
  await credCopy(GEMINI_MAIN, GEMINI_PREFIX + name);
  await credDelete(GEMINI_ASIDE).catch(() => {});
  const st = engineState("gemini");
  const plans = { ...(st.plans ?? {}), [name]: plan ?? null };
  writeEngineState("gemini", { current: name, plans, needsLogin: (st.needsLogin ?? []).filter((n) => n !== name) });
}

/** 로그인이 실패하면 비우기 전 로그인을 다시 넣는다. */
export async function geminiRestore(previous) {
  if (!previous) return;
  if (previous.aside) {
    await credCopy(GEMINI_ASIDE, GEMINI_MAIN);
    await credDelete(GEMINI_ASIDE).catch(() => {});
    return;
  }
  await credCopy(GEMINI_PREFIX + previous.account, GEMINI_MAIN);
  writeEngineState("gemini", { current: previous.account });
}

// ── 공통 ──────────────────────────────────────────────────────

/** 계정 지우기. 기본 계정과 지금 기본값으로 쓰는 계정은 지우지 않는다. */
export async function removeAccount(engineId, name) {
  if (name === DEFAULT_ACCOUNT) throw new Error("기본 계정은 지울 수 없습니다.");
  if (defaultAccount(engineId) === name) throw new Error(`"${name}"은 지금 기본 계정입니다. 먼저 다른 계정을 기본으로 바꾸세요 (action: use_account).`);
  if (engineId === "gpt") {
    if (!fs.existsSync(gptHome(name))) throw new Error(`GPT 계정 "${name}"이 없습니다.`);
    fs.rmSync(gptHome(name), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    return;
  }
  if (geminiCurrent() === name && (await mainExists())) {
    // 들어가 있는 계정을 지우면 기본 계정으로 돌려놓는다
    await geminiActivate(defaultAccount("gemini"));
  }
  if (!(await credDelete(GEMINI_PREFIX + name))) throw new Error(`Gemini 계정 "${name}"이 없습니다.`);
  const st = engineState("gemini");
  const plans = { ...(st.plans ?? {}) };
  delete plans[name];
  writeEngineState("gemini", { plans, needsLogin: (st.needsLogin ?? []).filter((n) => n !== name) });
}

/** 계정이 있는지 (기본값으로 정하기 전 확인용). */
export async function accountExists(engineId, name) {
  if (engineId === "gpt") return name === DEFAULT_ACCOUNT || fs.existsSync(gptHome(name));
  return (await geminiAccounts()).names.includes(name);
}
