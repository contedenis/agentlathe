"use client";

import type { ApiKeyKind } from "@agentlathe/db/constants";
import { CheckIcon, CopyIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { MonthlyLimit, SpentThisMonth } from "@/components/monthly-limit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ApiKeyRow } from "@/lib/api-keys";
import { apiRequest } from "@/lib/mutate";
import { useCopyToClipboard } from "@/lib/use-copy-to-clipboard";

type AgentOption = { id: string; name: string };

function formatDate(value: Date | string | null): string {
  return value ? new Date(value).toLocaleDateString("en-US") : "never";
}

function scopeLabel(key: ApiKeyRow): string {
  if (key.allAgents) return "All agents";
  return key.agentNames.length > 0 ? key.agentNames.join(", ") : "No agents";
}

function CreateKeyDialog({
  open,
  onOpenChange,
  agents,
  isAdmin,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agents: AgentOption[];
  isAdmin: boolean;
  onCreated: (token: string) => void;
}) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ApiKeyKind>("personal");
  const [restrict, setRestrict] = useState(false);
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [limit, setLimit] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scoped = kind === "service" || restrict;

  function toggle(id: string) {
    setAgentIds((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const { token } = await apiRequest<{ token: string }>("/api/api-keys", {
        method: "POST",
        body: JSON.stringify({
          name,
          kind,
          agentIds: scoped ? agentIds : null,
          monthlyLimitUsd:
            kind === "service" && limit.trim() !== "" ? Number(limit) : null,
        }),
      });
      setName("");
      setKind("personal");
      setRestrict(false);
      setAgentIds([]);
      setLimit("");
      onCreated(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>New API key</DialogTitle>
            <DialogDescription>
              For calling agents through /v1 and their MCP endpoints.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="key-name">Name</Label>
            <Input
              id="key-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Where it is used, e.g. claude-code"
              maxLength={100}
              required
            />
          </div>
          {isAdmin && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-sm font-medium">Kind</legend>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="kind"
                  className="mt-1"
                  checked={kind === "personal"}
                  onChange={() => setKind("personal")}
                />
                <span>
                  Personal
                  <span className="block text-xs text-muted-foreground">
                    Acts as you: runs are yours and use your memory. Stops
                    working if your account is turned off.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="kind"
                  className="mt-1"
                  checked={kind === "service"}
                  onChange={() => setKind("service")}
                />
                <span>
                  Service
                  <span className="block text-xs text-muted-foreground">
                    For an integration that serves other people: belongs to no
                    one, reaches only the agents you pick, and names each run's
                    subject with the x-subject-id header.
                  </span>
                </span>
              </label>
            </fieldset>
          )}
          {kind === "personal" && (
            <div className="flex items-center gap-2">
              <Checkbox
                id="key-restrict"
                checked={restrict}
                onCheckedChange={(checked) => setRestrict(checked === true)}
              />
              <Label htmlFor="key-restrict" className="font-normal">
                Only some agents
              </Label>
            </div>
          )}
          {scoped && (
            <div className="flex max-h-48 flex-col gap-2 overflow-auto rounded-lg border p-3">
              {agents.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No active agents yet.
                </p>
              )}
              {agents.map((agent) => (
                <div key={agent.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`key-agent-${agent.id}`}
                    checked={agentIds.includes(agent.id)}
                    onCheckedChange={() => toggle(agent.id)}
                  />
                  <Label
                    htmlFor={`key-agent-${agent.id}`}
                    className="font-normal"
                  >
                    {agent.name}
                  </Label>
                </div>
              ))}
            </div>
          )}
          {kind === "service" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="key-limit">Monthly limit (USD)</Label>
              <Input
                id="key-limit"
                type="number"
                min={0}
                step="any"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                placeholder="No limit"
              />
              <span className="text-xs text-muted-foreground">
                What the key can spend on models in a calendar month. You can
                change it later.
              </span>
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || (scoped && agentIds.length === 0)}
            >
              {pending ? "Creating..." : "Create key"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NewTokenDialog({
  token,
  onClose,
}: {
  token: string | null;
  onClose: () => void;
}) {
  const { copied, copy } = useCopyToClipboard();
  return (
    <Dialog open={token !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Copy your key now</DialogTitle>
          <DialogDescription>
            This is the only time it is shown: agentlathe keeps only a hash of
            it. Send it as{" "}
            <code className="font-mono">Authorization: Bearer</code>.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-lg border bg-muted/30 p-2">
          <code className="min-w-0 flex-1 break-all font-mono text-xs">
            {token}
          </code>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Copy the key"
            onClick={() => token && copy(token)}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </div>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ApiKeysManager({
  keys,
  agents,
  isAdmin,
  currentUserId,
}: {
  keys: ApiKeyRow[];
  agents: AgentOption[];
  isAdmin: boolean;
  currentUserId: string;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  async function revoke(key: ApiKeyRow) {
    if (!window.confirm(`Revoke "${key.name}"? Clients using it stop working.`))
      return;
    setRevoking(key.id);
    try {
      await apiRequest(`/api/api-keys/${key.id}`, { method: "DELETE" });
      toast.success("Key revoked.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setRevoking(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button onClick={() => setCreating(true)}>
          <PlusIcon />
          New key
        </Button>
      </div>
      {keys.length === 0 ? (
        <EmptyState
          title="No API keys yet"
          description="A key lets a client call agents through /v1 or MCP."
        />
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Key</TableHead>
                <TableHead>Agents</TableHead>
                {isAdmin && (
                  <>
                    <TableHead className="w-32">Spent this month</TableHead>
                    <TableHead className="w-40">Monthly limit</TableHead>
                  </>
                )}
                <TableHead className="w-28">Last used</TableHead>
                <TableHead className="w-28">Created</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.map((key) => (
                <TableRow
                  key={key.id}
                  className={key.revokedAt ? "opacity-55" : undefined}
                >
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{key.name}</span>
                      <Badge variant="outline">{key.kind}</Badge>
                      {key.revokedAt && (
                        <Badge variant="secondary">revoked</Badge>
                      )}
                    </div>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {key.tokenPrefix}…
                      {isAdmin &&
                        key.kind === "personal" &&
                        key.ownerUserId !== currentUserId &&
                        ` · ${key.ownerEmail}`}
                      {isAdmin &&
                        key.kind === "service" &&
                        key.creatorEmail &&
                        ` · made by ${key.creatorEmail}`}
                    </p>
                  </TableCell>
                  <TableCell className="max-w-xs truncate text-[12.5px] text-muted-foreground">
                    {scopeLabel(key)}
                  </TableCell>
                  {isAdmin &&
                    (key.kind === "service" ? (
                      <>
                        <TableCell>
                          <SpentThisMonth
                            spentUsd={key.spentUsd}
                            unpricedRuns={key.unpricedRuns}
                            limitUsd={key.monthlyLimitUsd}
                          />
                        </TableCell>
                        <TableCell>
                          <MonthlyLimit
                            endpoint={`/api/api-keys/${key.id}`}
                            label={`Monthly limit of ${key.name}`}
                            limitUsd={key.monthlyLimitUsd}
                          />
                        </TableCell>
                      </>
                    ) : (
                      <TableCell
                        colSpan={2}
                        className="text-[12.5px] text-muted-foreground"
                      >
                        Counts for its owner
                      </TableCell>
                    ))}
                  <TableCell className="text-[12.5px] text-muted-foreground">
                    {formatDate(key.lastUsedAt)}
                  </TableCell>
                  <TableCell className="text-[12.5px] text-muted-foreground">
                    {formatDate(key.createdAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    {!key.revokedAt && (
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={revoking === key.id}
                        onClick={() => revoke(key)}
                      >
                        Revoke
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <CreateKeyDialog
        open={creating}
        onOpenChange={setCreating}
        agents={agents}
        isAdmin={isAdmin}
        onCreated={(created) => {
          setCreating(false);
          setToken(created);
          router.refresh();
        }}
      />
      <NewTokenDialog token={token} onClose={() => setToken(null)} />
    </div>
  );
}
