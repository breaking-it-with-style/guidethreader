// The encryption for that move, and the web address of your own server.
import { createCipheriv, createDecipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';

export const pairingPort=18776;
export const guideOrigin='https://guides.example.com';
const protocol='game-guide-creator-pair-v1';
const maxCiphertext=180_000;
const idPattern=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/u;

function bytes(value,max){
  if(typeof value!=='string'||value.length>max||!/^[\w-]+$/u.test(value))throw new Error('Invalid pairing envelope');
  const decoded=Buffer.from(value,'base64url');
  if(decoded.toString('base64url')!==value)throw new Error('Invalid pairing encoding');
  return decoded;
}

function keyFor(privateKey,publicKey,id){
  if(!idPattern.test(id))throw new Error('Invalid pairing request');
  const peer=createPublicKey({key:bytes(publicKey,96),format:'der',type:'spki'});
  if(peer.asymmetricKeyType!=='x25519')throw new Error('Invalid pairing key');
  const shared=diffieHellman({privateKey,publicKey:peer});
  try{return Buffer.from(hkdfSync('sha256',shared,Buffer.from(id),Buffer.from(protocol),32));}
  finally{shared.fill(0);}
}

function keyPair(){
  const {publicKey,privateKey}=generateKeyPairSync('x25519');
  return {publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64url'),privateKey};
}

export function receiver(id){
  const destination=keyPair();
  return {
    publicKey:destination.publicKey,
    open(envelope){
      const key=keyFor(destination.privateKey,envelope?.publicKey,id);
      try{
        const iv=bytes(envelope.iv,16), tag=bytes(envelope.tag,22);
        if(iv.length!==12||tag.length!==16)throw new Error('Invalid pairing envelope');
        const decipher=createDecipheriv('aes-256-gcm',key,iv);
        decipher.setAAD(Buffer.from(protocol+':'+id));
        decipher.setAuthTag(tag);
        const data=Buffer.concat([decipher.update(bytes(envelope.data,maxCiphertext)),decipher.final()]);
        try{return JSON.parse(data.toString('utf8'));}
        finally{data.fill(0);}
      }finally{key.fill(0);}
    }
  };
}

export function sealTransfer(record,{id,publicKey}){
  const source=keyPair(), key=keyFor(source.privateKey,publicKey,id), iv=randomBytes(12);
  try{
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(protocol+':'+id));
    const data=Buffer.concat([cipher.update(JSON.stringify(record),'utf8'),cipher.final()]).toString('base64url');
    if(data.length>maxCiphertext)throw new Error('Pairing credential file is too large');
    return {publicKey:source.publicKey,iv:iv.toString('base64url'),tag:cipher.getAuthTag().toString('base64url'),data};
  }finally{key.fill(0);}
}
