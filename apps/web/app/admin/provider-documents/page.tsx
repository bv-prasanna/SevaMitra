"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ApiClient } from "@sevamitra/api-client";
import Feedback from "../../components/Feedback";

type DocumentRow = {
  id: string;
  applicationId: string;
  type: string;
  label?: string | null;
  status: string;
  expiresAt?: string | null;
  reviewNote?: string | null;
  category?: { id: string; name: string } | null;
  application: { provider: { fullName: string; businessName?: string | null } };
  replacesDocument?: { id: string; status: string; expiresAt?: string | null } | null;
  activities?: { id: string; action: string; createdAt: string; note?: string | null }[];
};
type WorkspaceAccess = { admin: boolean; adminPermissions?: string[] };

const api = new ApiClient(
  process.env.NEXT_PUBLIC_API_BASE_URL || "",
  () => typeof window !== "undefined" ? localStorage.getItem("sevamitra_token") || undefined : undefined,
);

export default function ProviderDocumentReviewPage() {
  const [items, setItems] = useState<DocumentRow[]>([]);
  const [allowed, setAllowed] = useState(false);
  const [filter, setFilter] = useState("PENDING");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setMessage("");
    try {
      const workspace = await api.get<WorkspaceAccess>("/auth/workspaces");
      const permitted = workspace.admin && (
        workspace.adminPermissions?.includes("*") ||
        workspace.adminPermissions?.includes("provider.onboarding.review")
      );
      setAllowed(Boolean(permitted));
      if (!permitted) {
        setItems([]);
        setMessage("Your account does not have provider onboarding review permission.");
        return false;
      }
      const query = "?status=" + encodeURIComponent(filter);
      const rows = await api.get<DocumentRow[]>("/provider-onboarding/applications/compliance-documents" + query);
      setItems(Array.isArray(rows) ? rows : []);
      return true;
    } catch (error) {
      setItems([]);
      setAllowed(false);
      setMessage(error instanceof Error ? error.message : "Unable to load compliance documents.");
      return false;
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => { void load(); }, [load]);

  async function download(row: DocumentRow) {
    try {
      const token = localStorage.getItem("sevamitra_token");
      if (!token) throw new Error("Sign in required");
      const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "").replace(/\/$/, "");
      const response = await fetch(
        base + `/api/v1/provider-onboarding/applications/${row.applicationId}/documents/${row.id}/download`,
        { headers: { Authorization: "Bearer " + token } },
      );
      if (!response.ok) throw new Error("Document is unavailable or access was denied.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "provider-evidence";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Download failed.");
    }
  }

  async function decide(row: DocumentRow, decision: "APPROVED" | "REJECTED") {
    if (busy) return;
    const note = notes[row.id]?.trim() || "";
    if (decision === "REJECTED" && !note) {
      setMessage("Enter a reason before rejecting a document.");
      return;
    }
    if (!window.confirm(`${decision === "APPROVED" ? "Approve" : "Reject"} this ${row.type} document?`)) return;
    setBusy(row.id);
    setMessage("");
    setNotice("");
    try {
      await api.post(`/provider-onboarding/applications/compliance-documents/${row.id}/review`, {
        decision,
        ...(note ? { reviewNote: note } : {}),
      });
      setNotes((current) => ({ ...current, [row.id]: "" }));
      const refreshed = await load();
      if (refreshed) setNotice(decision === "APPROVED"
        ? "Document approved. Eligible compliance-suspended offerings may now be restored."
        : "Document rejected. Applicable active service offerings have been suspended.");
      else setMessage("Decision submitted, but the queue could not be refreshed. Verify the current document status before retrying.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to review document.");
    } finally {
      setBusy(null);
    }
  }

  return <main><section className="workspace">
    <div className="workspaceTop">
      <div><div className="pill">Provider compliance</div><h1>Document review queue</h1>
        <p>Review private evidence, verify expiry and service-category scope, and approve valid renewals. Decisions are audited.</p>
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Link href="/admin" className="primary">Admin home</Link>
        <button type="button" disabled={loading || !!busy} onClick={() => void load()}>Refresh queue</button>
      </div>
    </div>
    {loading && <p role="status">Loading compliance documents…</p>}
    {message && <Feedback kind="error">{message}</Feedback>}
    {notice && <Feedback kind="success">{notice}</Feedback>}
    {allowed && <div style={{ display: "flex", gap: 12, alignItems: "center", margin: "18px 0" }}>
      <label htmlFor="document-filter">Status</label>
      <select id="document-filter" value={filter} onChange={(event) => setFilter(event.target.value)}>
        {["PENDING", "APPROVED", "REJECTED", "EXPIRED", "REPLACED"].map((value) =>
          <option value={value} key={value}>{value}</option>)}
      </select>
      <span>{items.length} document(s)</span>
    </div>}
    {allowed && items.length === 0 && <p>No documents match this filter.</p>}
    <div className="adminModules">
      {items.map((row) => <article key={row.id}>
        <h2>{row.type.replaceAll("_", " ")}</h2>
        <p><strong>{row.application.provider.businessName || row.application.provider.fullName}</strong></p>
        <p>Scope: {row.category?.name || "Provider-wide"}</p>
        <p>Status: {row.status} · Expires: {row.expiresAt ? new Date(row.expiresAt).toLocaleDateString() : "Not set"}</p>
        {row.label && <p>{row.label}</p>}
        {row.replacesDocument && <p>Renewal of {row.replacesDocument.id.slice(0, 8)} ({row.replacesDocument.status})</p>}
        {row.reviewNote && <p>Review note: {row.reviewNote}</p>}
        <button type="button" onClick={() => void download(row)}>Download private evidence</button>
        {row.status === "PENDING" && <>
          <label htmlFor={`review-note-${row.id}`}>Review note (required for rejection)</label>
          <textarea id={`review-note-${row.id}`} maxLength={1000} value={notes[row.id] || ""}
            onChange={(event) => setNotes((current) => ({ ...current, [row.id]: event.target.value }))} />
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" disabled={!!busy} onClick={() => void decide(row, "APPROVED")}>Approve document</button>
            <button type="button" disabled={!!busy} onClick={() => void decide(row, "REJECTED")}>Reject and suspend affected services</button>
          </div>
        </>}
        {row.activities?.length ? <details><summary>Audit history ({row.activities.length})</summary>
          {row.activities.map((activity) => <p key={activity.id}>{activity.action} · {new Date(activity.createdAt).toLocaleString()} {activity.note || ""}</p>)}
        </details> : null}
      </article>)}
    </div>
  </section></main>;
}
