// 운영체제마다 다른 것: 실행 파일 이름, 압축 풀기, 프로세스 끄기, 문서 폴더, PATH에서 프로그램 찾기.
// Windows가 기본이고 macOS·Linux도 같은 함수로 다룬다.
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const IS_WIN = process.platform === "win32";
export const IS_MAC = process.platform === "darwin";
export const IS_LINUX = process.platform === "linux";
export const OS_LABEL = IS_WIN ? "Windows" : IS_MAC ? "macOS" : IS_LINUX ? "Linux" : process.platform;

/** 실행 파일 이름 (Windows만 .exe). */
export const exeName = (name) => (IS_WIN ? `${name}.exe` : name);

/**
 * tar 경로. Windows는 기본 tar.exe(bsdtar)를 절대 경로로 부른다 — PATH의 다른 tar(Git의 GNU tar 등)는 zip과 드라이브 경로를 못 다룬다.
 * macOS의 tar도 bsdtar라 zip을 풀 수 있다. Linux의 GNU tar는 zip을 못 풀므로 extractZip이 따로 처리한다.
 */
export const TAR = IS_WIN ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : IS_MAC ? "/usr/bin/tar" : "tar";

/** 하위 프로세스를 따로 묶어 띄울 때 넣는 옵션. macOS·Linux는 새 프로세스 그룹으로 띄워야 killTree가 자식까지 끈다. */
export const SPAWN_GROUP = IS_WIN ? { windowsHide: true } : { detached: true };

/** 하위 프로세스까지 함께 종료한다. */
export function killTree(pid) {
  if (!pid) return;
  if (IS_WIN) {
    execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => {});
    return;
  }
  try {
    process.kill(-pid, "SIGKILL"); // SPAWN_GROUP으로 띄운 프로세스 그룹 전체
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
}

const run = (exe, args, opts = {}) =>
  new Promise((resolve) =>
    execFile(exe, args, { windowsHide: true, timeout: 5 * 60 * 1000, ...opts }, (err, _out, stderr) =>
      resolve({ ok: !err, text: String(stderr || err?.message || "").trim() }),
    ),
  );

/** zip을 dest 폴더에 푼다. Linux는 unzip → bsdtar → python3 순으로 있는 것을 쓴다. */
export async function extractZip(zipPath, dest) {
  const tries = IS_LINUX
    ? [
        ["unzip", ["-o", "-q", zipPath, "-d", dest]],
        ["bsdtar", ["-xf", zipPath, "-C", dest]],
        ["python3", ["-c", "import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", zipPath, dest]],
      ]
    : [[TAR, ["-xf", zipPath, "-C", dest]]];
  let last = "";
  for (const [exe, args] of tries) {
    const r = await run(exe, args);
    if (r.ok) return;
    last = `${exe}: ${r.text}`;
  }
  throw new Error(`압축 풀기 실패: ${last}${IS_LINUX ? " (unzip을 설치해 주세요)" : ""}`);
}

/** tar.gz를 dest 폴더에 푼다. */
export async function extractTarGz(tgzPath, dest) {
  const r = await run(TAR, ["-xzf", tgzPath, "-C", dest]);
  if (!r.ok) throw new Error(`압축 풀기 실패: ${r.text}`);
}

/** PATH에서 프로그램을 찾는다. 없으면 null. */
export function findInPath(name) {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, exeName(name));
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** 사용자의 "문서" 폴더. Windows는 OneDrive 등으로 옮겨져 있으면 그 위치, Linux는 XDG 설정을 따른다. */
export function documentsDir() {
  const fallback = path.join(os.homedir(), "Documents");
  try {
    if (IS_WIN) {
      const out = execFileSync(
        "reg.exe",
        ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Shell Folders", "/v", "Personal"],
        { encoding: "utf8", windowsHide: true, timeout: 5000 },
      );
      const m = out.match(/Personal\s+REG_\w+\s+(.+)/);
      if (m && fs.existsSync(m[1].trim())) return m[1].trim();
    } else if (IS_LINUX) {
      const out = execFileSync("xdg-user-dir", ["DOCUMENTS"], { encoding: "utf8", timeout: 5000 }).trim();
      if (out && out !== os.homedir() && fs.existsSync(out)) return out;
    }
  } catch {}
  return fallback;
}
