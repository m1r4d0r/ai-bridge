// 도구 응답 공통: 오류 응답, 진행 알림.

const KIND_LABEL = {
  no_node: "Node.js 없음",
  not_installed: "Codex CLI 없음",
  login: "로그인 만료",
  quota: "사용 한도 초과",
  timeout: "시간 초과",
  no_image: "이미지 없음",
  codex_error: "Codex 오류",
};

const KIND_HINT = {
  login: "gpt_image_setup 도구(action: login)로 다시 로그인한 뒤 재시도하세요.",
  quota: "ChatGPT 구독의 사용 한도에 걸렸습니다. 한도가 풀린 뒤 재시도하세요.",
  timeout: "프롬프트를 단순하게 하거나 잠시 뒤 재시도하세요.",
};

export function text(content) {
  return { content: [{ type: "text", text: content }] };
}

export function errorResponse(err) {
  const kind = err.kind ?? "input";
  const label = KIND_LABEL[kind] ?? "입력 오류";
  const parts = [`[${label}] ${err.message}`];
  if (KIND_HINT[kind]) parts.push(KIND_HINT[kind]);
  if (err.detail) parts.push(`Codex 출력:\n${err.detail}`);
  return { isError: true, content: [{ type: "text", text: parts.join("\n\n") }] };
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
