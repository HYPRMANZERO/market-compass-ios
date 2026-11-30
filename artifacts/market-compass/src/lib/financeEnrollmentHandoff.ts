/** Read-only signed migration handoff compatibility check.
 * Trust the SPKI fingerprint from an independent owner-local setup, NEVER
 * from the same envelope or a remote response. No enrollment or queue writes.
 * Current transport snapshot and session must be verified by the caller.
 */
import {checkEnrollmentVaultBinding,type FinanceEnrollmentEvidence} from './financeEnrollmentBinding.ts';
import type {FinanceSnapshot} from './financeSyncClient.ts';
import type {EncryptedRecord} from './localVault.ts';
const HASH=/^[a-f0-9]{64}$/,TOKEN=/^[A-Za-z0-9_-]{64,128}$/,MAX_TTL=900000;
const invalid=()=>{throw Error('Enrollment handoff unavailable or expired; keep pending changes.');};
const encoder=new TextEncoder();
const sha=async(value:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',value))).map(x=>x.toString(16).padStart(2,'0')).join('');
const bytes=(s:string)=>encoder.encode(s).buffer as ArrayBuffer;
function rawSignature(s:string):ArrayBuffer{
 if(typeof s!=='string'||! /^[A-Za-z0-9_-]{86}$/.test(s))return invalid();
 const text=atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==');
 if(text.length!==64||btoa(text).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')!==s)return invalid();
 return Uint8Array.from(text,c=>c.charCodeAt(0)).buffer as ArrayBuffer;
}
type Envelope={payload:string;signature:string};
type SignedPayload={schema:'finance-enrollment-handoff-v1';keyFingerprint:string;recipientHash:string;issuedAt:number;expiresAt:number;evidence:FinanceEnrollmentEvidence};
export async function checkSignedEnrollmentBinding({envelope,trustedSpki,trustedFingerprint,credential,snapshot,password,isActive,read,clock=Date.now}:{
 envelope:Envelope;trustedSpki:ArrayBuffer;trustedFingerprint:string;credential:string;snapshot:FinanceSnapshot;
 password:string;isActive:()=>boolean;read?:()=>Promise<EncryptedRecord|null>;clock?:()=>number;
}){
 if(!isActive()||!envelope||Object.keys(envelope).sort().join(',')!=='payload,signature'||
 typeof envelope.payload!=='string'||envelope.payload.length>4096||
 typeof trustedFingerprint!=='string'||!HASH.test(trustedFingerprint)||!(trustedSpki instanceof ArrayBuffer)||
 trustedSpki.byteLength<1||trustedSpki.byteLength>256||typeof credential!=='string'||!TOKEN.test(credential))return invalid();
 // Copy inputs across asynchronous checks to prevent changing the verified key
 // or swapping the signed text between verification and parsing.
 const spki=trustedSpki.slice(0),payloadText=envelope.payload,signature=rawSignature(envelope.signature);
 if(await sha(spki)!==trustedFingerprint)return invalid();
 const key=await crypto.subtle.importKey('spki',spki,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,signature,bytes(payloadText)))return invalid();
 const payload=JSON.parse(payloadText) as SignedPayload;
 if(!payload||Object.keys(payload).sort().join(',')!=='evidence,expiresAt,issuedAt,keyFingerprint,recipientHash,schema'||
 payload.schema!=='finance-enrollment-handoff-v1'||payload.keyFingerprint!==trustedFingerprint||
 payload.recipientHash!==await sha(bytes(credential))||!Number.isSafeInteger(payload.issuedAt)||payload.issuedAt<1||
 !Number.isSafeInteger(payload.expiresAt)||payload.expiresAt-payload.issuedAt<1000||payload.expiresAt-payload.issuedAt>MAX_TTL)return invalid();
 const active=()=>{const now=clock();return isActive()&&Number.isSafeInteger(now)&&now>=payload.issuedAt&&now<payload.expiresAt;};
 if(!active())return invalid();
 const result=await checkEnrollmentVaultBinding({evidence:payload.evidence,snapshot,password,isActive:active,read});
 if(!active())return invalid();
 return result;
}
