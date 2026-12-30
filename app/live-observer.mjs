// Reads a few values from a running game, for trackers that ask for it. Only reads. Not for online games.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const OFFSET = /^-?0x[0-9a-f]{1,12}$/iu;
const LIMIT = 2 ** 47;
const NAME = /^[A-Za-z][\w.-]{0,40}$/u;
const FIXED = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, u64: 8, i64: 8, f32: 4, f64: 8 };

const offset = value => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && OFFSET.test(value)
    ? (value.startsWith('-') ? -1 : 1) * parseInt(value.replace(/^-?0x/iu, ''), 16) : NaN;
  return Number.isSafeInteger(number) && Math.abs(number) < LIMIT ? number : null;
};
const sizeOf = type => {
  if (FIXED[type]) return FIXED[type];
  const sized = typeof type === 'string' && type.match(/^(utf8|utf16|bytes):(\d{1,6})$/u);
  const size = sized ? Number(sized[1] === 'utf16' ? sized[2] * 2 : sized[2]) : 0;
  return size > 0 && size <= 1_048_576 ? size : 0;
};
const program = value => typeof value === 'string' && /^[^\\/:*?"<>|]{1,120}\.exe$/iu.test(value) ? value : null;

export function liveSpec(value) {
  if (!value || typeof value !== 'object' || !program(value.program)) return null;
  if (value.memory === true) return { program: value.program, pointer: 8, memory: true, values: {} };
  const values = {};
  for (const [name, row] of Object.entries(value.values && typeof value.values === 'object' ? value.values : {}).slice(0, 5_000)) {
    const path = Array.isArray(row?.path) ? row.path.map(offset) : [];
    const size = sizeOf(row?.type);
    const module = row?.module == null ? null : typeof row.module === 'string' && /^[^\\/:*?"<>|]{1,120}\.(?:exe|dll)$/iu.test(row.module) ? row.module : undefined;
    if (!NAME.test(name) || !path.length || path.length > 100 || path.includes(null) || !size || module === undefined) continue;
    values[name] = { module, path, type: row.type, size };
  }
  return Object.keys(values).length ? { program: value.program, pointer: value.pointer === 4 ? 4 : 8, values } : null;
}

export function decodeValue(bytes, type) {
  if (!bytes || bytes.length !== sizeOf(type)) return null;
  const view = Buffer.from(bytes);
  const big = value => Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  switch (type) {
    case 'u8': return view.readUInt8(0);
    case 'i8': return view.readInt8(0);
    case 'u16': return view.readUInt16LE(0);
    case 'i16': return view.readInt16LE(0);
    case 'u32': return view.readUInt32LE(0);
    case 'i32': return view.readInt32LE(0);
    case 'u64': return big(view.readBigUInt64LE(0));
    case 'i64': return big(view.readBigInt64LE(0));
    case 'f32': { const value = view.readFloatLE(0); return Number.isFinite(value) ? value : null; }
    case 'f64': { const value = view.readDoubleLE(0); return Number.isFinite(value) ? value : null; }
    default: {
      const [kind] = type.split(':');
      if (kind === 'bytes') return view.toString('hex');
      const text = view.toString(kind === 'utf16' ? 'utf16le' : 'utf8');
      return text.split('\0')[0];
    }
  }
}

export async function observe(spec, folders, { memory, now = () => new Date() } = {}) {
  const clean = liveSpec(spec);
  const inside = (folders ?? []).filter(folder => typeof folder === 'string' && /^[a-z]:[\\/]/iu.test(folder));
  if (!clean || clean.memory || !inside.length || !memory) return null;
  const names = Object.keys(clean.values);
  const answer = await memory.read({ program: clean.program, folders: inside, pointer: clean.pointer,
    reads: names.map(name => ({ module: clean.values[name].module, path: clean.values[name].path, size: clean.values[name].size })) }).catch(() => null);
  if (!answer?.pid || !Array.isArray(answer.results)) return null;
  const values = Object.fromEntries(names.map((name, index) => {
    const data = answer.results[index];
    return [name, typeof data === 'string' ? decodeValue(Buffer.from(data, 'base64'), clean.values[name].type) : null];
  }));
  return { observedAt: now().toISOString(), program: clean.program, values };
}

export const MEMORY_LIMITS = { reads: 1_000_000, bytes: 48 * 1024 * 1024, size: 32 * 1024 * 1024 };
export function memoryReads(value) {
  if (!Array.isArray(value) || value.length > MEMORY_LIMITS.reads) return null;
  let bytes = 0;
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== 2 || !Number.isSafeInteger(row[0]) || Math.abs(row[0]) >= LIMIT ||
      !Number.isSafeInteger(row[1]) || row[1] < 1 || row[1] > MEMORY_LIMITS.size || (bytes += row[1]) > MEMORY_LIMITS.bytes) return null;
  }
  return value;
}

export const moduleNames = value => Array.isArray(value) && value.length <= 64 &&
  value.every(name => typeof name === 'string' && /^[^\\/:*?"<>|;]{1,120}\.dll$/iu.test(name)) ? value : null;
export function memoryRounds({ memory }) {
  const sent = new Map();
  let count = 0;
  return async ({ program: name, reads, since, modules: named }, folders) => {
    const clean = liveSpec({ program: name, memory: true }), wanted = memoryReads(reads);
    const inside = (folders ?? []).filter(folder => typeof folder === 'string' && /^[a-z]:[\\/]/iu.test(folder));
    const modules = named == null ? [] : moduleNames(named);
    if (!clean || !wanted || !inside.length || !modules) return { pid: null };
    const answer = await memory.read({ program: clean.program, folders: inside, ranges: wanted.map(row => row.join(',')).join(';'),
      ...(modules.length ? { modules } : {}) }).catch(() => null);
    if (!answer?.pid || typeof answer.ok !== 'string' || answer.ok.length !== wanted.length) return { pid: null };
    const bytes = Buffer.from(answer.data ?? '', 'base64'), last = sent.get(clean.program);
    const known = last && last.pid === answer.pid && last.token === since ? last.blocks : null;
    const blocks = new Map();
    let at = 0;
    const rows = wanted.map(([start, size], index) => {
      if (answer.ok[index] !== '1') return null;
      const data = bytes.subarray(at, at += size), key = start + ',' + size;
      blocks.set(key, data);
      return known?.get(key)?.equals(data) ? 0 : data.toString('base64');
    });
    const token = answer.pid + '.' + Date.now().toString(36) + '.' + (count += 1);
    sent.set(clean.program, { token, pid: answer.pid, blocks });
    return { pid: answer.pid, base: answer.base, build: answer.build, token, blocks: rows,
      ...(modules.length ? { modules: Object.fromEntries(modules.map((module, index) => [module.toLowerCase(), answer.modules?.[index] ?? null])) } : {}) };
  };
}

const SCRIPT = String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class GgcLiveMemory {
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadProcessMemory(IntPtr process, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  public static byte[] Read(int pid, long start, long[] path, int size, int pointer) {
    IntPtr process = OpenProcess(0x0010 | 0x1000, false, pid);
    if (process == IntPtr.Zero) return null;
    try {
      long address = start + path[0]; IntPtr got; byte[] link = new byte[pointer];
      for (int i = 1; i < path.Length; i++) {
        if (!ReadProcessMemory(process, new IntPtr(address), link, new IntPtr(pointer), out got) || got.ToInt64() != pointer) return null;
        long next = pointer == 8 ? BitConverter.ToInt64(link, 0) : (long)BitConverter.ToUInt32(link, 0);
        if (next == 0) return null;
        address = next + path[i];
      }
      byte[] buffer = new byte[size];
      if (!ReadProcessMemory(process, new IntPtr(address), buffer, new IntPtr(size), out got) || got.ToInt64() != size) return null;
      return buffer;
    } finally { CloseHandle(process); }
  }
  // Many ranges ("offset,size;offset,size") from one program at once: which could be read, and their bytes end to end.
  public static string[] ReadMany(int pid, long start, string ranges) {
    IntPtr process = OpenProcess(0x0010 | 0x1000, false, pid);
    if (process == IntPtr.Zero) return null;
    try {
      var ok = new System.Text.StringBuilder(); var all = new System.IO.MemoryStream();
      foreach (string range in ranges.Split(new[]{';'}, StringSplitOptions.RemoveEmptyEntries)) {
        string[] part = range.Split(','); int size = int.Parse(part[1]); byte[] buffer = new byte[size]; IntPtr got;
        bool done = ReadProcessMemory(process, new IntPtr(start + long.Parse(part[0])), buffer, new IntPtr(size), out got) && got.ToInt64() == size;
        ok.Append(done ? '1' : '0');
        if (done) all.Write(buffer, 0, size);
      }
      return new[]{ ok.ToString(), Convert.ToBase64String(all.GetBuffer(), 0, (int)all.Length) };
    } finally { CloseHandle(process); }
  }
  static System.Collections.Generic.Dictionary<string,string> hashes = new System.Collections.Generic.Dictionary<string,string>();
  public static string Build(int pid, string file) {
    string key = pid + "|" + file, hash;
    if (!hashes.TryGetValue(key, out hash)) {
      using (var stream = new System.IO.FileStream(file, System.IO.FileMode.Open, System.IO.FileAccess.Read, System.IO.FileShare.ReadWrite | System.IO.FileShare.Delete))
      using (var sha = System.Security.Cryptography.SHA256.Create()) hash = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
      if (hashes.Count > 4096) hashes.Clear();
      hashes[key] = hash;
    }
    return hash;
  }
}
'@
[Console]::OutputEncoding=[Text.Encoding]::UTF8
while($true){
  $line=[Console]::In.ReadLine(); if($null -eq $line){break}
  $reply=@{pid=$null;results=@()}
  try{
    $q=$line|ConvertFrom-Json
    $found=$null
    foreach($candidate in @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($q.program)) -ErrorAction SilentlyContinue)){
      $file=$null; try{$file=$candidate.Path}catch{}
      if(-not $file -or [IO.Path]::GetFileName($file) -ne $q.program){continue}
      foreach($folder in @($q.folders)){ if($file.StartsWith($folder.TrimEnd('\','/')+'\',[StringComparison]::OrdinalIgnoreCase)){$found=$candidate;break} }
      if($found){break}
    }
    if($found -and $null -ne $q.ranges){
      $base=$found.MainModule.BaseAddress.ToInt64()
      $read=[GgcLiveMemory]::ReadMany($found.Id,$base,[string]$q.ranges)
      if($read){$reply=@{pid=$found.Id;base=$base;build=[GgcLiveMemory]::Build($found.Id,$found.Path);ok=$read[0];data=$read[1]}}
      if($read -and $q.modules){
        $root=$null; foreach($folder in @($q.folders)){ $try=$folder.TrimEnd('\','/')+'\'; if($found.Path.StartsWith($try,[StringComparison]::OrdinalIgnoreCase)){$root=$try;break} }
        $loaded=@{}; foreach($m in $found.Modules){ $k=$m.ModuleName.ToLowerInvariant(); if(-not $loaded.ContainsKey($k) -and $m.FileName.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)){$loaded[$k]=$m} }
        $rows=New-Object System.Collections.Generic.List[object]
        foreach($name in @($q.modules)){ $m=$loaded[$name.ToLowerInvariant()]; if($m){$rows.Add(@{base=$m.BaseAddress.ToInt64();build=[GgcLiveMemory]::Build($found.Id,$m.FileName)})}else{$rows.Add($null)} }
        $reply.modules=$rows.ToArray()
      }
    }elseif($found){
      $bases=@{}
      try{$bases['']=$found.MainModule.BaseAddress.ToInt64()}catch{}
      if(@($q.reads|Where-Object{$_.module}).Count){ try{foreach($m in $found.Modules){$k=$m.ModuleName.ToLowerInvariant();if(-not $bases.ContainsKey($k)){$bases[$k]=$m.BaseAddress.ToInt64()}}}catch{} }
      $results=New-Object System.Collections.Generic.List[object]
      foreach($r in @($q.reads)){
        $key=if($r.module){$r.module.ToLowerInvariant()}else{''}
        $data=$null
        if($bases.ContainsKey($key)){ try{$bytes=[GgcLiveMemory]::Read($found.Id,[long]$bases[$key],[long[]]@($r.path),[int]$r.size,[int]$q.pointer); if($bytes){$data=[Convert]::ToBase64String($bytes)}}catch{} }
        $results.Add($data)
      }
      $reply=@{pid=$found.Id;results=$results.ToArray()}
    }
  }catch{}
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $reply -Compress -Depth 3)); [Console]::Out.Flush()
}
`;

export function windowsMemory({ timeoutMs = 60_000 } = {}) {
  let child = null, parts = [], waiting = [], chain = Promise.resolve();
  const start = () => {
    const powershell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
      { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    child.unref?.(); child.stdin.unref?.(); child.stdout.unref?.();
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => {
      for (let from = 0; from < chunk.length;) {
        const stop = chunk.indexOf(10, from);
        if (stop < 0) { parts.push(chunk.subarray(from)); break; }
        const line = Buffer.concat([...parts, chunk.subarray(from, stop)]).toString('utf8').trim();
        parts = []; from = stop + 1;
        if (line) waiting.shift()?.(line);
      }
    });
    child.on('exit', () => { child = null; parts = []; for (const done of waiting.splice(0)) done(null); });
  };
  const ask = request => new Promise(resolve => {
    if (process.platform !== 'win32') return resolve(null);
    if (!child) start();
    const timer = setTimeout(() => { child?.kill(); resolve(null); }, timeoutMs);
    waiting.push(line => { clearTimeout(timer); try { resolve(line ? JSON.parse(line) : null); } catch { resolve(null); } });
    child.stdin.write(JSON.stringify(request) + '\n');
  });
  return {
    read: request => (chain = chain.then(() => ask(request), () => ask(request))),
    close() { child?.kill(); child = null; },
  };
}
