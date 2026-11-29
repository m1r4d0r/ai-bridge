// Windows 자격 증명 관리자 다루기 (credstore.ps1 호출). 로그인 값 자체는 PowerShell 밖으로 나오지 않는다.
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "credstore.ps1");

function run(action, ...args) {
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

export const credExists = async (target) => (await run("exists", target)) === "yes";
export const credCopy = (from, to) => run("copy", from, to);
export const credDelete = async (target) => (await run("delete", target)) === "deleted";
export const credList = async (prefix) => (await run("list", prefix)).split(/\r?\n/).filter(Boolean);
