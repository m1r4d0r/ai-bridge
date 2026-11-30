// 로그인 보관함 다루기 — Gemini 계정 바꿔 끼우기에 쓴다. 로그인 값은 이 프로세스 밖(화면·기록)으로 내보내지 않는다.
// 항목 이름(target)은 "서비스:계정" 꼴이다 (예: "gemini:antigravity", "ai-bridge:antigravity:무료").
//   Windows: 자격 증명 관리자 (credstore.ps1). 값은 PowerShell 밖으로 나오지 않는다.
//   macOS:   키체인 (security 명령). 첫 ":" 앞이 서비스, 뒤가 계정.
//   Linux:   Secret Service (secret-tool 명령, 속성 service·username). 첫 ":" 앞이 서비스, 뒤가 계정.
// macOS·Linux는 이름으로 항목을 훑기 어려워서, 이 프로그램이 만든 항목 이름을 ~/.ai-bridge/cred-index.json에 적어 두고 목록에 쓴다.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { IS_MAC, IS_WIN } from "../platform.js";

// ── Windows ───────────────────────────────────────────────────

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "credstore.ps1");

function runPs(action, ...args) {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT, action, ...args],
      { encoding: "utf8", windowsHide: true, timeout: 30000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`자격 증명 관리자 작업 실패(${action}): ${(stderr || err.message).trim().split("\n")[0]}`));
        resolve(stdout.trim());
      },
    );
  });
}

// ── macOS·Linux ───────────────────────────────────────────────

const split = (target) => {
  const i = target.indexOf(":");
  return { service: target.slice(0, i), account: target.slice(i + 1) };
};

/** 프로그램을 실행한다. input은 표준 입력으로 넘긴다(값이 명령줄에 드러나지 않게). 반환: { code, stdout, stderr } */
function exec(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
    child.on("error", (err) =>
      reject(new Error(err.code === "ENOENT" ? `${cmd} 명령이 없습니다${cmd === "secret-tool" ? " (libsecret-tools를 설치해 주세요)" : ""}` : err.message)),
    );
    child.on("close", (code) => resolve({ code, stdout, stderr: stderr.trim() }));
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
  });
}

const quote = (s) => `"${String(s).replace(/["\\]/g, "\\$&")}"`;

const unix = {
  async read(target) {
    const { service, account } = split(target);
    const r = IS_MAC
      ? await exec("/usr/bin/security", ["find-generic-password", "-s", service, "-a", account, "-w"])
      : await exec("secret-tool", ["lookup", "service", service, "username", account]);
    if (r.code !== 0) return null;
    // security -w는 끝에 줄바꿈을 붙인다. secret-tool은 화면이 아닐 때 값만 그대로 낸다.
    return IS_MAC ? r.stdout.replace(/\n$/, "") : r.stdout;
  },
  async write(target, value) {
    const { service, account } = split(target);
    const r = IS_MAC
      ? await exec("/usr/bin/security", ["-i"], `add-generic-password -U -s ${quote(service)} -a ${quote(account)} -w ${quote(value)}\n`)
      : await exec("secret-tool", ["store", `--label=Password for '${account}' on '${service}'`, "service", service, "username", account], value);
    if (r.code !== 0) throw new Error(`로그인 보관함에 쓰지 못했습니다: ${r.stderr.split("\n")[0]}`);
  },
  async remove(target) {
    const { service, account } = split(target);
    const r = IS_MAC
      ? await exec("/usr/bin/security", ["delete-generic-password", "-s", service, "-a", account])
      : await exec("secret-tool", ["clear", "service", service, "username", account]);
    return r.code === 0;
  },
};

const indexPath = () => path.join(config.dataDir, "cred-index.json");
function readIndex() {
  try {
    return JSON.parse(fs.readFileSync(indexPath(), "utf8"));
  } catch {
    return [];
  }
}
function writeIndex(names) {
  fs.mkdirSync(path.dirname(indexPath()), { recursive: true });
  fs.writeFileSync(indexPath(), JSON.stringify([...new Set(names)], null, 2), "utf8");
}

async function unixCopy(from, to) {
  const value = await unix.read(from);
  if (value === null) throw new Error(`missing: ${from}`);
  await unix.write(to, value);
  writeIndex([...readIndex(), to]);
}

// ── 공통 함수 ─────────────────────────────────────────────────

export async function credExists(target) {
  if (IS_WIN) return (await runPs("exists", target)) === "yes";
  try {
    return (await unix.read(target)) !== null;
  } catch {
    return false; // 보관함 도구(secret-tool 등)가 없으면 로그인도 없는 것으로 본다
  }
}

export async function credCopy(from, to) {
  if (IS_WIN) return runPs("copy", from, to);
  return unixCopy(from, to);
}

export async function credDelete(target) {
  if (IS_WIN) return (await runPs("delete", target)) === "deleted";
  const removed = await unix.remove(target);
  writeIndex(readIndex().filter((n) => n !== target));
  return removed;
}

export async function credList(prefix) {
  if (IS_WIN) return (await runPs("list", prefix)).split(/\r?\n/).filter(Boolean);
  const names = readIndex().filter((n) => n.startsWith(prefix));
  const alive = [];
  for (const n of names) if (await credExists(n)) alive.push(n);
  if (alive.length !== names.length) writeIndex(readIndex().filter((n) => !n.startsWith(prefix) || alive.includes(n)));
  return alive;
}

/** main을 saveTo에 보관하고(있으면) loadFrom을 main에 넣는다. */
export async function credSwap(main, saveTo, loadFrom) {
  if (IS_WIN) return runPs("swap", main, saveTo, loadFrom);
  const next = await unix.read(loadFrom);
  if (next === null) throw new Error(`missing: ${loadFrom}`);
  if ((await unix.read(main)) !== null) await unixCopy(main, saveTo);
  await unix.write(main, next);
}

/**
 * cmdkey /list:<이름> 출력에 그 항목이 실제로 들어 있는지. 반환: true(있음) | false(없음) | null(이 출력으로는 알 수 없음).
 * 항목이 없어도 제목 줄에 이름이 나오므로 이름만 찾으면 안 된다. 실제로 받아 적은 출력:
 *   영문, 없을 때: "Currently stored credentials for <이름>:" / "* NONE *"
 *   영문, 있을 때: "Currently stored credentials for <이름>:" / "    Target: <이름>" / "    Type: Generic" / "    User: …"
 *   한글, 없을 때: "<이름>에 대해 현재 저장된 자격 증명:" / "* 없음 *"
 * 글자는 Windows 언어마다 다르고, 한글은 utf8로 읽으면 깨져서 온다(ASCII인 이름과 기호만 남음). 그래서 글자가 아니라 모양으로 본다:
 *   제목 줄을 뺀 나머지에 이름으로 끝나는 줄이 있으면 있음, 제목 줄과 한 줄뿐이면 없음, 그 밖의 모양이면 알 수 없음.
 */
export function cmdkeyHasTarget(stdout, target) {
  const want = target.toLowerCase();
  const rest = String(stdout)
    .split(/\r?\n/)
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean)
    .slice(1);
  if (rest.some((line) => line.endsWith(want) && /[\s:=]$/.test(line.slice(0, -want.length)))) return true;
  return rest.length === 1 ? false : null;
}

/**
 * 항목이 있는지 빠르게 확인한다. 값은 쓰지 않는다. (Windows는 PowerShell 없이 cmdkey로)
 * cmdkey 출력으로 알 수 없거나 이름에 ASCII가 아닌 글자가 있으면 보관함을 직접 읽는 확인(credExists)으로 넘긴다.
 */
export function credExistsFast(target) {
  if (!IS_WIN || /[^\x21-\x7e]/.test(target)) return credExists(target);
  return new Promise((resolve) => {
    execFile("cmdkey.exe", [`/list:${target}`], { encoding: "utf8", windowsHide: true, timeout: 10000 }, (err, stdout) => {
      const known = err ? null : cmdkeyHasTarget(stdout, target);
      resolve(known ?? credExists(target));
    });
  });
}
