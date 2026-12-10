import { zodResolver } from "@hookform/resolvers/zod";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Ban, BookOpen, Check, Copy, ExternalLink, KeyRound, Plus, Terminal, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { EmptyState, LoadError, Pagination, rowMotion, Table, TableSkeleton } from "@/components/ui/Data";
import { Field, Input, Select } from "@/components/ui/Field";
import { Modal, useDialogs } from "@/components/ui/Modal";
import { Badge, Card, CardHeader, PageHeader, Segmented } from "@/components/ui/Surface";
import type { Tone } from "@/config/options";
import { api, errorMessage } from "@/lib/api";
import { cn, fmtDateTime } from "@/lib/utils";
import type { ApiKey, ApiKeyScope, CreatedApiKey, Page } from "@/types";

const PAGE_SIZE = 50;
const DOCS_URL = "/api/docs";

const SCOPES: Array<{ value: ApiKeyScope; label: string; description: string }> = [
  { value: "read", label: "Read only", description: "GET requests only: list and view records, download files and PDFs." },
  { value: "write", label: "Read & write", description: "Also create and edit records and upload files. No admin-only actions." },
  { value: "admin", label: "Full admin", description: "Everything your account can do, including deletes, archiving and user management." },
];
const SCOPE_TONE: Record<ApiKeyScope, Tone> = { read: "info", write: "warn", admin: "danger" };
const STATUS_TONE: Record<ApiKey["status"], Tone> = { active: "ok", revoked: "neutral", expired: "warn" };

const createSchema = z.object({
  name: z.string().trim().min(1, "Give the key a name").max(100),
  scope: z.enum(["read", "write", "admin"]),
  expiresInDays: z.enum(["30", "90", "365", "never"]),
});
type CreateForm = z.infer<typeof createSchema>;

function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = async (text: string, label = "Copied to clipboard") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success(label);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it manually.");
    }
  };
  return { copied, copy };
}

function CopyButton({ text, label, size = "md" }: { text: string; label?: string; size?: "sm" | "md" }) {
  const { copied, copy } = useCopy();
  return (
    <Button variant="secondary" size={size} onClick={() => copy(text, label)}
      icon={copied ? <Check className="h-4 w-4 text-ok" /> : <Copy className="h-4 w-4" />}>
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

function curlExample(key: string) {
  return `curl -H "X-API-Key: ${key}" \\\n  ${window.location.origin}/api/v1/maintenance?pageSize=5`;
}

function CodeBlock({ code, copyLabel }: { code: string; copyLabel: string }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-white/10 bg-[#0b1220]">
      <pre className="scrollbar-thin overflow-x-auto p-4 pr-24 font-mono text-[12.5px] leading-relaxed text-slate-200">{code}</pre>
      <div className="absolute right-2 top-2"><CopyButton text={code} label={copyLabel} size="sm" /></div>
    </div>
  );
}

/** Shown once after creation: the only time the full key is visible. */
function NewKeyDialog({ created, onClose }: { created: CreatedApiKey | null; onClose: () => void }) {
  return (
    <Modal open={!!created} onClose={onClose} size="lg" icon={<KeyRound className="h-5 w-5" />} title="Your new API key"
      description={created ? `“${created.name}” is ready to use.` : undefined}
      footer={<Button onClick={onClose}>I've saved my key</Button>}>
      {created && (
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-xl border border-warn/30 bg-warn-soft p-3.5 text-sm text-warn">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p><b>Copy this key now.</b> For security it is stored only as a hash, so you won't be able to see it again. If you lose it, revoke it and create a new one.</p>
          </div>
          <Field label="API key">
            <div className="flex gap-2">
              <Input readOnly value={created.key} className="font-mono text-[13px]" onFocus={(e) => e.target.select()} data-autofocus />
              <CopyButton text={created.key} label="API key copied" />
            </div>
          </Field>
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <Detail label="Scope"><Badge tone={SCOPE_TONE[created.scope]}>{scopeLabel(created.scope)}</Badge></Detail>
            <Detail label="Acts as">{created.ownerName ?? "—"}</Detail>
            <Detail label="Expires">{created.expiresAt ? fmtDateTime(created.expiresAt) : "Never"}</Detail>
          </div>
          <div>
            <div className="mb-1.5 text-[13px] font-medium text-muted">Try it</div>
            <CodeBlock code={curlExample(created.key)} copyLabel="Command copied" />
          </div>
        </div>
      )}
    </Modal>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2 px-3 py-2.5">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">{label}</div>
      <div className="mt-1 text-ink">{children}</div>
    </div>
  );
}

const scopeLabel = (s: ApiKeyScope) => SCOPES.find((o) => o.value === s)?.label ?? s;

function CreateKeyDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (k: CreatedApiKey) => void }) {
  const form = useForm<CreateForm>({ resolver: zodResolver(createSchema), defaultValues: { name: "", scope: "read", expiresInDays: "365" } });
  const scope = form.watch("scope");
  const close = () => { onClose(); form.reset(); };
  const submit = form.handleSubmit(async (v) => {
    try {
      const k = await api.post<CreatedApiKey>("/api-keys", {
        name: v.name, scope: v.scope, expiresInDays: v.expiresInDays === "never" ? null : Number(v.expiresInDays),
      });
      close();
      onCreated(k);
    } catch (e) { toast.error(errorMessage(e)); }
  });

  return (
    <Modal open={open} onClose={close} dismissible={false} icon={<KeyRound className="h-5 w-5" />} title="Create API key"
      description="The key acts as you, limited to the access you choose."
      footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button loading={form.formState.isSubmitting} onClick={submit}>Create key</Button></>}>
      <form onSubmit={submit} className="space-y-5" noValidate>
        <Field label="Name" hint="Something that tells you where it's used, e.g. “Power BI reports”." error={form.formState.errors.name?.message}>
          <Input {...form.register("name")} maxLength={100} placeholder="Integration name" />
        </Field>
        <Field label="Access">
          <div role="radiogroup" className="grid gap-2">
            {SCOPES.map((o) => (
              <label key={o.value}
                className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition",
                  scope === o.value ? "border-accent bg-accent-soft/60 ring-4 ring-accent/10" : "border-line hover:border-line-strong")}>
                <input type="radio" value={o.value} {...form.register("scope")} className="mt-1 accent-[var(--app-accent)]" />
                <span>
                  <span className="flex items-center gap-2 text-sm font-semibold text-ink">{o.label}<Badge tone={SCOPE_TONE[o.value]}>{o.value}</Badge></span>
                  <span className="mt-0.5 block text-[13px] text-muted">{o.description}</span>
                </span>
              </label>
            ))}
          </div>
        </Field>
        <Field label="Expires" hint="Shorter lifetimes limit the damage if a key leaks.">
          <Select {...form.register("expiresInDays")}>
            <option value="30">In 30 days</option>
            <option value="90">In 90 days</option>
            <option value="365">In 1 year</option>
            <option value="never">Never</option>
          </Select>
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

function UsageCard() {
  return (
    <Card className="mb-6">
      <CardHeader title="Using the API" subtitle="Send the key in a header. No sign-in needed." icon={<Terminal className="h-[18px] w-[18px]" />}
        actions={<a href={DOCS_URL} target="_blank" rel="noreferrer"><Button size="sm" variant="secondary" icon={<BookOpen className="h-4 w-4" />}>API reference <ExternalLink className="h-3.5 w-3.5" /></Button></a>} />
      <div className="grid gap-5 p-5 lg:grid-cols-[1.4fr_1fr]">
        <CodeBlock code={curlExample("epm_your_key_here")} copyLabel="Example copied" />
        <ul className="space-y-2.5 text-[13px] text-muted">
          <li><b className="text-ink">Header:</b> <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-[12px] text-ink">X-API-Key: epm_…</code> or <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-[12px] text-ink">Authorization: Bearer epm_…</code></li>
          <li><b className="text-ink">Keep keys server-side.</b> Never put a key in browser or mobile app code.</li>
          <li><b className="text-ink">Rotate</b> by creating a new key, switching your integration over, then revoking the old one.</li>
          <li>A key stops working if it's revoked, expires, or its owner is deactivated.</li>
        </ul>
      </div>
    </Card>
  );
}

export function ApiKeysPage() {
  const qc = useQueryClient();
  const { confirm } = useDialogs();
  const [filter, setFilter] = useState<"active" | "all">("active");
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [created, setCreated] = useState<CreatedApiKey | null>(null);

  const list = useQuery({
    queryKey: ["api-keys", filter, page],
    queryFn: () => api.get<Page<ApiKey>>("/api-keys", { status: filter, page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["api-keys"] });

  const revoke = useMutation({
    mutationFn: (id: number) => api.post<ApiKey>(`/api-keys/${id}/revoke`),
    onSuccess: (k) => { refresh(); toast.success(`“${k.name}” revoked`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/api-keys/${id}`),
    onSuccess: () => { refresh(); toast.success("Key deleted"); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const items = list.data?.items ?? [];

  return (
    <div>
      <PageHeader title="API Keys" subtitle="Let external apps and integrations use the API without signing in." icon={<KeyRound className="h-6 w-6" />}
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>Create key</Button>} />

      <UsageCard />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <Segmented layoutId="api-key-filter" value={filter} onChange={(v) => { setFilter(v); setPage(1); }}
            options={[{ value: "active", label: "Active" }, { value: "all", label: "All keys" }]} />
          <p className="text-[13px] text-faint">Full keys are shown only once, when created.</p>
        </div>
        {list.isError ? <LoadError error={list.error} onRetry={() => list.refetch()} />
          : list.isLoading ? <TableSkeleton cols={6} />
          : items.length === 0 ? (
            <EmptyState title={filter === "active" ? "No active API keys" : "No API keys yet"}
              message="Create a key to let another system read or update maintenance data through the API."
              art={<KeyRound className="h-16 w-16 text-faint" />}
              action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>Create key</Button>} />
          ) : (
            <>
              <Table head={<><th>Name</th><th>Key</th><th>Access</th><th>Status</th><th>Created</th><th>Last used</th><th>Expires</th><th className="text-right">Actions</th></>}>
                <AnimatePresence initial={false}>
                  {items.map((k) => (
                    <motion.tr key={k.id} {...rowMotion} className={cn(k.status !== "active" && "[&>td]:opacity-70")}>
                      <td>
                        <div className="font-medium text-ink">{k.name}</div>
                        <div className="text-xs text-muted">Acts as {k.ownerName ?? "—"}</div>
                      </td>
                      <td><code className="whitespace-nowrap rounded-lg bg-sunken px-2 py-1 font-mono text-[12px] text-ink">{k.maskedKey}</code></td>
                      <td><Badge tone={SCOPE_TONE[k.scope]}>{scopeLabel(k.scope)}</Badge></td>
                      <td><Badge tone={STATUS_TONE[k.status]} dot pulse={k.status === "active"}>{k.status[0].toUpperCase() + k.status.slice(1)}</Badge></td>
                      <td className="whitespace-nowrap text-muted">{fmtDateTime(k.createdAt)}</td>
                      <td className="whitespace-nowrap text-muted">
                        {k.lastUsedAt ? <>{fmtDateTime(k.lastUsedAt)}<div className="font-mono text-[11px] text-faint">{k.lastUsedIp}</div></> : <span className="text-faint">Never</span>}
                      </td>
                      <td className="whitespace-nowrap text-muted">{k.revokedAt ? <span className="text-faint">Revoked {fmtDateTime(k.revokedAt)}</span> : k.expiresAt ? fmtDateTime(k.expiresAt) : "Never"}</td>
                      <td>
                        <div className="flex justify-end gap-1">
                          {k.status === "active" ? (
                            <Button size="sm" variant="ghost" className="hover:text-danger" icon={<Ban className="h-3.5 w-3.5" />}
                              loading={revoke.isPending && revoke.variables === k.id}
                              onClick={async () => {
                                if (await confirm({ title: `Revoke “${k.name}”?`, message: "Anything using this key will stop working immediately. This can't be undone.", confirmLabel: "Revoke key", danger: true }))
                                  revoke.mutate(k.id);
                              }}>Revoke</Button>
                          ) : (
                            <Button size="sm" variant="ghost" className="hover:text-danger" icon={<Trash2 className="h-3.5 w-3.5" />}
                              loading={remove.isPending && remove.variables === k.id}
                              onClick={async () => {
                                if (await confirm({ title: `Delete “${k.name}”?`, message: "The key is removed from this list. Its history stays in the audit log.", confirmLabel: "Delete", danger: true }))
                                  remove.mutate(k.id);
                              }}>Delete</Button>
                          )}
                        </div>
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </Table>
              <Pagination page={page} pageSize={PAGE_SIZE} total={list.data?.total ?? 0} onPage={setPage} />
            </>
          )}
      </Card>

      <CreateKeyDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={(k) => { setCreated(k); refresh(); }} />
      <NewKeyDialog created={created} onClose={() => setCreated(null)} />
    </div>
  );
}
