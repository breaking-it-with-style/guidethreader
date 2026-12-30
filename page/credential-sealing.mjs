// Keeps sign-ins encrypted on the disk.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { credentialEncryption as windowsSealing } from '../base/windows.mjs';

const VERSION = 1, IV = 12, TAG = 16;

export function fileKeySealing(path) {
  let key;
  const load = async () => {
    if (key) return key;
    let bytes;
    try { bytes = await readFile(path); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const fresh = randomBytes(32);
      try { await writeFile(path, fresh, { flag: 'wx', mode: 0o600 }); bytes = fresh; }
      catch (raced) { if (raced.code !== 'EEXIST') throw raced; bytes = await readFile(path); }
    }
    if (bytes.length !== 32) throw Error('The credential key file must hold exactly 32 bytes.');
    return key = bytes;
  };
  const encrypt = async text => {
    const iv = randomBytes(IV);
    const cipher = createCipheriv('aes-256-gcm', await load(), iv);
    const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
    return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
  };
  const decrypt = async sealed => {
    const bytes = Buffer.from(sealed);
    if (bytes[0] !== VERSION || bytes.length < 1 + IV + TAG) throw Error('The sealed credential is not readable.');
    const decipher = createDecipheriv('aes-256-gcm', await load(), bytes.subarray(1, 1 + IV));
    decipher.setAuthTag(bytes.subarray(1 + IV, 1 + IV + TAG));
    return Buffer.concat([decipher.update(bytes.subarray(1 + IV + TAG)), decipher.final()]).toString('utf8');
  };
  const probe = 'Game Guide Creator key check';
  return { id: 'file-key-aes-256-gcm.v1', isAvailable: () => encrypt(probe).then(decrypt).then(value => value === probe, () => false), encrypt, decrypt };
}

export const sealingFor = (environment = process.env) =>
  environment.GGC_CREDENTIAL_KEY ? fileKeySealing(environment.GGC_CREDENTIAL_KEY) : windowsSealing;

export const credentialEncryption = sealingFor();
