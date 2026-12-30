/** Native job guard loaded in Windows PowerShell 5.1; no .ps1, compiler or package dependency. */
import { encoded } from './windows-service-tools.ts';

// x64 structs use pointer-sized UIntPtr fields; handles are never inheritable except stdio.
export const JOB_SOURCE = `
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.ComponentModel;
public static class TermPadJob {
 [StructLayout(LayoutKind.Sequential)] struct Basic {
  public long UserTime, JobTime; public uint Flags; public UIntPtr Min, Max;
  public uint Active; public UIntPtr Affinity; public uint Priority, Scheduling;
 }
 [StructLayout(LayoutKind.Sequential)] struct IO { public ulong a,b,c,d,e,f; }
 [StructLayout(LayoutKind.Sequential)] struct Limits {
  public Basic Basic; public IO IO; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
 }
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Startup {
  public uint cb; public string reserved, desktop, title;
  public uint x,y,width,height,cx,cy,fill,flags; public short show,cbReserved;
  public IntPtr reserved2, stdin, stdout, stderr;
 }
 [StructLayout(LayoutKind.Sequential)] struct Info { public IntPtr process, thread; public uint pid, tid; }
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr a, string n);
 [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr h,int c,ref Limits l,uint s);
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref Startup si,out Info pi);
 [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
 [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
 [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h,uint ms);
 [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h,out uint code);
 [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr h,uint code);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
 static IntPtr job; static Info child;
 public static uint Start(string exe,string cmd,string cwd,bool pipe) {
  job=CreateJobObject(IntPtr.Zero,null);
  if(job==IntPtr.Zero) throw new Win32Exception();
  try {
   Limits limits=new Limits(); limits.Basic.Flags=0x2000; // KILL_ON_JOB_CLOSE; no breakaway
   if(!SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(typeof(Limits)))) throw new Win32Exception();
   Startup si=new Startup(); si.cb=(uint)Marshal.SizeOf(typeof(Startup));
   if(pipe) { si.flags=0x100; si.stdin=GetStdHandle(-10); si.stdout=GetStdHandle(-11); si.stderr=GetStdHandle(-12); }
   if(!CreateProcess(exe,new StringBuilder(cmd),IntPtr.Zero,IntPtr.Zero,pipe,0x08000004,IntPtr.Zero,cwd,ref si,out child)) throw new Win32Exception();
   if(!AssignProcessToJobObject(job,child.process)) throw new Win32Exception();
   // Resume is separate: caller records identity while the child is still suspended.
   return child.pid;
  } catch { if(child.process!=IntPtr.Zero) TerminateProcess(child.process,1); Close(); throw; }
 }
 public static void Resume() { if(ResumeThread(child.thread)==0xffffffff) throw new Win32Exception(); }
 public static uint Wait() {
  if(WaitForSingleObject(child.process,0xffffffff)!=0) throw new Win32Exception();
  uint code; if(!GetExitCodeProcess(child.process,out code)) throw new Win32Exception(); return code;
 }
 public static void Close() {
  if(job!=IntPtr.Zero) { CloseHandle(job); job=IntPtr.Zero; }
  if(child.thread!=IntPtr.Zero) { CloseHandle(child.thread); child.thread=IntPtr.Zero; }
  if(child.process!=IntPtr.Zero) { CloseHandle(child.process); child.process=IntPtr.Zero; }
 }
}
`;
export type JobOptions = { executable: string; commandLine: string; cwd: string; record?: string; pipe: boolean; stop?: string; config?: string };
/** Only paths and arguments go into this bootstrap. Service environment (and token) stays in a private file. */
export function jobCommand(options: JobOptions): string {
  const data = Buffer.from(JSON.stringify(options)).toString('base64');
  const source = Buffer.from(JOB_SOURCE).toString('base64');
  return encoded(`$ErrorActionPreference='Stop'
$d=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json)
Add-Type -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${source}')))
$code=1
try {
 if (($d.stop -and (Test-Path -LiteralPath $d.stop)) -or ($d.config -and !(Test-Path -LiteralPath $d.config))) { exit 0 }
 $childId=[TermPadJob]::Start($d.executable,$d.commandLine,$d.cwd,$d.pipe)
 if ($d.record) {
  $p=Get-CimInstance Win32_Process -Filter ("ProcessId="+$childId)
  if (!$p.ExecutablePath -or !$p.CreationDate) { throw 'No process identity' }
  $id=@{pid=[int]$childId;executable=$p.ExecutablePath;started=$p.CreationDate.ToUniversalTime().ToString('o')}
  [IO.File]::WriteAllText($d.record,($id | ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false))
 }
 if (($d.stop -and (Test-Path -LiteralPath $d.stop)) -or ($d.config -and !(Test-Path -LiteralPath $d.config))) { exit 0 }
 [TermPadJob]::Resume()
 $code=[TermPadJob]::Wait()
} catch { [Console]::Error.WriteLine('TermPad: job guard failed') } finally { [TermPadJob]::Close() }
exit $code
`);
}
