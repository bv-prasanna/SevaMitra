"use client";
import {useCallback,useEffect,useState} from "react";
import Feedback from "../../components/Feedback";
import ConfirmDialog from "../../components/ConfirmDialog";
import {ApiClient} from "@sevamitra/api-client";

type Flag={key:string;enabled:boolean;reason:string;updatedBy:string;updatedAt:string;expiresAt?:string|null};
type Change={id:string;key:string;enabled:boolean;reason:string;status:"PENDING"|"APPROVED"|"REJECTED";requestedById:string;reviewedById?:string|null;createdAt:string;expiresAt?:string|null;reviewNote?:string|null};
type WorkspaceAccess={admin:boolean;adminPermissions?:string[]};
const api=new ApiClient(process.env.NEXT_PUBLIC_API_BASE_URL||"",
 ()=>typeof window!=="undefined"?localStorage.getItem("sevamitra_token")||undefined:undefined);
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validControlKey(key:string){
 if(key==="bookings.enabled"||key==="pilot.enabled")return true;
 const segments=key.split(".");
 return segments.length===3&&(segments[0]==="service"||segments[0]==="geography")&&idPattern.test(segments[1]??"")&&segments[2]==="enabled";
}
const EXAMPLES=[
 {key:"bookings.enabled",hint:"false temporarily stops all new bookings"},
 {key:"pilot.enabled",hint:"true restricts bookings to expressly enabled geography UUIDs"},
 {key:"service.<uuid>.enabled",hint:"false disables new bookings for a service UUID"},
 {key:"geography.<uuid>.enabled",hint:"true allows a pilot town/village UUID; false blocks it"},
];
export default function RuntimeFlags(){
 const[flags,setFlags]=useState<Flag[]>([]);
 const[requests,setRequests]=useState<Change[]>([]);
 const[key,setKey]=useState("bookings.enabled");
 const[enabled,setEnabled]=useState(false);
 const[reason,setReason]=useState("");
 const[expiresAt,setExpiresAt]=useState("");
 const[reviewReason,setReviewReason]=useState("");
 const[busy,setBusy]=useState(false);
 const[loading,setLoading]=useState(true);
 const[notice,setNotice]=useState("");
 const[error,setError]=useState("");
 const[confirming,setConfirming]=useState(false);
 const[canManage,setCanManage]=useState(false);
 const load=useCallback(async():Promise<boolean>=>{
  setLoading(true);setError("");
  try{
   const access=await api.get<WorkspaceAccess>("/auth/workspaces");
   const permissions=access.adminPermissions??[];
   const canView=access.admin&&(permissions.includes("*")||permissions.includes("runtime-flags.view"));
   const manage=access.admin&&(permissions.includes("*")||(permissions.includes("runtime-flags.view")&&permissions.includes("runtime-flags.manage")));
   setCanManage(canView&&manage);
   if(!canView){setCanManage(false);setFlags([]);setRequests([]);setError("Your account does not have permission to view runtime flags.");return false}
   const [rows,pending]=await Promise.all([
    api.get<Flag[]>("/runtime-flags"),
    api.get<Change[]>("/runtime-flags/requests",{query:{status:"PENDING"}}),
   ]);
   setFlags(Array.isArray(rows)?rows:[]);setRequests(Array.isArray(pending)?pending:[]);return true;
  }catch(e){setFlags([]);setRequests([]);setCanManage(false);setError(e instanceof Error?e.message:"Could not load runtime flags. Check permission and retry.");return false}
  finally{setLoading(false)}
 },[]);
 useEffect(()=>{void load()},[load]);
 function save(){
  const normalized=key.trim().toLowerCase();
  setNotice("");setError("");
  if(!validControlKey(normalized)){setError("Use bookings.enabled, pilot.enabled, service.<valid UUID>.enabled or geography.<valid UUID>.enabled.");return}
  if(reason.trim().length<8){setError("Enter an operational reason of at least eight characters.");return}
  if(expiresAt&&new Date(expiresAt).getTime()<=Date.now()){setError("Expiry must be in the future.");return}
  setConfirming(true);
 }
 async function submitProposal(){
  const normalized=key.trim().toLowerCase();
  setConfirming(false);
  if(!validControlKey(normalized)||reason.trim().length<8){setError("Invalid control or audit reason. Nothing was changed.");return}
  setBusy(true);setError("");setNotice("");
  try{
   await api.put(`/runtime-flags/${encodeURIComponent(normalized)}`,{
    enabled,reason:reason.trim(),...(expiresAt?{expiresAt:new Date(expiresAt).toISOString()}:{})
   });
   setReason("");setExpiresAt("");const confirmed=await load();
   if(confirmed)setNotice("Proposal submitted. The live flag remains unchanged until a different authorized operator approves it.");
   else setError("Proposal submitted, but the latest state could not be confirmed. Do not resubmit blindly.");
  }catch(e){setError(e instanceof Error?e.message:"Could not submit the proposal.")}
  finally{setBusy(false)}
 }
 async function review(id:string,decision:"approve"|"reject"){
  if(decision==="reject"&&reviewReason.trim().length<8){setError("Enter a rejection reason of at least eight characters.");return}
  setBusy(true);setError("");setNotice("");
  try{
   if(decision==="approve")await api.post(`/runtime-flags/requests/${id}/approve`);
   else await api.post(`/runtime-flags/requests/${id}/reject`,{reason:reviewReason.trim()});
   setReviewReason("");const confirmed=await load();
   if(confirmed)setNotice(decision==="approve"?"Proposal approved and applied.":"Proposal rejected; the effective flag was not changed.");
  }catch(e){setError(e instanceof Error?e.message:"Could not review this proposal.")}
  finally{setBusy(false)}
 }
 return <main>
  <section className="workspace">
   <div className="workspaceTop"><div><div className="pill">Restricted operations</div><h1>Pilot and emergency controls</h1>
    <p>Operational switches require a separate requester and reviewer. Proposals do not affect live booking eligibility until approved.</p></div>
    <button disabled={busy||loading} onClick={()=>void load()}>{loading?"Loading…":"Refresh controls"}</button></div>
   <p><strong>Emergency:</strong> submit a proposal to disable <code>bookings.enabled</code>. A second authorized operator must approve it. Existing bookings and financial obligations remain active.</p>
   {error&&<Feedback kind="error">{error}</Feedback>}{notice&&<Feedback kind="success">{notice}</Feedback>}
   {canManage&&<article style={{maxWidth:720}}>
    <h2>Propose a change</h2>
    <label htmlFor="flag-key">Flag key</label>
    <input id="flag-key" value={key} onChange={e=>setKey(e.target.value)} maxLength={128} placeholder="bookings.enabled"/>
    <label htmlFor="flag-enabled">Desired value</label>
    <select id="flag-enabled" value={String(enabled)} onChange={e=>setEnabled(e.target.value==="true")}>
     <option value="false">Disabled (false)</option><option value="true">Enabled (true)</option>
    </select>
    <label htmlFor="flag-reason">Reason (required for audit)</label>
    <input id="flag-reason" value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder="Why is this operational change required?"/>
    <label htmlFor="flag-expiry">Optional expiry</label>
    <input id="flag-expiry" type="datetime-local" value={expiresAt} onChange={e=>setExpiresAt(e.target.value)}/>
    <button disabled={busy||reason.trim().length<8||!validControlKey(key.trim().toLowerCase())} className="primary" onClick={save}>Review proposed change</button>
   </article>}
   {!canManage&&<p role="status">Read-only access. You can review current overrides but cannot propose or review changes.</p>}
   <h2>Pending approval</h2>
   {!loading&&!requests.length&&<div className="uatEmptyState"><h3>No pending proposals</h3><p>There are no runtime flag changes awaiting review.</p></div>}
   <div className="adminModules">{requests.map(x=><article key={x.id}>
    <h3>{x.key}</h3><p><span className="uatBadge" data-state={x.enabled?"active":"inactive"}>{x.enabled?"Enable":"Disable"}</span></p>
    <p>Reason: {x.reason}</p><p>Requested by: {x.requestedById}</p><p>Submitted: {new Date(x.createdAt).toLocaleString()}</p>
    {x.expiresAt&&<p>Expires: {new Date(x.expiresAt).toLocaleString()}</p>}
    {canManage&&<div className="buttonRow"><button disabled={busy} className="primary" onClick={()=>void review(x.id,"approve")}>Approve and apply</button><button disabled={busy||reviewReason.trim().length<8} onClick={()=>void review(x.id,"reject")}>Reject</button></div>}
   </article>)}</div>
   {canManage&&requests.length>0&&<div style={{maxWidth:720}}><label htmlFor="review-reason">Rejection reason (required when rejecting)</label><input id="review-reason" value={reviewReason} onChange={e=>setReviewReason(e.target.value)} maxLength={500} placeholder="Explain why the proposed change is rejected."/></div>}
   <h2>Current overrides</h2>
   {!loading&&!error&&!flags.length&&<div className="uatEmptyState"><h3>No overrides are set</h3><p>Normal eligibility rules apply.</p></div>}
   <div className="adminModules">{flags.map(x=><article key={x.key}>
     <h3>{x.key}</h3><p><span className="uatBadge" data-state={x.enabled?"active":"inactive"}>{x.enabled?"Enabled":"Disabled"}</span></p>
     <p>Reason: {x.reason}</p><p>By: {x.updatedBy}</p><p>Updated: {new Date(x.updatedAt).toLocaleString()}</p>
     {x.expiresAt&&<p>Expires: {new Date(x.expiresAt).toLocaleString()}</p>}
     {canManage&&<button onClick={()=>{setKey(x.key);setEnabled(!x.enabled);setReason("Rollback proposal: restore prior operational value");setExpiresAt("")}}>Prepare rollback proposal</button>}
    </article>)}</div>
   <h2>Supported control keys</h2>
   <ul>{EXAMPLES.map(x=><li key={x.key}><code>{x.key}</code> — {x.hint}</li>)}</ul>
   <p>Pilot mode denies geographies not explicitly enabled. Expired overrides are ignored and existing eligibility defaults apply. Switches affect new bookings only; no existing booking is cancelled.</p>
   {confirming&&<ConfirmDialog title="Submit runtime flag proposal" description={`Propose ${key.trim().toLowerCase()} = ${enabled?"ENABLED":"DISABLED"}? This will not affect the live setting until a different operator approves it. Reason: ${reason.trim()}`} confirmLabel="Submit proposal" danger={!enabled} busy={busy} onCancel={()=>setConfirming(false)} onConfirm={()=>void submitProposal()}/>}
  </section>
 </main>;
}
