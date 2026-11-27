// Windows 클립보드의 이미지를 PNG 파일로 저장한다.
// 이미지 자체가 복사돼 있으면 PNG로 저장하고, 탐색기에서 이미지 파일을 복사했으면 그 파일을 복사해 온다.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
if ([Windows.Forms.Clipboard]::ContainsImage()) {
  $img = [Windows.Forms.Clipboard]::GetImage()
  $img.Save($env:CLIP_OUT, [Drawing.Imaging.ImageFormat]::Png)
  @{ kind = 'image' } | ConvertTo-Json -Compress
} elseif ([Windows.Forms.Clipboard]::ContainsFileDropList()) {
  $files = @([Windows.Forms.Clipboard]::GetFileDropList() | Where-Object { $_ -match '\\.(png|jpe?g|webp|gif)$' })
  @{ kind = 'files'; files = $files } | ConvertTo-Json -Compress
} else {
  @{ kind = 'none' } | ConvertTo-Json -Compress
}
`;

/**
 * destPath(…png)로 저장. 반환: { kind: 'image' | 'file' | 'none', path?, source? }
 * 탐색기 파일 복사는 첫 이미지 파일을 원래 확장자로 destPath 옆에 복사한다.
 */
export function saveClipboardImage(destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-STA", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT],
      {
        env: { ...process.env, CLIP_OUT: destPath },
        windowsHide: true,
        encoding: "utf8",
        timeout: 20000,
      },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`클립보드를 읽지 못했습니다: ${stderr.trim() || err.message}`));
        let out;
        try {
          out = JSON.parse(stdout.trim());
        } catch {
          return reject(new Error(`클립보드 결과를 해석하지 못했습니다: ${stdout.trim()}`));
        }
        if (out.kind === "image") return resolve({ kind: "image", path: destPath });
        const files = [].concat(out.files ?? []).filter(Boolean);
        if (out.kind === "files" && files.length) {
          const source = files[0];
          const dest = destPath.replace(/\.png$/i, path.extname(source).toLowerCase());
          fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
          return resolve({ kind: "file", path: dest, source, others: files.slice(1) });
        }
        resolve({ kind: "none" });
      },
    );
  });
}
