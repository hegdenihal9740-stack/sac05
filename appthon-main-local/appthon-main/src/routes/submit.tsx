import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Check, FileText, FolderOpen, Loader2, X } from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { Field, inputCls } from "@/components/site/Field";
import { CurvedArrow, DeskProps } from "@/components/site/RegistrationDeskDecor";
import { SiteLayout } from "@/components/site/SiteLayout";
import { finalizeSubmission, lookupRegistration, prepareSubmissionUploads } from "@/lib/submission.functions";
import { ACCEPTED_EXT, codeSchema, fileProblem, MAX_FILES } from "@/lib/registration";
import { phpApiUrl } from "@/lib/php-api-url";

export const Route = createFileRoute("/submit")({
  head: () => ({
    meta: [
      { title: "Submit your project — APPTHON" },
      { name: "description", content: "Registered APPTHON teams submit their final project files here using their Registration ID." },
      { property: "og:title", content: "Submit your APPTHON project" },
      { property: "og:description", content: "Retrieve your registration and submit your final project materials." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SubmitPage,
});

type Team = { code: string; leaderName: string; partnerName: string; college: string; partnerCollege: string; title: string };
type Receipt = { code: string; leaderName: string; partnerName: string; title: string; submittedAt: string; fileCount: number };
type Picked = { id: string; file: File; progress: number; error?: string | undefined };

const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fmtDate = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "long", timeStyle: "short" });

function uploadWithProgress(code: string, file: File, onProgress: (p: number) => void) {
  const form = new FormData();
  form.append("code", code);
  form.append("file", file);
  return new Promise<{ path: string; size: number; type: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", phpApiUrl("/appthon/project-files"));
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        let message = `Upload failed (${xhr.status}).`;
        try {
          message = JSON.parse(xhr.responseText).error || message;
        } catch {
          // Keep the HTTP status message when the server response is not JSON.
        }
        reject(new Error(message));
        return;
      }
      try {
        const result = JSON.parse(xhr.responseText) as { file?: { path?: string; size?: number; type?: string } };
        const uploaded = result.file;
        if (!uploaded?.path || typeof uploaded.size !== "number" || !uploaded.type) {
          reject(new Error("The server did not confirm the uploaded file."));
          return;
        }
        resolve({ path: uploaded.path, size: uploaded.size, type: uploaded.type });
      } catch {
        reject(new Error("The server returned an invalid upload response."));
      }
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.send(form);
  });
}

function Label({ n, children }: { n: string; children: string }) {
  return <p className="eyebrow text-primary">{n} — {children}</p>;
}

function Stamp({ top, bottom }: { top: string; bottom: string }) {
  return (
    <div aria-hidden className="stamp-in inline-flex size-28 -rotate-12 select-none items-center justify-center rounded-full border-2 border-dashed border-primary/60 bg-lavender/50 text-primary">
      <div className="flex size-[84%] flex-col items-center justify-center rounded-full border border-primary/45 text-center">
        <span className="font-mono text-[8px] tracking-[0.2em]">{top}</span>
        <span className="my-0.5 font-mono text-xl font-semibold leading-none">&lt;/&gt;</span>
        <span className="font-mono text-[7px] tracking-[0.16em]">{bottom}</span>
      </div>
    </div>
  );
}

function SubmitPage() {
  const lookup = useServerFn(lookupRegistration);
  const prepare = useServerFn(prepareSubmissionUploads);
  const finalize = useServerFn(finalizeSubmission);

  const [code, setCode] = useState("");
  const [codeErr, setCodeErr] = useState<string>();
  const [finding, setFinding] = useState(false);
  const [team, setTeam] = useState<Team | null>(null);
  const [already, setAlready] = useState<{ at: string; fileCount: number } | null>(null);

  const [files, setFiles] = useState<Picked[]>([]);
  const [fileErr, setFileErr] = useState<string>();
  const [drag, setDrag] = useState(false);
  const [demo, setDemo] = useState("");
  const [ack, setAck] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<string>();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false);

  async function onFind(e: FormEvent) {
    e.preventDefault();
    if (finding) return;
    const parsed = codeSchema.safeParse({ code });
    if (!parsed.success) return setCodeErr(parsed.error.issues[0]?.message);
    setCodeErr(undefined);
    setFinding(true);
    try {
      const r = await lookup({ data: parsed.data });
      if (!r.ok) { setTeam(null); setCodeErr(r.error); return; }
      setTeam(r.team);
      setAlready(r.submitted);
      setFiles([]); setAck(false); setDemo(""); setSubmitErr(undefined);
    } catch {
      setCodeErr("We couldn't look that up right now. Please try again.");
    } finally {
      setFinding(false);
    }
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    const incoming = Array.from(list);
    const problems: string[] = [];
    const next = [...files];
    for (const f of incoming) {
      if (next.length >= MAX_FILES) { problems.push(`You can add up to ${MAX_FILES} files. ${f.name} was not added.`); continue; }
      const p = fileProblem(f.name, f.size, f.type);
      if (p) { problems.push(p); continue; }
      if (next.some((x) => x.file.name === f.name && x.file.size === f.size)) continue;
      next.push({ id: crypto.randomUUID(), file: f, progress: 0 });
    }
    setFiles(next);
    setFileErr(problems.length ? problems.join(" ") : undefined);
    if (inputRef.current) inputRef.current.value = "";
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDrag(false);
    if (!submitting) addFiles(e.dataTransfer.files);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!team || busy.current) return;
    const errs: Record<string, string> = {};
    if (!files.length) errs["files"] = "Add at least one project file.";
    if (demo.trim() && !/^https?:\/\/\S+\.\S+/.test(demo.trim())) errs["demo"] = "Enter a full link starting with https://";
    if (!ack) errs["ack"] = "Please confirm these are your final project materials.";
    setErrors(errs);
    setSubmitErr(undefined);
    if (Object.keys(errs).length) return;

    busy.current = true;
    setSubmitting(true);
    try {
      const prep = await prepare({ data: { code: team.code, files: files.map((f) => ({ name: f.file.name, size: f.file.size, type: f.file.type })) } });
      if (!prep.ok) { setSubmitErr(prep.error); return; }
      const results = await Promise.allSettled(
        prep.uploads.map((_upload, i) => {
          const pick = files[i]!;
          return uploadWithProgress(team.code, pick.file, (p) =>
            setFiles((cur) => cur.map((x) => (x.id === pick.id ? { ...x, progress: p, error: undefined } : x))),
          );
        }),
      );
      const failed = results.map((r, i) => (r.status === "rejected" ? files[i]!.id : null)).filter(Boolean);
      if (failed.length) {
        setFiles((cur) => cur.map((x) => (failed.includes(x.id) ? { ...x, progress: 0, error: "Upload failed" } : x)));
        setSubmitErr("Some files didn't upload, so nothing was submitted yet. Check your connection and press Submit again.");
        return;
      }
      const fin = await finalize({
        data: {
          code: team.code, demo: demo.trim(), acknowledged: true,
          files: results.map((result, index) => {
            if (result.status !== "fulfilled") throw new Error("A project file upload was not confirmed.");
            return {
              name: files[index]!.file.name,
              size: result.value.size,
              type: result.value.type,
              path: result.value.path,
            };
          }),
        },
      });
      if (!fin.ok) { setSubmitErr(fin.error); return; }
      setReceipt(fin.receipt);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setSubmitErr("Something went wrong and your project was not submitted. Please try again.");
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  return (
    <SiteLayout>
      <section className="desk-surface relative overflow-hidden">
        <DeskProps />
        <div className="relative mx-auto max-w-3xl px-5 py-10 sm:px-8 sm:py-20">
          <header className="text-center">
            <p className="eyebrow text-primary">Submit your APPTHON project</p>
            <h1 className="mt-4 font-display display-lg text-foreground">Your project. <em className="text-primary">Your moment.</em></h1>
            <p className="mx-auto mt-5 max-w-xl text-lg text-muted-foreground">
              Your team is registered. Now it's time to share what you've built. Retrieve your registration and submit your final project materials below.
            </p>
            <p className="mt-4 inline-flex items-center gap-2 font-hand text-2xl text-primary">
              <CurvedArrow direction="up-right" /> One final step!
            </p>
          </header>

          {receipt ? (
            <Confirmation r={receipt} />
          ) : (
            <div className="folder-open relative mt-12">
              <div aria-hidden className="ml-6 h-7 w-44 rounded-t-lg bg-lavender-deep shadow-xs" />
              <div className="paper-grain rounded-b-xl rounded-tr-xl p-6 shadow-[var(--shadow-page)] ring-1 ring-paper-edge sm:p-10">
                <form onSubmit={onFind} noValidate className="space-y-4">
                  <Label n="01">Find your registration</Label>
                  <p className="text-muted-foreground">Enter the Registration ID you received after successfully registering for APPTHON.</p>
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                    <Field id="reg-code" label="Registration ID" error={codeErr}>
                      <input id="reg-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Enter your Registration ID" autoComplete="off" spellCheck={false}
                        className={`${inputCls} font-mono uppercase placeholder:normal-case`} aria-invalid={!!codeErr} aria-describedby={codeErr ? "reg-code-error" : undefined} disabled={submitting} />
                    </Field>
                    <button type="submit" disabled={finding || submitting} className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-6 text-sm font-medium text-ink-foreground transition hover:bg-ink/90 disabled:opacity-60 sm:mt-7">
                      {finding ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Finding…</> : <>Find My Registration <ArrowRight className="size-4" aria-hidden /></>}
                    </button>
                  </div>
                </form>

                {team && (
                  <div className="paper-in mt-10 border-t border-dashed border-paper-edge pt-8">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <Label n="02">Your registered team</Label>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary"><Check className="size-3.5" aria-hidden /> Registration Found</span>
                    </div>
                    <dl className="mt-5 grid gap-x-8 gap-y-4 rounded-lg bg-lavender/50 p-5 sm:grid-cols-2">
                      <Info k="Registration ID" v={team.code} mono />
                      <Info k="Registered project" v={team.title} />
                      <Info k="Team Leader" v={team.leaderName} />
                      <Info k="Team Member" v={team.partnerName} />
                      <Info k="College" v={team.college === team.partnerCollege ? team.college : `${team.college} · ${team.partnerCollege}`} wide />
                    </dl>

                    {already ? (
                      <p role="status" className="mt-8 rounded-lg border border-primary/30 bg-primary/5 p-5 text-sm">
                        This team already submitted its final project on {fmtDate(already.at)} with {already.fileCount} file{already.fileCount === 1 ? "" : "s"}. Only one final submission is allowed per team.
                      </p>
                    ) : (
                      <form onSubmit={onSubmit} noValidate className="mt-10 space-y-8">
                        <div>
                          <Label n="03">Add your project files</Label>
                          <p className="mt-3 text-muted-foreground">Upload the documents and supporting materials that help judges understand and evaluate your project.</p>
                          <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}
                            className={`mt-5 rounded-xl border-2 border-dashed p-8 text-center transition ${drag ? "border-primary bg-lavender" : "border-primary/30 bg-lavender/30"}`}>
                            <FolderOpen className="mx-auto size-10 text-primary" aria-hidden />
                            <p className="mt-3 font-medium">Drop files into the folder</p>
                            <p className="mt-1 text-xs text-muted-foreground">Up to {MAX_FILES} files, 10 MB each · {ACCEPTED_EXT.map((x) => x.toUpperCase()).join(", ")}</p>
                            <button type="button" onClick={() => inputRef.current?.click()} disabled={submitting || files.length >= MAX_FILES}
                              className="mt-5 inline-flex h-10 w-full items-center justify-center rounded-full border border-primary px-5 text-sm font-medium text-primary transition hover:bg-primary/5 disabled:opacity-50 sm:w-auto">
                              Browse Files
                            </button>
                            <input id="project-files" name="files" ref={inputRef} type="file" multiple hidden aria-label="Project files" accept={ACCEPTED_EXT.map((x) => `.${x}`).join(",")} onChange={(e) => addFiles(e.target.files)} />
                          </div>
                          {(fileErr || errors["files"]) && <p role="alert" className="mt-2 text-sm text-destructive">{fileErr ?? errors["files"]}</p>}
                          {files.length > 0 && (
                            <ul className="mt-4 space-y-2">
                              {files.map((f) => (
                                <li key={f.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-md bg-card p-3 ring-1 ring-paper-edge">
                                  <FileText className="size-5 shrink-0 text-primary" aria-hidden />
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-medium">{f.file.name}</p>
                                    <p className="text-xs text-muted-foreground">{fmtSize(f.file.size)}{f.error ? <span className="text-destructive"> · {f.error}</span> : submitting ? ` · ${f.progress}%` : ""}</p>
                                    {submitting && <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-lavender-deep"><div className="h-full bg-primary transition-[width]" style={{ width: `${f.progress}%` }} /></div>}
                                  </div>
                                  <button type="button" onClick={() => setFiles((c) => c.filter((x) => x.id !== f.id))} disabled={submitting} aria-label={`Remove ${f.file.name}`}
                                    className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"><X className="size-4" aria-hidden /></button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        <Field id="demo" label="Project Demonstration Link (optional)" error={errors["demo"]}>
                          <input id="demo" type="url" value={demo} onChange={(e) => setDemo(e.target.value)} placeholder="https://... (live demo, video or repository)" className={inputCls} aria-invalid={!!errors["demo"]} disabled={submitting} />
                        </Field>

                        <div>
                          <label className="flex items-start gap-3 text-sm">
                            <input id="submission-ack" name="ack" type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} disabled={submitting} className="mt-0.5 size-4 shrink-0 accent-primary" aria-invalid={!!errors["ack"]} />
                            <span>I confirm that these are the final project materials submitted by our registered team and that the information and files provided are accurate and represent our original work.</span>
                          </label>
                          {errors["ack"] && <p role="alert" className="mt-1.5 text-sm text-destructive">{errors["ack"]}</p>}
                        </div>

                        {submitErr && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{submitErr}</p>}

                        <button type="submit" disabled={submitting} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-8 font-medium text-primary-foreground shadow-md transition hover:bg-primary/90 disabled:opacity-70 sm:w-auto">
                          {submitting ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Submitting…</> : <>Submit Final Project <ArrowRight className="size-4" aria-hidden /></>}
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </SiteLayout>
  );
}

function Info({ k, v, mono, wide }: { k: string; v: string; mono?: boolean; wide?: boolean }) {
  return (
    <div className={wide ? "min-w-0 sm:col-span-2" : "min-w-0"}>
      <dt className="eyebrow text-muted-foreground">{k}</dt>
      <dd className={`mt-1 break-words ${mono ? "font-mono font-semibold" : "font-medium"}`}>{v}</dd>
    </div>
  );
}

function Confirmation({ r }: { r: Receipt }) {
  return (
    <div role="status" className="paper-in paper-grain relative mt-12 rounded-xl p-6 shadow-[var(--shadow-page)] ring-1 ring-paper-edge sm:p-10">
      <div className="absolute right-4 top-4 sm:right-8 sm:top-8"><Stamp top="PROJECT" bottom="SUBMITTED" /></div>
      <p className="eyebrow text-primary">Submission received</p>
      <h2 className="mt-3 pr-28 font-display display-md text-foreground">Project Submitted!</h2>
      <p className="mt-4 max-w-lg text-muted-foreground">Your APPTHON project has been successfully submitted. Your work is now ready for evaluation.</p>
      <dl className="mt-8 grid gap-x-8 gap-y-4 rounded-lg bg-lavender/50 p-5 sm:grid-cols-2">
        <Info k="Registration ID" v={r.code} mono />
        <Info k="Project" v={r.title} />
        <Info k="Team" v={`${r.leaderName} & ${r.partnerName}`} />
        <Info k="Submitted" v={fmtDate(r.submittedAt)} />
        <Info k="Files uploaded" v={String(r.fileCount)} />
      </dl>
      <p className="mt-6 font-hand text-2xl text-primary">Keep your Registration ID safe for future communication regarding the competition.</p>
    </div>
  );
}
