// 도구 응답 공통: 오류 응답, 알림 붙이기, 진행 알림.
import { takeNotices } from "../state.js";

const KIND_LABEL = {
  not_installed: "설치 안 됨",
  not_logged_in: "로그인 필요",
  login: "로그인 만료",
  quota: "사용 한도 초과",
  plan: "요금제에서 지원 안 함",
  timeout: "시간 초과",
  no_image: "이미지 없음",
  engine_error: "엔진 오류",
};

const KIND_HINT = {
  not_installed: '사용자에게 "엔진을 먼저 설치해야 해요. 설치할까요?"라고 짧게 묻고, 좋다고 하면 ai_setup (action: install)로 설치한 뒤 재시도하세요.',
  login: '사용자에게 "로그인이 풀렸어요. 브라우저에 로그인 창을 열까요?"라고 짧게 묻고, 좋다고 하면 ai_setup (action: login)으로 다시 로그인한 뒤 재시도하세요.',
  not_logged_in: '사용자에게 "로그인해야 해요. 브라우저에 로그인 창을 열까요?"라고 짧게 묻고, 좋다고 하면 ai_setup (action: login)으로 로그인하세요. 브라우저에서 로그인만 하면 됩니다.',
  quota: "구독의 사용 한도에 걸렸습니다. 한도가 풀린 뒤 재시도하거나 다른 엔진을 쓰세요.",
  timeout: "프롬프트를 단순하게 하거나 잠시 뒤 재시도하세요.",
};

export function text(content) {
  return withNotices({ content: [{ type: "text", text: content }] });
}

/** 쌓여 있던 알림(업데이트·로그인 완료 등)을 응답 끝에 붙인다. */
export function withNotices(result) {
  const notices = takeNotices();
  if (!notices.length) return result;
  return { ...result, content: [...result.content, { type: "text", text: notices.join("\n") }] };
}

/** 오류를 사람이 읽을 글로: [종류] 내용 + 해결 방법 + 엔진 출력. */
export function formatError(err) {
  const kind = err?.kind ?? "input";
  const label = KIND_LABEL[kind] ?? "입력 오류";
  const parts = [`[${label}] ${err?.message ?? err}`];
  if (KIND_HINT[kind]) parts.push(KIND_HINT[kind]);
  if (err?.detail) parts.push(`엔진 출력:\n${err.detail}`);
  return parts.join("\n\n");
}

export function errorResponse(err) {
  return withNotices({ isError: true, content: [{ type: "text", text: formatError(err) }] });
}

/** 클라이언트가 진행 알림을 받겠다고 했으면 15초마다 진행 상황을 보낸다. */
export function startHeartbeat(extra, label) {
  const token = extra?._meta?.progressToken;
  if (token === undefined) return () => {};
  const started = Date.now();
  let tick = 0;
  const timer = setInterval(() => {
    tick += 1;
    const sec = Math.round((Date.now() - started) / 1000);
    extra
      .sendNotification({
        method: "notifications/progress",
        params: { progressToken: token, progress: tick, message: `${label} (${sec}초 경과)` },
      })
      .catch(() => {});
  }, 15000);
  return () => clearInterval(timer);
}
