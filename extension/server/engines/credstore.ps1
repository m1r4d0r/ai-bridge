# Windows Credential Manager helper for AI Bridge account switching.
# Secret values never leave this process: they are only copied between credential entries.
# Usage:
#   credstore.ps1 exists <target>          -> prints "yes" or "no"
#   credstore.ps1 copy <from> <to>         -> copies user name, secret and persistence
#   credstore.ps1 delete <target>          -> prints "deleted" or "missing"
#   credstore.ps1 list <prefix>            -> prints one target name per line (generic entries starting with prefix)
#   credstore.ps1 swap <main> <saveTo> <loadFrom> -> saves main into saveTo (if main exists), then loads loadFrom into main
# Output is UTF-8. Keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI).
param([string]$Action, [string]$A, [string]$B, [string]$C)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class AiBridgeCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredRead(string target, int type, int flags, out IntPtr cred);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWrite(ref CREDENTIAL cred, int flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredDelete(string target, int type, int flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredEnumerate(string filter, int flags, out int count, out IntPtr creds);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr p);

  public static bool Exists(string target) {
    IntPtr p;
    if (!CredRead(target, 1, 0, out p)) return false;
    CredFree(p);
    return true;
  }

  public static void Copy(string from, string to) {
    IntPtr p;
    if (!CredRead(from, 1, 0, out p)) throw new Exception("missing: " + from);
    try {
      var src = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      var dst = new CREDENTIAL();
      dst.Type = 1; dst.TargetName = to; dst.UserName = src.UserName; dst.Persist = src.Persist;
      dst.CredentialBlobSize = src.CredentialBlobSize; dst.CredentialBlob = src.CredentialBlob;
      if (!CredWrite(ref dst, 0)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    } finally { CredFree(p); }
  }

  public static List<string> List(string prefix) {
    var names = new List<string>();
    int count; IntPtr creds;
    if (!CredEnumerate(prefix + "*", 0, out count, out creds)) return names;
    try {
      for (int i = 0; i < count; i++) {
        var item = Marshal.ReadIntPtr(creds, i * IntPtr.Size);
        var c = (CREDENTIAL)Marshal.PtrToStructure(item, typeof(CREDENTIAL));
        if (c.Type == 1) names.Add(c.TargetName);
      }
    } finally { CredFree(creds); }
    return names;
  }
}
'@

switch ($Action) {
  'exists' { if ([AiBridgeCred]::Exists($A)) { 'yes' } else { 'no' } }
  'copy'   { [AiBridgeCred]::Copy($A, $B); 'copied' }
  'delete' { if ([AiBridgeCred]::CredDelete($A, 1, 0)) { 'deleted' } else { 'missing' } }
  'list'   { [AiBridgeCred]::List($A) | ForEach-Object { $_ } }
  'swap'   { if ([AiBridgeCred]::Exists($A)) { [AiBridgeCred]::Copy($A, $B) }; [AiBridgeCred]::Copy($C, $A); 'swapped' }
  default  { throw 'usage: exists|copy|delete|list|swap' }
}
