import * as SecureStore from "expo-secure-store";
import {eventLocationHeaders} from "./event-location";
import {canReplayBookingDraft} from "./booking-pending";
import {shouldClearStoredSessionOnRefreshError} from "./session-policy";
import {ApiClient,extractOtpLoginTokens,type SessionTokenPair} from "@sevamitra/api-client";
import {
  clearOfflineQueue,
  clearOfflineQueueForOtherUsers,
  enqueueOfflineMutation,
  syncOfflineQueue,
  type OfflineMutation,
} from "./offline-queue";
import type {OfflineRole} from "./offline-queue-policy";

export const API_BASE=process.env.EXPO_PUBLIC_API_BASE_URL||"";
const KEY="sevamitra.mobile.session.v1";
const PENDING_BOOKING_KEY="sevamitra.pending-booking.v1";
type Stored=SessionTokenPair&{expiresAt:number;userId:string};
let refreshPending:Promise<Stored>|null=null;
let sessionGeneration=0;
let storageQueue:Promise<void>=Promise.resolve();
function queueStorageWrite(write:()=>Promise<void>):Promise<void>{
 const next=storageQueue.then(write,write);
 storageQueue=next.catch(()=>{});
 return next;
}

export async function saveSession(tokens:SessionTokenPair,userId:string):Promise<void>{
 if(!userId)throw new Error("Authenticated user ID missing");
 const stored:Stored={...tokens,userId,expiresAt:Date.now()+tokens.expiresIn*1000};
 // Switches to another account must remove any pending retry owned by someone else.
 await queueStorageWrite(async()=>{
  const raw=await SecureStore.getItemAsync(PENDING_BOOKING_KEY);
  if(raw){
   let owned=false;
   try{owned=canReplayBookingDraft(JSON.parse(raw),userId)}catch{/* stale draft */}
   if(!owned)await SecureStore.deleteItemAsync(PENDING_BOOKING_KEY);
  }
  await clearOfflineQueueForOtherUsers(userId);
  await SecureStore.setItemAsync(KEY,JSON.stringify(stored));
 });
}
async function loadSession():Promise<Stored|null>{
 const raw=await SecureStore.getItemAsync(KEY);
 if(!raw)return null;
 try {
  const x=JSON.parse(raw) as Stored;
  if(typeof x.accessToken!=="string"||!x.accessToken||typeof x.refreshToken!=="string"||!x.refreshToken||typeof x.expiresAt!=="number"||typeof x.userId!=="string"||!x.userId)throw new Error("corrupt");
  return x;
 }catch{await SecureStore.deleteItemAsync(KEY);return null}
}
async function refreshSession(session:Stored):Promise<Stored>{
 if(!refreshPending){
  const generation=sessionGeneration;
  refreshPending=(async()=>{
   try{
    const tokens=extractTokensFromRefresh(await new ApiClient(API_BASE).refresh({refreshToken:session.refreshToken}));
    await queueStorageWrite(async()=>{
      if(generation!==sessionGeneration)throw new Error("Session changed during refresh");
      await SecureStore.setItemAsync(KEY,JSON.stringify({...tokens,userId:session.userId,expiresAt:Date.now()+tokens.expiresIn*1000}));
    });
    if(generation!==sessionGeneration)throw new Error("Session changed during refresh");
    return {...tokens,userId:session.userId,expiresAt:Date.now()+tokens.expiresIn*1000};
   }catch(e){
     if(generation===sessionGeneration && shouldClearStoredSessionOnRefreshError(e))await queueStorageWrite(async()=>{
       if(generation===sessionGeneration)await SecureStore.deleteItemAsync(KEY);
     });
     throw e;
   }
  })().finally(()=>{refreshPending=null});
 }
 return refreshPending;
}
function extractTokensFromRefresh(value:unknown):SessionTokenPair{
 const t=value as Partial<SessionTokenPair>|null;
 if(!t||typeof t.accessToken!=="string"||!t.accessToken||typeof t.refreshToken!=="string"||!t.refreshToken||typeof t.expiresIn!=="number"||t.expiresIn<=0)throw new Error("Invalid refreshed session");
 return {accessToken:t.accessToken,refreshToken:t.refreshToken,expiresIn:t.expiresIn};
}
export async function requestWithSession<T=unknown>(
 method:"GET"|"POST"|"PATCH"|"PUT"|"DELETE",
 path:string,
 body?:unknown,
 idempotencyKey?:string,
):Promise<T>{
 if(!API_BASE)throw new Error("Service is temporarily unavailable. Please contact support.");
 let session=await loadSession();
 if(!session)throw new Error("Please sign in first");
 if(Date.now()>session.expiresAt-30000)session=await refreshSession(session);
 const geo=method==='GET'?{}:await eventLocationHeaders();
 const execute=(token:string)=>{
  const api=new ApiClient(API_BASE,()=>token);
  if(method==="GET")return api.get<T>(path);
  if(method==="POST")return api.post<T>(path,body,{headers:geo,...(idempotencyKey?{idempotencyKey}:{})});
  if(method==="PATCH")return api.patch<T>(path,body,{headers:geo,...(idempotencyKey?{idempotencyKey}:{})});
  if(method==="PUT")return api.put<T>(path,body,{headers:geo,...(idempotencyKey?{idempotencyKey}:{})});
  return api.delete<T>(path,{headers:geo,...(idempotencyKey?{idempotencyKey}:{})});
 };
 try{return await execute(session.accessToken)}
 catch(e){if((e as {status?:number}).status!==401)throw e;const renewed=await refreshSession(session);return execute(renewed.accessToken)}
}
export async function saveLoginResponse(value:unknown){
 const tokens=extractOtpLoginTokens(value);
 const userId=(value as {user?:{id?:unknown}}|null)?.user?.id;
 if(typeof userId!=="string"||!userId)throw new Error("Invalid login identity");
 sessionGeneration++;
 await saveSession(tokens,userId);
}
/** Offline-safe identity binding for user-scoped pending drafts. */
export async function sessionUserId():Promise<string|null>{
 return (await loadSession())?.userId??null;
}
export async function signOut():Promise<void>{
 sessionGeneration++;
 const s=await loadSession();
 await queueStorageWrite(async()=>{
   await SecureStore.deleteItemAsync(KEY);
   // Do not carry an offline booking draft into another user's session.
   await SecureStore.deleteItemAsync(PENDING_BOOKING_KEY);
   await clearOfflineQueue();
 });
 if(s&&API_BASE)try{await new ApiClient(API_BASE).logout({refreshToken:s.refreshToken})}catch{/* already signed out locally */}
}

export type OfflineMutationResult<T> =
 | { queued: false; value: T }
 | { queued: true; entry: OfflineMutation };

/** Queue only allowlisted repeatable profile/configuration updates after a connectivity failure. */
export async function requestWithSessionOrQueue<T=unknown>(
 method:"PATCH"|"PUT",
 path:string,
 body:unknown,
 role:OfflineRole,
):Promise<OfflineMutationResult<T>>{
 try{
  return {queued:false,value:await requestWithSession<T>(method,path,body)};
 }catch(error){
  const status=(error as {status?:number})?.status;
  const retryable=status===0||status===408||status===425||status===429||(typeof status==="number"&&status>=500);
  if(!retryable)throw error;
  const userId=await sessionUserId();
  if(!userId)throw error;
  const normalizedBody=body===undefined?body:JSON.parse(JSON.stringify(body)) as unknown;
  const entry=await enqueueOfflineMutation({ownerUserId:userId,role,method,path,body:normalizedBody});
  return {queued:true,entry};
 }
}

/** Sync is sequential and role-scoped. The API remains the final authorization authority. */
export async function syncOfflineChanges(role:OfflineRole){
 const userId=await sessionUserId();
 if(!userId)return {examined:0,sent:0,retried:0,conflicts:0,blocked:0,skipped:0};
 return syncOfflineQueue(userId,role,async entry=>{
  if(await sessionUserId()!==userId)throw Object.assign(new Error("Account changed before this update could sync."),{status:403});
  await requestWithSession(entry.method,entry.path,entry.body,entry.idempotencyKey);
 });
}

/** Navigation is derived from an authenticated server-side IAM/profile check.
 * This is only a menu hint. Every API endpoint independently enforces access.
 */
export type WorkspaceEntitlements={
 customer:boolean;provider:boolean;agent:boolean;admin:boolean;
 canJoinProvider:boolean;canJoinAgent:boolean;
 providerStatus:string|null;agentStatus:string|null;
};
export async function myWorkspaces():Promise<WorkspaceEntitlements>{
 return requestWithSession<WorkspaceEntitlements>("GET","/auth/workspaces");
}
export async function initialWorkspace():Promise<"/admin"|"/provider"|"/agent"|"/customer">{
 const roles=await myWorkspaces();
 if(roles.admin)return "/admin";
 if(roles.provider)return "/provider";
 if(roles.agent)return "/agent";
 return "/customer";
}
