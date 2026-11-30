/** Bounded owner-local handoff input; never treats a key bundled with the
 * handoff as trusted. Fingerprint must be independently supplied by owner.
 */
export type SignedEnrollmentInput={envelope:{payload:string;signature:string};trustedSpki:ArrayBuffer;trustedFingerprint:string;credential:string};
export function parseSignedEnrollmentInput(handoff:string,spkiText:string,fingerprint:string,credential:string):SignedEnrollmentInput{
 const invalid=()=>{throw Error('Invalid signed enrollment input. Keep the existing encrypted backup.');};
 if(typeof handoff!=='string'||handoff.length>8192||typeof spkiText!=='string'||spkiText.length>400||
 typeof fingerprint!=='string'||! /^[a-f0-9]{64}$/.test(fingerprint.trim().toLowerCase())||
 typeof credential!=='string'||! /^[A-Za-z0-9_-]{64,128}$/.test(credential))return invalid();
 const keyText=spkiText.trim();
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(keyText)||keyText.length%4!==0)return invalid();
 let envelope:SignedEnrollmentInput['envelope'],raw:string;
 try{envelope=JSON.parse(handoff);raw=atob(keyText);}catch{return invalid();}
 if(!envelope||Object.keys(envelope).sort().join(',')!=='payload,signature'||typeof envelope.payload!=='string'||envelope.payload.length>4096||
 typeof envelope.signature!=='string'||! /^[A-Za-z0-9_-]{86}$/.test(envelope.signature)||raw.length<1||raw.length>256||btoa(raw)!==keyText)return invalid();
 return {envelope,trustedSpki:Uint8Array.from(raw,c=>c.charCodeAt(0)).buffer as ArrayBuffer,trustedFingerprint:fingerprint.trim().toLowerCase(),credential};
}
