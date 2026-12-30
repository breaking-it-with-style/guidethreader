// Opens the browser when somebody double-clicked a starter, also when the app is running already.
import { spawn } from 'node:child_process';

// The double-click starters set GGC_OPEN, so the browser opens by itself, also when the app is running already.
export function openPage(url, environment = process.env) {
  if (environment.GGC_OPEN !== '1' || process.platform !== 'win32') return;
  spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}
export async function openOrStart(port, start) {
  const url = 'http://127.0.0.1:' + port + '/companion';
  try { await start(); } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    console.log('It is running already: ' + url);
  }
  openPage(url);
}
