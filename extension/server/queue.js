// 엔진마다 작업을 한 번에 하나씩 들어온 순서대로 실행하는 대기열.
// 서로 다른 엔진(GPT·Gemini)은 다른 회사 계정이라 동시에 돌아도 된다.
const queues = new Map();

function queueFor(key) {
  if (!queues.has(key)) queues.set(key, { tail: Promise.resolve(), inFlight: 0 });
  return queues.get(key);
}

/**
 * key(엔진 id)의 앞선 작업이 모두 끝난 뒤 task를 실행한다.
 * ahead: 이 작업 앞에 실행 중이거나 기다리던 작업 수, result: task의 결과 Promise.
 */
export function enqueue(key, task) {
  const q = queueFor(key);
  const ahead = q.inFlight;
  q.inFlight += 1;
  const result = q.tail.then(() => task()).finally(() => {
    q.inFlight -= 1;
  });
  q.tail = result.catch(() => {});
  return { ahead, result };
}

/** 어느 엔진에도 실행 중이거나 기다리는 작업이 없으면 true. */
export function isIdle() {
  return [...queues.values()].every((q) => q.inFlight === 0);
}
