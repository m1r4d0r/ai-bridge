// 주소를 바꿔 가며 받는 내려받기.
// 서버 이름 하나에 주소가 여럿일 때, 응답하지 않는 주소가 있어도 나머지 주소로 받는다.
// Node의 fetch는 첫 주소가 응답하지 않으면 거기서 멈춘다 (학교망에서 GitHub 파일 서버의 주소 4개 중 하나만 막혀
// 업데이트를 전혀 받지 못한 일이 있었다). 넘겨주기(redirect)도 직접 따라가며 주소마다 같은 방식으로 시도한다.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";

const REDIRECT = new Set([301, 302, 303, 307, 308]);
const AVOID_MS = 10 * 60 * 1000;
/** 방금 응답하지 않은 주소. 잠시 동안은 맨 뒤로 미뤄, 받을 때마다 같은 주소에서 기다리지 않게 한다. */
const avoid = new Map();

const systemResolve = (host) => dns.promises.lookup(host, { all: true });

function orderAddresses(list) {
  const now = Date.now();
  const bad = (a) => (avoid.get(a.address) ?? 0) > now;
  return [...list.filter((a) => !bad(a)), ...list.filter(bad)];
}

/** 주소 하나로 요청 한 번. 넘겨주기면 { status, headers }만, 아니면 본문까지 받는다. */
function requestOnce(url, addr, { method, headers, connectTimeoutMs, deadline, maxBytes }) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === "http:" ? http : https;
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(firstByte);
      clearTimeout(overall);
      fn(value);
    };
    const req = mod.request(url, {
      method,
      headers,
      agent: false,
      // 이름 풀이를 건너뛰고 이 주소로만 붙는다. 인증서 검사는 원래 이름(url)으로 그대로 한다.
      lookup: (_host, opts, cb) => (opts?.all ? cb(null, [addr]) : cb(null, addr.address, addr.family)),
    });
    const fail = (message) => {
      const err = new Error(message);
      req.destroy(err);
      finish(reject, err);
    };
    const firstByte = setTimeout(() => fail(`${Math.round(connectTimeoutMs / 1000)}초 동안 응답 없음`), connectTimeoutMs);
    const overall = setTimeout(() => fail("제한 시간 초과"), Math.max(1, deadline - Date.now()));
    req.on("error", (err) => finish(reject, err));
    req.on("response", (res) => {
      clearTimeout(firstByte);
      const status = res.statusCode ?? 0;
      if (method === "HEAD" || (REDIRECT.has(status) && res.headers.location)) {
        res.resume();
        return finish(resolve, { status, headers: res.headers, body: Buffer.alloc(0) });
      }
      const chunks = [];
      let size = 0;
      res.on("data", (c) => {
        size += c.length;
        if (size > maxBytes) return fail(`파일이 너무 큽니다 (${maxBytes}바이트 초과)`);
        chunks.push(c);
      });
      res.on("error", (err) => finish(reject, err));
      res.on("end", () => finish(resolve, { status, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.end();
  });
}

/**
 * url을 받는다. 반환: { status, headers, body(Buffer), url(마지막 주소) }. HTTP 오류 상태(404 등)는 던지지 않고 그대로 돌려준다.
 * 어느 주소로도 응답을 받지 못하면 던진다 (err.host, err.tried에 서버 이름과 시도한 주소).
 * resolve는 시험용: 이름 → [{ address, family }].
 */
export async function httpGet(
  urlString,
  {
    method = "GET",
    headers = {},
    connectTimeoutMs = 6000,
    timeoutMs = 60000,
    maxRedirects = 6,
    maxBytes = 100 * 1024 * 1024,
    resolve = systemResolve,
  } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let url = new URL(urlString);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    let addrs;
    try {
      addrs = orderAddresses(await resolve(host));
    } catch (err) {
      throw Object.assign(new Error(`${host}의 주소를 찾지 못했습니다 (${err.code ?? err.message})`), { host, tried: [] });
    }
    let res = null;
    let last = null;
    const tried = [];
    for (const addr of addrs) {
      if (Date.now() >= deadline) break;
      tried.push(addr.address);
      try {
        res = await requestOnce(url, addr, { method, headers, connectTimeoutMs, deadline, maxBytes });
        avoid.delete(addr.address);
        break;
      } catch (err) {
        last = err;
        avoid.set(addr.address, Date.now() + AVOID_MS);
      }
    }
    if (!res) {
      const why = last ? (last.code ? `${last.code} ` : "") + last.message : "제한 시간 초과";
      throw Object.assign(new Error(`${host}에 연결하지 못했습니다 (시도한 주소 ${tried.length}개: ${tried.join(", ")} · ${why})`), {
        host,
        tried,
      });
    }
    if (REDIRECT.has(res.status) && res.headers.location) {
      url = new URL(res.headers.location, url);
      continue;
    }
    return { ...res, url: url.href };
  }
  throw Object.assign(new Error(`넘겨주기가 너무 많습니다: ${urlString}`), { host: url.hostname, tried: [] });
}
