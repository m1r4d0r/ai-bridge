// 작업을 한 번에 하나씩 들어온 순서대로 실행하는 대기열.
let tail = Promise.resolve();
let inFlight = 0;

/**
 * 앞선 작업이 모두 끝난 뒤 task를 실행한다.
 * ahead: 이 작업 앞에 실행 중이거나 기다리던 작업 수, result: task의 결과 Promise.
 */
export function enqueue(task) {
  const ahead = inFlight;
  inFlight += 1;
  const result = tail.then(() => task()).finally(() => {
    inFlight -= 1;
  });
  tail = result.catch(() => {});
  return { ahead, result };
}

/** 실행 중이거나 기다리는 작업이 없으면 true. */
export function isIdle() {
  return inFlight === 0;
}
