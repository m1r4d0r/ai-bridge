// 작업: 엔진 하나 이상에 보낸 요청을 묶은 것. 엔진마다 결과가 도착하는 대로 하나씩 돌려줄 수 있다.
// 도구는 "다음 결과가 도착할 때까지"만 기다렸다가 돌려주고, 남은 결과는 get_job으로 이어서 받는다.
// (너무 오래 걸리면 Claude 쪽 대기 한도 전에 진행 상황만 돌려준다.)
// 작업은 이 서버 프로세스 메모리에만 있다. Claude를 다시 시작하면 사라지지만 결과 파일은 폴더에 남는다.
// 껍데기가 새 core로 교체해도 받아 가지 않은 결과가 남도록 프로세스 전체에서 하나를 같이 쓴다.
const jobs = (globalThis.__aiBridgeJobs ??= new Map());
let seq = 0;
const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_JOBS = 100;

/**
 * tasks: [{ key, label, run: () => Promise<value> }] — 모두 바로 시작한다.
 * finalize(items): 모든 결과가 도착한 뒤 한 번 (예: 질문 기록 파일 쓰기). 돌려준 값은 job.final.
 */
export function startJob(type, label, tasks, finalize = async () => null) {
  const id = `${type}-${Date.now().toString(36)}${(++seq).toString(36)}`;
  const job = {
    id,
    type,
    label,
    requestedAt: new Date(),
    items: tasks.map((t) => ({ key: t.key, label: t.label, status: "running", value: null, error: null, delivered: false, finishedAt: null })),
    status: "running",
    final: null,
    finalDelivered: false,
    listeners: new Set(),
  };
  const notify = () => job.listeners.forEach((fn) => fn());
  const settled = tasks.map((t, i) =>
    Promise.resolve()
      .then(t.run)
      .then(
        (value) => Object.assign(job.items[i], { status: "done", value }),
        (error) => Object.assign(job.items[i], { status: "failed", error }),
      )
      .finally(() => {
        job.items[i].finishedAt = new Date();
        notify();
      }),
  );
  job.donePromise = Promise.all(settled)
    .then(() => finalize(job.items))
    .then(
      (final) => (job.final = final),
      (err) => (job.finalError = err),
    )
    .finally(() => {
      job.status = "done";
      job.finishedAt = new Date();
      notify();
    });
  jobs.set(id, job);
  prune();
  return job;
}

/** 아직 돌려주지 않은 새 결과(또는 마지막 정리)가 있으면 true. */
export function hasNews(job) {
  return job.items.some((it) => it.status !== "running" && !it.delivered) || (job.status === "done" && !job.finalDelivered);
}

/** 새 결과가 생기거나 ms가 지날 때까지 기다린다. 새 결과가 있으면 true. */
export function waitForNews(job, ms) {
  if (hasNews(job)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => {
      if (!hasNews(job)) return;
      cleanup();
      resolve(true);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, Math.max(0, ms));
    const cleanup = () => {
      clearTimeout(timer);
      job.listeners.delete(done);
    };
    job.listeners.add(done);
  });
}

/** 새로 도착한 결과를 꺼내 "돌려줌"으로 표시한다. allDone이면 final도 함께. */
export function takeNews(job) {
  const fresh = job.items.filter((it) => it.status !== "running" && !it.delivered);
  fresh.forEach((it) => (it.delivered = true));
  const allDone = job.status === "done";
  const giveFinal = allDone && !job.finalDelivered;
  if (giveFinal) job.finalDelivered = true;
  return { fresh, waiting: job.items.filter((it) => it.status === "running"), allDone, final: giveFinal ? job.final : null };
}

export function getJob(id) {
  return jobs.get(String(id ?? "").trim());
}

export function secondsSince(job, at = new Date()) {
  return Math.round((at - job.requestedAt) / 1000);
}

function prune() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (jobs.size <= MAX_JOBS && now - job.requestedAt.getTime() < KEEP_MS) break;
    if (job.status !== "running") jobs.delete(id);
  }
}
