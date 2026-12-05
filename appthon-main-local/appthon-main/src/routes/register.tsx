import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Check, Copy, Loader2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Field, inputCls as sharedInputCls } from "@/components/site/Field";
import { AppthonStamp, CurvedArrow, DeskProps, TornLavenderEdge } from "@/components/site/RegistrationDeskDecor";
import { SiteLayout } from "@/components/site/SiteLayout";
import { prepareRegistrationUploads, registerTeam } from "@/lib/competition.functions";
import { INDIAN_STATES, registrationSchema, STAGES, YEARS } from "@/lib/registration";
import { phpApiUrl } from "@/lib/php-api-url";
import { cn } from "@/lib/utils";

const inputCls = cn(sharedInputCls, "px-3 py-2 text-sm");

type PersonDraft = {
  name: string;
  degree: string;
  email: string;
  department: string;
  phone: string;
  year: string;
  college: string;
  city: string;
  state: string;
  ugEligible: boolean;
  photo: File | null;
  collegeIdCard: File | null;
};

const emptyPerson = (): PersonDraft => ({
  name: "",
  degree: "",
  email: "",
  department: "",
  phone: "",
  year: "",
  college: "",
  city: "",
  state: "",
  ugEligible: false,
  photo: null,
  collegeIdCard: null,
});

type ConfirmedTeam = {
  code: string;
  leaderName: string;
  partnerName: string;
  title: string;
  emailQueued: boolean;
};

type RegistrationUploadRole = "leader-photo" | "leader-id" | "partner-photo" | "partner-id";
type RegistrationUpload = {
  role: RegistrationUploadRole;
  name: string;
  size: number;
  type: string;
  file: File;
};
type PendingRegistrationUploads = {
  code: string;
  email: string;
  files: RegistrationUpload[];
};

const registrationPhotoTypes = ["image/jpeg", "image/png", "image/webp"];
const collegeIdTypes = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const MAX_REGISTRATION_FILE_BYTES = 5 * 1024 * 1024;

function uploadRegistrationFile(code: string, email: string, role: string, file: File) {
  const form = new FormData();
  form.append("code", code);
  form.append("email", email);
  form.append("role", role);
  form.append("file", file);
  return fetch(phpApiUrl("/appthon/registration-files"), {
    method: "POST",
    credentials: "include",
    body: form,
  }).then(async (response) => {
    const result = await response.json().catch(() => null) as { error?: string } | null;
    if (!response.ok) throw new Error(result?.error || "Document upload failed.");
  });
}

export const Route = createFileRoute("/register")({
  head: () => ({
    meta: [
      { title: "Register for APPTHON — Team Registration" },
      { name: "description", content: "Register your team of two undergraduate students for APPTHON." },
      { property: "og:title", content: "Register for APPTHON" },
      { property: "og:description", content: "Team up. Build something meaningful. Open to undergraduate students, in teams of two." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RegisterPage,
});

function ParticipantSection({
  sectionNum,
  heading,
  prefix,
  value,
  onChange,
  errors,
}: {
  sectionNum: string;
  heading: string;
  prefix: "leader" | "partner";
  value: PersonDraft;
  onChange: (next: PersonDraft) => void;
  errors: Record<string, string>;
}) {
  const err = (k: string) => errors[`${prefix}.${k}`];
  const set = <K extends keyof PersonDraft>(k: K, v: PersonDraft[K]) => onChange({ ...value, [k]: v });

  return (
    <fieldset className="space-y-4">
      <legend className="font-display text-2xl text-foreground sm:text-[1.75rem]">
        {sectionNum}. {heading}
      </legend>
      <div className="grid gap-x-4 gap-y-3 md:grid-cols-3">
        <Field id={`${prefix}-name`} label="Full Name *" error={err("name")}>
          <input id={`${prefix}-name`} className={inputCls} placeholder="Your full name" value={value.name} onChange={(e) => set("name", e.target.value)} aria-invalid={Boolean(err("name"))} required />
        </Field>
        <Field id={`${prefix}-degree`} label="Undergraduate Degree Programme *" error={err("degree")}>
          <input id={`${prefix}-degree`} className={inputCls} placeholder="e.g. B.Tech, BCA, B.Sc" value={value.degree} onChange={(e) => set("degree", e.target.value)} aria-invalid={Boolean(err("degree"))} required />
        </Field>
        <Field id={`${prefix}-email`} label="Email Address *" error={err("email")}>
          <input id={`${prefix}-email`} type="email" className={inputCls} placeholder="you@college.edu" value={value.email} onChange={(e) => set("email", e.target.value)} aria-invalid={Boolean(err("email"))} required />
        </Field>
        <Field id={`${prefix}-department`} label="Department *" error={err("department")}>
          <input id={`${prefix}-department`} className={inputCls} placeholder="e.g. Computer Science" value={value.department} onChange={(e) => set("department", e.target.value)} aria-invalid={Boolean(err("department"))} required />
        </Field>
        <Field id={`${prefix}-phone`} label="Mobile Number *" error={err("phone")}>
          <input
            id={`${prefix}-phone`}
            type="tel"
            inputMode="numeric"
            maxLength={10}
            pattern="[0-9]{10}"
            className={inputCls}
            placeholder="9876543210"
            value={value.phone}
            onChange={(e) => set("phone", e.target.value.replace(/\D/g, "").slice(0, 10))}
            aria-invalid={Boolean(err("phone"))}
            required
          />
        </Field>
        <Field id={`${prefix}-year`} label="Year of Study *" error={err("year")}>
          <select id={`${prefix}-year`} className={inputCls} value={value.year} onChange={(e) => set("year", e.target.value)} aria-invalid={Boolean(err("year"))} required>
            <option value="">Select year</option>
            {YEARS.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </Field>
        <Field id={`${prefix}-college`} label="College Name *" error={err("college")}>
          <input id={`${prefix}-college`} className={inputCls} placeholder="Your college / university" value={value.college} onChange={(e) => set("college", e.target.value)} aria-invalid={Boolean(err("college"))} required />
        </Field>
        <Field id={`${prefix}-city`} label="City *" error={err("city")}>
          <input id={`${prefix}-city`} className={inputCls} placeholder="City" value={value.city} onChange={(e) => set("city", e.target.value)} aria-invalid={Boolean(err("city"))} required />
        </Field>
        <Field id={`${prefix}-state`} label="State *" error={err("state")}>
          <select id={`${prefix}-state`} className={inputCls} value={value.state} onChange={(e) => set("state", e.target.value)} aria-invalid={Boolean(err("state"))} required>
            <option value="">State</option>
            {INDIAN_STATES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field id={`${prefix}-photo`} label="Profile Photo (optional)" error={err("photo")}>
          <input
            id={`${prefix}-photo`}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className={`${inputCls} file:mr-3 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-primary`}
            onChange={(e) => set("photo", e.target.files?.[0] ?? null)}
            aria-invalid={Boolean(err("photo"))}
          />
        </Field>
        <Field id={`${prefix}-college-id`} label="College ID Card *" error={err("collegeIdCard")}>
          <input
            id={`${prefix}-college-id`}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            className={`${inputCls} file:mr-3 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-primary`}
            onChange={(e) => set("collegeIdCard", e.target.files?.[0] ?? null)}
            aria-invalid={Boolean(err("collegeIdCard"))}
            required
          />
        </Field>
      </div>

      <div className="pt-1">
        <label htmlFor={`${prefix}-ug`} className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-foreground">
          <input
            id={`${prefix}-ug`}
            type="checkbox"
            checked={value.ugEligible}
            onChange={(e) => set("ugEligible", e.target.checked)}
            className="mt-1 size-4 shrink-0 rounded border-input accent-primary"
            aria-invalid={Boolean(err("ugEligible"))}
          />
          <span>
            I confirm that I am currently enrolled in an undergraduate degree programme and understand that APPTHON is exclusively open to undergraduate degree students.
          </span>
        </label>
        {err("ugEligible") && (
          <p role="alert" className="mt-1.5 text-sm text-destructive">{err("ugEligible")}</p>
        )}
      </div>
    </fieldset>
  );
}

function RegisterPage() {
  const submitRegistration = useServerFn(registerTeam);
  const prepareUploads = useServerFn(prepareRegistrationUploads);
  const [leader, setLeader] = useState<PersonDraft>(emptyPerson);
  const [partner, setPartner] = useState<PersonDraft>(emptyPerson);
  const [project, setProject] = useState({
    title: "",
    problem: "",
    description: "",
    innovation: "",
    technology: "",
    stage: "",
    demo: "",
  });
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState<ConfirmedTeam | null>(null);
  const [pendingUploads, setPendingUploads] = useState<PendingRegistrationUploads | null>(null);
  const [retryingUploads, setRetryingUploads] = useState(false);
  const [copied, setCopied] = useState(false);
  const confirmRef = useRef<HTMLDivElement>(null);

  async function uploadRegistrationDocuments(pending: PendingRegistrationUploads) {
    const prep = await prepareUploads({
      data: {
        code: pending.code,
        email: pending.email,
        files: pending.files.map(({ role, name, size, type }) => ({ role, name, size, type })),
      },
    });
    if (!prep.ok) throw new Error(prep.error);

    const filesByRole = new Map(pending.files.map((item) => [item.role, item]));
    const results = await Promise.allSettled(
      prep.uploads.map((upload) => {
        const item = filesByRole.get(upload.role);
        if (!item) throw new Error(`Missing selected file for ${upload.role}.`);
        return uploadRegistrationFile(pending.code, pending.email, upload.role, item.file);
      }),
    );
    const failedRoles = new Set(
      results.flatMap((result, index) => result.status === "rejected" ? [prep.uploads[index]!.role] : []),
    );
    if (failedRoles.size) {
      const failedFiles = pending.files.filter((item) => failedRoles.has(item.role));
      setPendingUploads({ ...pending, files: failedFiles });
      const failed = results.find((result) => result.status === "rejected");
      throw failed?.status === "rejected" && failed.reason instanceof Error
        ? failed.reason
        : new Error("Some documents could not be uploaded.");
    }
  }

  async function retryDocumentUploads() {
    if (!pendingUploads || retryingUploads) return;
    setRetryingUploads(true);
    setUploadError(null);
    try {
      await uploadRegistrationDocuments(pendingUploads);
      setPendingUploads(null);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Document upload failed. Please try again.");
    } finally {
      setRetryingUploads(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setServerError(null);

    const fieldErrors: Record<string, string> = {};
    for (const [prefix, person] of [["leader", leader], ["partner", partner]] as const) {
      if (!person.collegeIdCard) {
        fieldErrors[`${prefix}.collegeIdCard`] = "Upload a valid college ID card";
      } else {
        if (!collegeIdTypes.includes(person.collegeIdCard.type)) fieldErrors[`${prefix}.collegeIdCard`] = "College ID card must be a PDF, JPG, PNG or WebP file";
        if (person.collegeIdCard.size > MAX_REGISTRATION_FILE_BYTES) fieldErrors[`${prefix}.collegeIdCard`] = "College ID card must be 5 MB or smaller";
      }
      if (person.photo) {
        if (!registrationPhotoTypes.includes(person.photo.type)) fieldErrors[`${prefix}.photo`] = "Profile photo must be a JPG, PNG or WebP file";
        if (person.photo.size > MAX_REGISTRATION_FILE_BYTES) fieldErrors[`${prefix}.photo`] = "Profile photo must be 5 MB or smaller";
      }
    }

    const parsed = registrationSchema.safeParse({ leader, partner, project, rulesAccepted, consent });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".");
        if (!fieldErrors[key]) fieldErrors[key] = issue.message;
      }
    }
    if (!parsed.success || Object.keys(fieldErrors).length) {
      setErrors(fieldErrors);
      const firstKey = Object.keys(fieldErrors)[0];
      if (firstKey) {
        const elId = firstKey.replace(".", "-").replace("ugEligible", "ug");
        document.getElementById(elId)?.focus();
      }
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      const res = await submitRegistration({ data: parsed.data });
      if (!res.ok) {
        setServerError(res.error);
        return;
      }

      setConfirmed({
        code: res.code,
        leaderName: res.leaderName,
        partnerName: res.partnerName,
        title: res.title,
        emailQueued: res.emailQueued,
      });

      const files: RegistrationUpload[] = [
        ...(leader.photo ? [{ role: "leader-photo" as const, name: leader.photo.name, size: leader.photo.size, type: leader.photo.type, file: leader.photo }] : []),
        { role: "leader-id" as const, name: leader.collegeIdCard!.name, size: leader.collegeIdCard!.size, type: leader.collegeIdCard!.type, file: leader.collegeIdCard! },
        ...(partner.photo ? [{ role: "partner-photo" as const, name: partner.photo.name, size: partner.photo.size, type: partner.photo.type, file: partner.photo }] : []),
        { role: "partner-id" as const, name: partner.collegeIdCard!.name, size: partner.collegeIdCard!.size, type: partner.collegeIdCard!.type, file: partner.collegeIdCard! },
      ];
      const pending = {
        code: res.code,
        email: parsed.data.leader.email,
        files,
      };
      setPendingUploads(pending);
      try {
        await uploadRegistrationDocuments(pending);
        setPendingUploads(null);
        setUploadError(null);
      } catch (error) {
        setUploadError(error instanceof Error ? error.message : "Document upload failed. Please retry the uploads below.");
      }
      requestAnimationFrame(() => {
        confirmRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    } catch (error) {
      setServerError(error instanceof Error ? error.message : "Something went wrong while saving your registration. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyId() {
    if (!confirmed) return;
    try {
      await navigator.clipboard.writeText(confirmed.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <SiteLayout>
      <div className="desk-surface relative isolate overflow-x-clip pb-12 pt-8 sm:pb-16 sm:pt-12">
        <DeskProps />

        {/* Hero */}
        <section className="relative z-10 mx-auto max-w-4xl px-5 pb-8 text-center sm:px-8 sm:pb-10">
          <h1 className="font-display text-4xl leading-[0.95] tracking-tight text-foreground sm:text-7xl md:text-[5.25rem]">
            Register <em className="italic text-primary">for</em>
            <br />
            APPTHON
          </h1>
          <p className="mt-4 font-display text-2xl text-foreground sm:text-3xl">
            Team up. Build something meaningful.
          </p>
          <p className="mt-1.5 text-base text-muted-foreground sm:text-lg">
            Open to undergraduate students, in teams of two.
          </p>

          <div className="mt-4 inline-flex items-center gap-2 text-primary md:absolute md:bottom-8 md:right-4 md:mt-0 lg:-right-6">
            <CurvedArrow direction="up-right" />
            <span className="font-hand text-xl leading-tight -rotate-6 text-primary sm:text-2xl">
              2 members
              <br />
              per team!
            </span>
          </div>
        </section>

        {/* Paper Form Sheet */}
        <div className="relative z-10 mx-auto max-w-4xl px-4 sm:px-8">
          <div className="overflow-hidden rounded-sm shadow-[var(--shadow-page)] ring-1 ring-paper-edge">
            <TornLavenderEdge />
            <form
              onSubmit={handleSubmit}
              noValidate
              className="paper-grain relative px-4 pb-8 pt-6 sm:px-8 sm:pb-9 sm:pt-7 md:px-6"
            >
              <p className="eyebrow text-primary">Registration Form</p>

              <div className="mt-5 space-y-7 divide-y divide-paper-edge">
                {/* Section 1 */}
                <div className="pb-2">
                  <ParticipantSection
                    sectionNum="1"
                    heading="Team Leader Information"
                    prefix="leader"
                    value={leader}
                    onChange={setLeader}
                    errors={errors}
                  />
                </div>

                {/* Section 2 */}
                <div className="pt-8 pb-2">
                  <ParticipantSection
                    sectionNum="2"
                    heading="Team Member Information"
                    prefix="partner"
                    value={partner}
                    onChange={setPartner}
                    errors={errors}
                  />
                </div>

                {/* Section 3 */}
                <fieldset className="space-y-5 pt-8 pb-2">
                  <legend className="font-display text-2xl text-foreground sm:text-[1.75rem]">
                    3. Project Information
                  </legend>
                  <div className="grid grid-cols-1 items-start gap-x-6 gap-y-5 md:grid-cols-2">
                    <Field id="project-title" label="Project Title *" error={errors["project.title"]} className="md:col-span-2">
                      <input
                        id="project-title"
                        className={inputCls}
                        placeholder="A short, clear title"
                        value={project.title}
                        onChange={(e) => setProject({ ...project, title: e.target.value })}
                        aria-invalid={Boolean(errors["project.title"])}
                        required
                      />
                    </Field>
                    <Field id="project-problem" label="Problem Statement *" error={errors["project.problem"]}>
                      <textarea
                        id="project-problem"
                        rows={4}
                        className={`${inputCls} h-32 resize-none`}
                        placeholder="What problem does this solve, and for whom?"
                        value={project.problem}
                        onChange={(e) => setProject({ ...project, problem: e.target.value })}
                        aria-invalid={Boolean(errors["project.problem"])}
                        required
                      />
                    </Field>
                    <Field id="project-description" label="Project Description *" error={errors["project.description"]}>
                      <textarea
                        id="project-description"
                        rows={4}
                        className={`${inputCls} h-32 resize-none`}
                        placeholder="What does it do? How does it work?"
                        value={project.description}
                        onChange={(e) => setProject({ ...project, description: e.target.value })}
                        aria-invalid={Boolean(errors["project.description"])}
                        required
                      />
                    </Field>
                    <Field id="project-innovation" label="Innovation & Uniqueness *" error={errors["project.innovation"]} className="md:col-span-2">
                      <textarea
                        id="project-innovation"
                        rows={4}
                        className={`${inputCls} h-32 resize-none`}
                        placeholder="What makes this different from what already exists?"
                        value={project.innovation}
                        onChange={(e) => setProject({ ...project, innovation: e.target.value })}
                        aria-invalid={Boolean(errors["project.innovation"])}
                        required
                      />
                    </Field>
                    <Field id="project-technology" label="Technology Used *" error={errors["project.technology"]}>
                      <input
                        id="project-technology"
                        className={inputCls}
                        placeholder="e.g. React, TypeScript, Python"
                        value={project.technology}
                        onChange={(e) => setProject({ ...project, technology: e.target.value })}
                        aria-invalid={Boolean(errors["project.technology"])}
                        required
                      />
                    </Field>
                    <Field id="project-stage" label="Development Stage *" error={errors["project.stage"]}>
                      <select
                        id="project-stage"
                        className={inputCls}
                        value={project.stage}
                        onChange={(e) => setProject({ ...project, stage: e.target.value })}
                        aria-invalid={Boolean(errors["project.stage"])}
                        required
                      >
                        <option value="">Select stage</option>
                        {STAGES.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </Field>
                    <Field id="project-demo" label="Project Demonstration Link (optional)" error={errors["project.demo"]} className="md:col-span-2">
                      <input
                        id="project-demo"
                        type="url"
                        className={inputCls}
                        placeholder="https://… (live demo, video or repo)"
                        value={project.demo}
                        onChange={(e) => setProject({ ...project, demo: e.target.value })}
                        aria-invalid={Boolean(errors["project.demo"])}
                      />
                    </Field>
                  </div>
                </fieldset>

                {/* Section 4 */}
                <fieldset className="space-y-4 pt-8">
                  <legend className="font-display text-2xl text-foreground sm:text-[1.75rem]">
                    4. Rules, Eligibility &amp; Consent
                  </legend>

                  <div>
                    <label htmlFor="rulesAccepted" className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-foreground">
                      <input
                        id="rulesAccepted"
                        type="checkbox"
                        checked={rulesAccepted}
                        onChange={(e) => setRulesAccepted(e.target.checked)}
                        className="mt-1 size-4 shrink-0 rounded border-input accent-primary"
                        aria-invalid={Boolean(errors["rulesAccepted"])}
                      />
                      <span>
                        I have read and understood the{" "}
                        <a
                          href={`${import.meta.env.BASE_URL}rules`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-primary underline decoration-primary/50 underline-offset-2 hover:text-primary/80"
                        >
                          APPTHON Rules &amp; Regulations
                        </a>{" "}
                        and agree to follow all the competition guidelines. I confirm that the information provided in this registration is accurate and that our project is our own original work.
                      </span>
                    </label>
                    {errors["rulesAccepted"] && (
                      <p role="alert" className="mt-1.5 text-sm text-destructive">{errors["rulesAccepted"]}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="consent" className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-foreground">
                      <input
                        id="consent"
                        type="checkbox"
                        checked={consent}
                        onChange={(e) => setConsent(e.target.checked)}
                        className="mt-1 size-4 shrink-0 rounded border-input accent-primary"
                        aria-invalid={Boolean(errors["consent"])}
                      />
                      <span>
                        I consent to APPTHON storing and using my details (and my team’s) only to run this competition — registration, verification, judging and certificates. See the{" "}
                        <a
                          href={`${import.meta.env.BASE_URL}privacy`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-primary underline decoration-primary/50 underline-offset-2 hover:text-primary/80"
                        >
                          Privacy &amp; Consent
                        </a>{" "}
                        page.
                      </span>
                    </label>
                    {errors["consent"] && (
                      <p role="alert" className="mt-1.5 text-sm text-destructive">{errors["consent"]}</p>
                    )}
                  </div>
                </fieldset>
              </div>

              {serverError && (
                <div role="alert" className="mt-6 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                  {serverError}
                </div>
              )}

              {/* Submit row & stamp */}
              <div className="mt-8 flex flex-wrap items-center justify-between gap-6">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={submitting || !!confirmed}
                    className="inline-flex h-12 items-center gap-2 rounded-lg bg-primary px-6 text-sm font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                        Submitting…
                      </>
                    ) : confirmed ? (
                      <>
                        <Check className="size-4" aria-hidden />
                        Registration saved
                      </>
                    ) : (
                      <>
                        Submit Registration
                        <ArrowRight className="size-4" aria-hidden />
                      </>
                    )}
                  </button>
                  <div className="hidden items-center gap-1.5 text-primary sm:flex">
                    <CurvedArrow direction="left" />
                    <span className="font-hand text-xl text-primary">Ready to submit?</span>
                  </div>
                </div>
                <AppthonStamp />
              </div>
            </form>
          </div>

          {/* Registration Confirmation Panel */}
          {confirmed && (
            <section
              ref={confirmRef}
              aria-live="polite"
              className="mt-6 rounded-xl border border-lavender-deep bg-lavender px-6 py-6 shadow-[var(--shadow-soft)] sm:px-8"
            >
              <div className="grid items-center gap-6 md:grid-cols-[auto_1fr_auto_auto]">
                <div className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="size-6" aria-hidden />
                </div>

                <div>
                  <h2 className="font-display text-2xl text-foreground sm:text-3xl">Registration Confirmed!</h2>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    Your team has been successfully registered for APPTHON.
                  </p>
                  <p role={confirmed.emailQueued ? "status" : "alert"} className={`mt-2 text-sm leading-6 ${confirmed.emailQueued ? "text-muted-foreground" : "text-destructive"}`}>
                    {confirmed.emailQueued
                      ? "Separate confirmation emails are queued for both members. Email delivery is not active yet, so keep this Registration ID safe."
                      : "Your registration is saved, but we could not queue the confirmation emails. Keep this Registration ID and contact the organisers through the Contact page."}
                  </p>
                  {uploadError && (
                    <div role="alert" className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                      <p>Your registration is saved, but some documents are still pending: {uploadError}</p>
                      <button
                        type="button"
                        onClick={retryDocumentUploads}
                        disabled={retryingUploads || !pendingUploads}
                        className="mt-3 inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {retryingUploads ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ArrowRight className="size-3.5" aria-hidden />}
                        {retryingUploads ? "Retrying uploads…" : "Retry document uploads"}
                      </button>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <span className="text-sm font-medium text-foreground">
                      Registration ID:{" "}
                      <strong className="font-mono text-base tracking-wide text-primary">{confirmed.code}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyId}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition hover:bg-primary/90"
                    >
                      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                      {copied ? "Copied" : "Copy ID"}
                    </button>
                  </div>
                </div>

                <div className="space-y-1 border-t border-lavender-deep pt-4 text-sm md:border-l md:border-t-0 md:pl-6 md:pt-0">
                  <p><span className="font-medium text-foreground">Team Leader:</span> {confirmed.leaderName}</p>
                  <p><span className="font-medium text-foreground">Team Member:</span> {confirmed.partnerName}</p>
                  <p><span className="font-medium text-foreground">Project Title:</span> {confirmed.title}</p>
                </div>

                <div className="border-t border-lavender-deep pt-4 text-sm text-foreground/85 md:max-w-[12rem] md:border-l md:border-t-0 md:pl-6 md:pt-0">
                  <p className="underline decoration-primary/45 underline-offset-4">
                    Keep this ID safe for your final project submission.
                  </p>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </SiteLayout>
  );
}
