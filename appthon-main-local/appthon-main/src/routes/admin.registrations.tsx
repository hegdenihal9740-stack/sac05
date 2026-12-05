import { createFileRoute } from "@tanstack/react-router";
import { FileDown, FileSpreadsheet, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useAdmin } from "@/components/admin/AdminContext";
import { Info, LoadState, PageTitle, Panel, StatusActions, StatusBadge, btnGhost, downloadBlob, fmtDate, fmtDay, inputSm } from "@/components/admin/ui";
import { attendanceStats, collegeCounts, duplicateContacts, filterRegistrations, REGISTRATION_EXPORT_HEADERS, registrationExportRows } from "@/lib/admin-logic";
import { REG_STATUSES, type AdminRegistration, type Person, type RegistrationDocument, type RegistrationDocumentRole, type RegStatus } from "@/lib/admin-types";
import { getRegistrationDocumentUrl, getRegistrationDocuments } from "@/lib/admin-panel.functions";
import type { RegistrationPhotoAttachment } from "@/lib/registration-pdf";
import { cn } from "@/lib/utils";
import { useServerFn } from "@tanstack/react-start";
import { PHP_API_BASE_URL, phpApiResourceUrl } from "@/lib/php-api-url";

type S = { status?: string | undefined; q?: string | undefined; id?: string | undefined };
export const Route = createFileRoute("/admin/registrations")({
  validateSearch: (s: Record<string, unknown>): S => ({
    ...(typeof s["status"] === "string" ? { status: s["status"] } : {}),
    ...(typeof s["q"] === "string" ? { q: s["q"] } : {}),
    ...(typeof s["id"] === "string" ? { id: s["id"] } : {}),
  }),
  component: Registrations,
});

const FILTERS = ["all", ...REG_STATUSES] as const;

type DocumentListLoader = (options: { data: { registrationId: string } }) => Promise<{ documents: RegistrationDocument[] }>;
type DocumentUrlLoader = (options: { data: { registrationId: string; role: RegistrationDocumentRole } }) => Promise<{
  ok: boolean;
  url?: string;
  error?: string;
}>;

async function prepareRegistrationPhotoAttachments(
  registrations: AdminRegistration[],
  loadDocuments: DocumentListLoader,
  loadDocumentUrl: DocumentUrlLoader,
): Promise<RegistrationPhotoAttachment[]> {
  const attachments: RegistrationPhotoAttachment[] = [];
  for (const registration of registrations) {
    const { documents } = await loadDocuments({ data: { registrationId: registration.id } });
    for (const uploadedDocument of documents) {
      if (
        !uploadedDocument.available ||
        (uploadedDocument.role !== "leader-photo" && uploadedDocument.role !== "partner-photo")
      ) continue;
      const result = await loadDocumentUrl({ data: { registrationId: registration.id, role: uploadedDocument.role } });
      if (!result.ok || !result.url) {
        throw new Error(result.error || `Could not retrieve ${uploadedDocument.label} for ${registration.code}.`);
      }

      const url = new URL(phpApiResourceUrl(result.url), window.location.origin);
      const apiOrigin = new URL(PHP_API_BASE_URL, window.location.origin).origin;
      if (url.origin !== apiOrigin) throw new Error("A registration document URL was invalid.");
      const response = await fetch(url, { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error(`Could not download ${uploadedDocument.label} for ${registration.code}.`);
      let blob = await response.blob();
      let mimeType = blob.type.split(";")[0]?.toLowerCase() || "";

      if (mimeType === "image/webp") {
        const bitmap = await createImageBitmap(blob);
        try {
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const context = canvas.getContext("2d");
          if (!context) throw new Error(`Could not convert ${uploadedDocument.label} for ${registration.code}.`);
          context.drawImage(bitmap, 0, 0);
          blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((converted) => converted ? resolve(converted) : reject(new Error("Could not convert an uploaded image.")), "image/png");
          });
          mimeType = "image/png";
        } finally {
          bitmap.close();
        }
      }

      if (mimeType !== "image/jpeg" && mimeType !== "image/png") {
        throw new Error(`Unsupported file format for ${uploadedDocument.label} on ${registration.code}.`);
      }
      attachments.push({
        registrationCode: registration.code,
        label: uploadedDocument.label,
        mimeType,
        bytes: await blob.arrayBuffer(),
      });
    }
  }
  return attachments;
}

async function downloadRegistrationPdf(
  name: string,
  registrations: AdminRegistration[],
  submittedRegistrationIds: ReadonlySet<string>,
  loadDocuments: DocumentListLoader,
  loadDocumentUrl: DocumentUrlLoader,
) {
  const attachments = await prepareRegistrationPhotoAttachments(registrations, loadDocuments, loadDocumentUrl);
  const { appendRegistrationPhotosPdf, createRegistrationsPdf } = await import("@/lib/registration-pdf");
  const basePdf = createRegistrationsPdf(registrations, submittedRegistrationIds);
  const buffer = await appendRegistrationPhotosPdf(basePdf, attachments);
  downloadBlob(name, new Blob([buffer], { type: "application/pdf" }));
}

function useRegistrationPdfExport() {
  const loadDocuments = useServerFn(getRegistrationDocuments);
  const loadDocumentUrl = useServerFn(getRegistrationDocumentUrl);
  return (name: string, registrations: AdminRegistration[], submittedRegistrationIds: ReadonlySet<string>) =>
    downloadRegistrationPdf(name, registrations, submittedRegistrationIds, loadDocuments, loadDocumentUrl);
}

function Registrations() {
  const { data, actions } = useAdmin();
  const exportRegistrationPdf = useRegistrationPdfExport();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const status = (FILTERS as readonly string[]).includes(search.status ?? "") ? (search.status as RegStatus | "all") : "all";
  const q = search.q ?? "";
  useEffect(() => {
    setSelectedIds(new Set());
  }, [q, status]);
  if (!data) return <><PageTitle num="02" title="Registrations" /><LoadState /></>;
  const list = filterRegistrations(data.registrations, status, q);
  const selected = list.filter((registration) => selectedIds.has(registration.id));
  const allShownSelected = list.length > 0 && selected.length === list.length;
  const submittedRegistrationIds = new Set(data.projects.map((project) => project.registrationId));
  const dupes = duplicateContacts(data.registrations);
  const colleges = collegeCounts(data.registrations);
  const att = attendanceStats(data.registrations);
  const exportPdf = async () => {
    try {
      await exportRegistrationPdf(`appthon-registrations-${status}.pdf`, list, submittedRegistrationIds);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the PDF export.");
    }
  };
  const exportExcel = async () => {
    try {
      const { default: ExcelJS } = await import("exceljs");
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet("Registrations");
      worksheet.columns = REGISTRATION_EXPORT_HEADERS.map((header, index) => ({
        header,
        key: `field${index}`,
        width: Math.min(Math.max(header.length + 2, 14), 30),
      }));
      worksheet.addRows(registrationExportRows(list, submittedRegistrationIds));
      worksheet.views = [{ state: "frozen", ySplit: 1 }];
      if (list.length) {
        worksheet.autoFilter = {
          from: { row: 1, column: 1 },
          to: { row: list.length + 1, column: REGISTRATION_EXPORT_HEADERS.length },
        };
      }
      worksheet.getRow(1).font = { bold: true };
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      downloadBlob(`appthon-registrations-${status}.xlsx`, blob);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the Excel export.");
    }
  };
  const toggle = (id: string) => navigate({
    search: (previous) => ({ ...previous, id: search.id === id ? undefined : id }),
    replace: true,
    resetScroll: false,
  });
  const setStatus = async (id: string, code: string, next: RegStatus) => {
    if (pendingId || bulkBusy || !window.confirm(`Change registration ${code} status to ${next}?`)) return;
    setPendingId(id);
    try { await actions.setRegStatus(id, next); } finally { setPendingId(null); }
  };
  const toggleAllShown = () => {
    if (!allShownSelected) {
      const hiddenSelectionCount = Array.from(selectedIds).filter((id) => !list.some((registration) => registration.id === id)).length;
      if (hiddenSelectionCount + list.length > 100) {
        toast.error("Select no more than 100 registrations at a time.");
        return;
      }
    }
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (allShownSelected) list.forEach((registration) => next.delete(registration.id));
      else list.forEach((registration) => next.add(registration.id));
      return next;
    });
  };
  const setBulkStatus = async (next: RegStatus) => {
    if (!selected.length || pendingId || bulkBusy || !window.confirm(`Change ${selected.length} registration statuses to ${next}?`)) return;
    setBulkBusy(true);
    try {
      if (await actions.setRegStatuses(selected.map((registration) => registration.id), next)) {
        setSelectedIds(new Set());
      }
    } finally {
      setBulkBusy(false);
    }
  };
  return (
    <>
      <PageTitle num="02" title="Registrations" intro={`${list.length} shown of ${data.registrations.length} total`}>
        <button onClick={() => void exportPdf()} disabled={!list.length} className={btnGhost}><FileDown className="size-4" aria-hidden />PDF</button>
        <button onClick={() => void exportExcel()} disabled={!list.length} className={btnGhost}><FileSpreadsheet className="size-4" aria-hidden />Excel (.xlsx)</button>
      </PageTitle>
      <p className="mb-4 text-xs text-muted-foreground">PDF exports include uploaded team photos, not college ID cards; Excel exports include student and project details. Store downloads securely.</p>
      <div className="mb-4 grid gap-3 md:grid-cols-[auto_minmax(0,1fr)] md:items-center">
        <div className="relative min-w-0">
          <div role="tablist" aria-label="Status filter" className="no-scrollbar flex gap-1 overflow-x-auto whitespace-nowrap pb-1 md:flex-wrap md:overflow-visible">
            {FILTERS.map((f) => (
              <button key={f} role="tab" aria-selected={status === f} onClick={() => navigate({ search: (p) => ({ ...p, status: f }), resetScroll: false })}
                className={cn("eyebrow shrink-0 rounded-t-md border border-b-2 px-3 py-1.5 text-[0.66rem] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary", status === f ? "border-border border-b-primary bg-card text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                {f} <span className="opacity-60">{f === "all" ? data.registrations.length : data.registrations.filter((r) => r.status === f).length}</span>
              </button>
            ))}
          </div>
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-background to-transparent md:hidden" />
        </div>
        <label className="relative block"><span className="sr-only">Search registrations</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input type="search" name="registration-search" value={q} placeholder="Search ID, name, project or college" className={cn(inputSm, "pl-9")} onChange={(e) => navigate({ search: (p) => ({ ...p, q: e.target.value || undefined }), replace: true, resetScroll: false })} />
        </label>
      </div>
      {list.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-border bg-card p-3 text-sm">
          <label className="mr-auto inline-flex items-center gap-2 font-medium">
            <input type="checkbox" name="select-all-registrations" checked={allShownSelected} onChange={toggleAllShown} disabled={bulkBusy || list.length > 100} aria-label={`Select all ${list.length} shown registrations`} />
            Select all shown ({list.length})
          </label>
          {selected.length > 0 && (
            <>
              <span>{selected.length} selected</span>
              {(["approved", "rejected"] as const).map((next) => (
                <button key={next} type="button" disabled={bulkBusy || !!pendingId} onClick={() => void setBulkStatus(next)} className={cn(btnGhost, "capitalize")}>
                  Mark {next}
                </button>
              ))}
              <button type="button" disabled={bulkBusy} onClick={() => setSelectedIds(new Set())} className={btnGhost}>Clear</button>
            </>
          )}
        </div>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Present", att.present, "text-emerald-700"], ["Absent", att.absent, "text-red-700"], ["Not marked", att.unmarked, "text-muted-foreground"], ["Full teams present", att.fullTeams, "text-primary"]].map(([l, v, c]) => (
          <div key={l as string} className="rounded-lg border border-border bg-card p-3"><p className="eyebrow text-[0.6rem] text-muted-foreground">{l}</p><p className={cn("mt-1 font-display text-3xl", c as string)}>{v}</p></div>
        ))}
      </div>
      {(dupes.size > 0 || colleges.length > 0) && (
        <div className="mb-4 grid gap-3 md:grid-cols-2">
          {dupes.size > 0 && <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{dupes.size} registrations share an email or phone number with another team. They're marked "Possible duplicate" below.</p>}
          {colleges.length > 0 && (
            <details className="rounded-md border border-border bg-card p-3 text-sm">
              <summary className="cursor-pointer font-medium">Teams by college ({colleges.length})</summary>
              <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto">
                {colleges.map((c) => <li key={c.college} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3"><span className="min-w-0 truncate">{c.college}</span><span className="font-medium">{c.count}</span></li>)}
              </ul>
            </details>
          )}
        </div>
      )}
      {list.length === 0 ? <Panel><p className="text-sm text-muted-foreground">{data.registrations.length ? "No registrations match these filters." : "No registrations yet."}</p></Panel> : (
        <div className="space-y-4">
          {list.map((r) => (
            <RegistrationCard
              key={r.id}
              r={r}
              expanded={search.id === r.id}
              busy={pendingId === r.id || bulkBusy}
              duplicate={dupes.has(r.id)}
              hasProject={data.projects.find((p) => p.registrationId === r.id)?.id ?? null}
              onToggle={() => toggle(r.id)}
              onSet={(next) => setStatus(r.id, r.code, next)}
            />
          ))}
        </div>
      )}
    </>
  );
}

function SummaryField({ label, value, className }: { label: string; value: string | null; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="eyebrow text-[0.6rem] text-muted-foreground">{label}</p>
      <p className={cn("mt-1 break-words text-sm", !value && "italic text-muted-foreground")}>{value || "Not provided"}</p>
    </div>
  );
}

function RegistrationCard({ r, expanded, busy, duplicate, hasProject, onToggle, onSet }: {
  r: AdminRegistration;
  duplicate: boolean;
  expanded: boolean;
  busy: boolean;
  hasProject: string | null;
  onToggle: () => void;
  onSet: (status: RegStatus) => Promise<void>;
}) {
  const exportRegistrationPdf = useRegistrationPdfExport();
  const detailsId = `registration-details-${r.id}`;
  const downloadPdf = async () => {
    try {
      await exportRegistrationPdf(
        `appthon-registration-${r.code}.pdf`,
        [r],
        hasProject ? new Set([r.id]) : new Set(),
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the PDF export.");
    }
  };

  return (
    <article className="overflow-hidden rounded-lg border border-border bg-card shadow-[var(--shadow-soft)]">
      <div className="flex min-w-0 flex-col lg:flex-row lg:items-stretch">
        <button type="button" aria-expanded={expanded} aria-controls={detailsId} onClick={onToggle} className="min-w-0 flex-1 p-4 text-left transition-colors hover:bg-lavender/40 sm:p-5">
          <span className="mb-4 flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block break-words font-display text-2xl">{r.leader.name ?? "Not provided"}</span>
              {r.partner.name && <span className="mt-0.5 block text-xs text-muted-foreground">with {r.partner.name}</span>}
            </span>
            <span className="flex shrink-0 flex-wrap items-center justify-end gap-2">{duplicate && <span className="eyebrow rounded-sm border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[0.62rem] text-amber-800">Possible duplicate</span>}<StatusBadge status={r.status} /></span>
          </span>
          <span className="grid gap-x-5 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">
            <SummaryField label="Registration ID" value={r.code} />
            <SummaryField label="Project" value={r.project.title} />
            <SummaryField label="Category" value={r.category} />
            <SummaryField label="College" value={r.leader.college} />
            <SummaryField label="Email" value={r.leader.email} />
            <SummaryField label="Mobile" value={r.leader.phone} />
            <SummaryField label="Registered" value={fmtDay(r.createdAt)} />
          </span>
          <span className="mt-4 block text-xs font-medium text-primary">{expanded ? "Collapse registration details" : "View complete registration details"}</span>
        </button>
        <div className="flex shrink-0 flex-col justify-center gap-3 border-t border-border bg-lavender/30 p-4 lg:w-[190px] lg:border-l lg:border-t-0">
          <p className="eyebrow text-[0.6rem] text-muted-foreground">Registration decision</p>
          <StatusActions status={r.status} busy={busy} onSet={onSet} />
          <p className="eyebrow mt-2 text-[0.6rem] text-muted-foreground">Attendance</p>
          <AttendanceRow id={r.id} who="leader" name={r.leader.name ?? "Leader"} value={r.leaderPresent} />
          <AttendanceRow id={r.id} who="partner" name={r.partner.name ?? "Partner"} value={r.partnerPresent} />
        </div>
      </div>
      {expanded && <div id={detailsId} className="border-t border-border bg-lavender/20 p-4 sm:p-5"><ExpandedDetails r={r} hasProject={hasProject} onDownload={() => void downloadPdf()} /></div>}
    </article>
  );
}

function PersonCard({ title, p }: { title: string; p: Person }) {
  const yn = (b: boolean | null) => (b == null ? null : b ? "Yes — declared UG student" : "No");
  return (
    <Panel title={title} className="shadow-none">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Info label="Name" value={p.name} /><Info label="Role" value={p.role} /><Info label="Email" value={p.email} /><Info label="Mobile" value={p.phone} />
        <Info label="College" value={p.college} /><Info label="Degree" value={p.degree} /><Info label="Department" value={p.department} /><Info label="Year" value={p.year} />
        <Info label="City" value={p.city} /><Info label="State" value={p.state} /><Info label="UG eligibility" value={yn(p.ugEligible)} />
      </dl>
    </Panel>
  );
}

function ExpandedDetails({ r, hasProject, onDownload }: { r: AdminRegistration; hasProject: string | null; onDownload: () => void }) {
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button type="button" onClick={onDownload} className={cn(btnGhost, "gap-1.5")}><FileDown className="size-4" aria-hidden />Download PDF</button>
      </div>
      <RegistrationFields r={r} hasProject={!!hasProject} includeDocuments />
    </div>
  );
}

function RegistrationFields({ r, hasProject, includeDocuments = false }: { r: AdminRegistration; hasProject: boolean; includeDocuments?: boolean }) {
  const yes = (b: boolean | null, at: string | null) => (b == null ? null : b ? `Accepted${at ? ` · ${fmtDate(at)}` : ""}` : "Not accepted");
  const attendance = (present: boolean | null) => present == null ? "Not marked" : present ? "Present" : "Absent";
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <PersonCard title="Team leader" p={r.leader} />
      <PersonCard title="Team member" p={r.partner} />
      <Panel title="Project information" className="shadow-none lg:col-span-2">
        <dl className="grid gap-4 sm:grid-cols-2">
          <Info label="Project title" value={r.project.title} /><Info label="Category / theme" value={r.category} />
          <Info label="Problem statement" value={r.project.problem} /><Info label="Description" value={r.project.description} />
          <Info label="Innovation & uniqueness" value={r.project.innovation} /><Info label="Technology" value={r.project.technology} />
          <Info label="Development stage" value={r.project.stage} />
          <Info label="Project demonstration" value={r.project.demo && <a className="text-primary underline" href={r.project.demo} target="_blank" rel="noreferrer">{r.project.demo}</a>} />
          <Info label="Project submission" value={hasProject ? "Submitted — available in Projects" : "Not submitted yet"} />
        </dl>
      </Panel>
      {includeDocuments && <RegistrationDocuments registrationId={r.id} />}
      <Panel title="Registration information" className="shadow-none lg:col-span-2">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Info label="Registration ID" value={r.code} /><Info label="Registration date and time" value={fmtDate(r.createdAt)} />
          <Info label="Current status" value={<StatusBadge status={r.status} />} />
          <Info label="Team size" value={`${r.partner.name ? 2 : 1} ${r.partner.name ? "members" : "member"}`} />
          <Info label="Leader attendance" value={attendance(r.leaderPresent)} />
          <Info label="Team member attendance" value={attendance(r.partnerPresent)} />
          <Info label="Attendance updated" value={r.attendanceAt ? fmtDate(r.attendanceAt) : null} />
          <Info label="Rules acknowledgement" value={yes(r.rulesAccepted, r.rulesAcceptedAt)} />
          <Info label="Privacy consent" value={yes(r.consent, r.consentAt)} />
        </dl>
      </Panel>
    </div>
  );
}

function RegistrationDocuments({ registrationId }: { registrationId: string }) {
  const { actions } = useAdmin();
  const loadDocuments = useServerFn(getRegistrationDocuments);
  const [documents, setDocuments] = useState<RegistrationDocument[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openingRole, setOpeningRole] = useState<RegistrationDocumentRole | null>(null);

  useEffect(() => {
    let active = true;
    setDocuments(null);
    setLoadError(null);
    loadDocuments({ data: { registrationId } })
      .then((result) => { if (active) setDocuments(result.documents); })
      .catch((error: unknown) => { if (active) setLoadError(error instanceof Error ? error.message : "Could not load registration documents."); });
    return () => { active = false; };
  }, [loadDocuments, registrationId]);

  const open = async (role: RegistrationDocumentRole) => {
    setOpeningRole(role);
    try { await actions.openRegistrationDocument(registrationId, role); }
    finally { setOpeningRole(null); }
  };

  return (
    <Panel title="Photos & college ID cards" tab="Private documents" className="shadow-none lg:col-span-2">
      {loadError ? <p role="alert" className="text-sm text-destructive">{loadError}</p>
        : !documents ? <p className="text-sm text-muted-foreground">Checking uploaded documents…</p>
          : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {documents.map((document) => (
                <li key={document.role} className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{document.label}</span>
                    <span className={`text-xs ${document.available ? "text-emerald-700" : document.role.endsWith("-id") ? "text-amber-700" : "text-muted-foreground"}`}>
                      {document.available ? "Uploaded" : document.role.endsWith("-id") ? "Missing — required" : "Not provided — optional"}
                    </span>
                  </span>
                  {document.available && <button type="button" disabled={openingRole !== null} onClick={() => void open(document.role)} className="shrink-0 text-sm font-medium text-primary underline-offset-4 hover:underline disabled:opacity-50">{openingRole === document.role ? "Opening…" : "Open"}</button>}
                </li>
              ))}
            </ul>
          )}
      <p className="mt-3 text-xs text-muted-foreground">Files are private and opened through an expiring link. Opening a document is recorded in the audit log.</p>
    </Panel>
  );
}

function AttendanceRow({ id, who, name, value }: { id: string; who: "leader" | "partner"; name: string; value: boolean | null }) {
  const { actions } = useAdmin();
  const [busy, setBusy] = useState(false);
  const set = async (v: boolean) => {
    const next = value === v ? null : v;
    const message = next == null
      ? `Clear attendance for ${name}?`
      : `Mark ${name} as ${next ? "present" : "absent"}?`;
    if (!window.confirm(message)) return;
    setBusy(true);
    try { await actions.setAttendance(id, who, next); } finally { setBusy(false); }
  };
  return (
    <div className="min-w-0">
      <p className="truncate text-xs">{name}</p>
      <div className="mt-1 grid grid-cols-2 gap-1" role="group" aria-label={`Attendance for ${name}`}>
        <button type="button" disabled={busy} aria-pressed={value === true} onClick={() => set(true)} className={cn("rounded-md border px-2 py-1 text-xs font-medium", value === true ? "border-emerald-600 bg-emerald-600 text-white" : "border-border bg-card hover:bg-emerald-50")}>Present</button>
        <button type="button" disabled={busy} aria-pressed={value === false} onClick={() => set(false)} className={cn("rounded-md border px-2 py-1 text-xs font-medium", value === false ? "border-red-600 bg-red-600 text-white" : "border-border bg-card hover:bg-red-50")}>Absent</button>
      </div>
    </div>
  );
}
