// 작업 번호: 오래 걸리는 생성·질문을 번호로 붙잡아 두고, 정해진 시간까지만 기다렸다가 안 끝나면 번호를 돌려준다.
// Claude 쪽 도구 대기 한도(환경에 따라 약 140초)보다 먼저 응답해서, 끊기지 않고 get_job으로 받아 가게 한다.
// 작업은 이 서버 프로세스 메모리에만 있다. Claude를 다시 시작하면 번호는 사라지지만 결과 파일은 폴더에 남는다.
// 껍데기가 새 core로 교체해도 받아 가지 않은 작업이 남도록 프로세스 전체에서 하나를 같이 쓴다.
const jobs = (globalThis.__aiBridgeJobs ??= new Map());
let seq = 0;
const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_JOBS = 100;

/**
 * 작업을 시작한다. run(job)이 돌려주는 Promise가 끝나면 상태가 done/failed로 바뀐다.
 * job.partial에는 실행 중에 먼저 나온 결과를 넣을 수 있다 (예: 먼저 끝난 엔진의 답).
 */
export function startJob(type, label, run) {
  const id = `${type}-${Date.now().toString(36)}${(++seq).toString(36)}`;
  const job = { id, type, label, requestedAt: new Date(), status: "running", result: null, error: null, partial: {}, returned: false };
  job.promise = Promise.resolve()
    .then(() => run(job))
    .then(
      (r) => {
        job.status = "done";
        job.result = r;
        job.finishedAt = new Date();
        return r;
      },
      (err) => {
        job.status = "failed";
        job.error = err;
        job.finishedAt = new Date();
        throw err;
      },
    );
  job.promise.catch(() => {});
  jobs.set(id, job);
  prune();
  return job;
}

/** 최대 ms까지 기다린다. 끝났으면 true. */
export async function waitFor(job, ms) {
  if (job.status !== "running") return true;
  if (ms > 0) {
    let timer;
    await Promise.race([job.promise.catch(() => {}), new Promise((r) => (timer = setTimeout(r, ms)))]);
    clearTimeout(timer);
  }
  return job.status !== "running";
}

export function getJob(id) {
  return jobs.get(String(id ?? "").trim());
}

export function elapsedSec(job) {
  return Math.round(((job.finishedAt ?? new Date()) - job.requestedAt) / 1000);
}

function prune() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (jobs.size <= MAX_JOBS && now - job.requestedAt.getTime() < KEEP_MS) break;
    if (job.status !== "running") jobs.delete(id);
  }
}
