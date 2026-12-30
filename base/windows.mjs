// Asks Windows to lock a sign-in or to open the browser.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

function invoke(action, value, portable=false) {
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = fileURLToPath(new URL('./windows.ps1', import.meta.url));
  const launch=portable?['-Command','& {\n'+readFileSync(script,'utf8')+'\n} '+action]:['-File',script,action];
  return new Promise((resolve, reject) => {
    const child = spawn(powershell, ['-NoProfile', '-NonInteractive', ...launch], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 20_000,
    });
    let output = '';
    child.stdout.setEncoding('ascii');
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.on('error', () => reject(new Error('Windows identity helper could not start.')));
    child.on('close', (code) => {
      if (code === 0) resolve(output.trim());
      else reject(new Error('Windows identity helper could not complete the operation.'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(value + '\n', 'ascii');
  });
}

const seal = async (text) => Buffer.from(await invoke('protect', Buffer.from(text, 'utf8').toString('base64')), 'base64');
const unseal = async (bytes) => Buffer.from(await invoke('unprotect', Buffer.from(bytes).toString('base64')), 'base64').toString('utf8');
let available;
export const credentialEncryption = {
  id: 'windows-dpapi-current-user.v1',
  isAvailable() {
    available ??= seal('Game Guide Creator DPAPI check').then(unseal).then((result) => result === 'Game Guide Creator DPAPI check', () => false);
    return available;
  },
  encrypt: seal,
  decrypt: unseal,
};

export async function openBrowser(url) {
  if (new URL(url).origin !== 'https://auth.openai.com') throw new Error('Unexpected authorization host.');
  await invoke('browser', url);
}

export function portableWindowsIdentity(){
  const seal=async value=>Buffer.from(await invoke('protect',Buffer.from(value,'utf8').toString('base64'),true),'base64');
  const unseal=async value=>Buffer.from(await invoke('unprotect',Buffer.from(value).toString('base64'),true),'base64').toString('utf8');
  const probe='Game Guide Creator DPAPI check';
  return {
    credentialEncryption:{id:credentialEncryption.id,isAvailable:()=>seal(probe).then(unseal).then(result=>result===probe,()=>false),
      encrypt:seal,decrypt:unseal},
    async openBrowser(url){
      if(new URL(url).origin!=='https://auth.openai.com')throw new Error('Unexpected authorization host.');
      await invoke('browser',url,true);
    },
  };
}
