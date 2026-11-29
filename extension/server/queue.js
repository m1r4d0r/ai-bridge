// 엔진별 실행 세기. 생성·질문은 기다리지 않고 바로 시작한다 (여러 개를 동시에).
// 설치·업데이트·로그인·계정 삭제처럼 혼자 해야 하는 일(exclusive)만, 돌던 작업이 끝나길 기다렸다가 하고
// 그동안 들어온 새 작업은 그 일이 끝난 뒤에 시작한다.
const states = new Map();

function stateOf(key) {
  if (!states.has(key)) states.set(key, { running: 0, exclusive: null, idleWaiters: [] });
  return states.get(key);
}

/** task를 바로 실행하고 끝날 때까지 센다 (혼자 하는 일이 진행 중이면 그 뒤에 시작). */
export async function track(key, task) {
  const st = stateOf(key);
  while (st.exclusive) await st.exclusive.catch(() => {});
  st.running += 1;
  try {
    return await task();
  } finally {
    st.running -= 1;
    if (st.running === 0) st.idleWaiters.splice(0).forEach((resolve) => resolve());
  }
}

/** 이 엔진에서 돌던 작업이 모두 끝난 뒤 task를 혼자 실행한다. */
export async function exclusive(key, task) {
  const st = stateOf(key);
  while (st.exclusive) await st.exclusive.catch(() => {});
  const run = (async () => {
    while (st.running > 0) await new Promise((resolve) => st.idleWaiters.push(resolve));
    return task();
  })();
  st.exclusive = run;
  try {
    return await run;
  } finally {
    if (st.exclusive === run) st.exclusive = null;
  }
}

/** key 엔진(생략하면 모든 엔진)에서 도는 일이 없으면 true. */
export function isIdle(key) {
  const list = key ? [stateOf(key)] : [...states.values()];
  return list.every((st) => st.running === 0 && !st.exclusive);
}
