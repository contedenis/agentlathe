import { db, getSettings } from "@agentlathe/db";
import type { ChatAccess } from "@agentlathe/db/constants";
import {
  fallbackContextLimit,
  getContextLimit,
  getInputModalities,
} from "@agentlathe/runner";
import { ArrowUpRightIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActiveBadge } from "@/components/active-badge";
import { AgentActionsMenu } from "@/components/agent-actions-menu";
import { AgentConnect } from "@/components/agent-connect";
import { AgentEditor } from "@/components/agent-editor";
import { AgentTabs } from "@/components/agent-tabs";
import { AgentWarningsBanner } from "@/components/agent-warnings-banner";
import { BreadcrumbTitle } from "@/components/breadcrumb-title";
import { CriteriaPanel } from "@/components/criteria-panel";
import { FailuresPanel } from "@/components/failures-panel";
import { PageHeader } from "@/components/page-header";
import { TestCasesPanel } from "@/components/test-cases-panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { namesOf, resourcesOf } from "@/lib/agent-build";
import { getDraftState } from "@/lib/agent-drafts";
import { isUuid } from "@/lib/api-helpers";
import { getAgentFailures } from "@/lib/failures";
import { MEMORY_SCOPE_LABEL } from "@/lib/memory-rules";
import { memoryConfigOf } from "@/lib/memory-settings";
import { getOpenRouterModels } from "@/lib/openrouter-models";
import {
  agentWasUsed,
  getAgentCriteria,
  getAgentDetail,
  getAgentFormCatalogs,
  getCriteriaCopySources,
} from "@/lib/queries";
import { listAgentChatGroupIds, listGroupOptions } from "@/lib/queries-groups";
import { listCollectionOptions } from "@/lib/queries-knowledge";
import { countRunWarnings, WARNING_WINDOW_DAYS } from "@/lib/queries-memory";
import { listAgentSchedules } from "@/lib/queries-schedules";
import { describeTrigger } from "@/lib/scheduler/calendar";
import { coveredFailures } from "@/lib/test-cases";
import { getTestCases } from "@/lib/test-runs";

const MEMORY_CONTEXT_SHARE = 0.25;

export default async function AgentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ builder?: string }>;
}) {
  const [{ id }, { builder }] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();
  const [
    agent,
    state,
    criteriaData,
    copySources,
    failures,
    testCases,
    agentSchedules,
    runWarnings,
    catalogs,
    collections,
    models,
    settings,
    groups,
    chatGroupIds,
    wasUsed,
  ] = await Promise.all([
    getAgentDetail(id),
    getDraftState(id),
    getAgentCriteria(id),
    getCriteriaCopySources(id),
    getAgentFailures(id).then(async (found) => ({
      ...found,
      covered: await coveredFailures(id, found.failures),
    })),
    getTestCases(id),
    listAgentSchedules(id),
    countRunWarnings(id),
    getAgentFormCatalogs(id),
    listCollectionOptions(),
    getOpenRouterModels(),
    getSettings(),
    listGroupOptions(),
    listAgentChatGroupIds(id),
    agentWasUsed(id),
  ]);
  if (!agent || !state) notFound();
  const usedMemories = agent.memoryStores.filter(
    (store) => store.isActive || store.scope === "custom",
  );
  const memoryTokens = Math.ceil(
    agent.memoryStores
      .filter((store) => store.isActive)
      .reduce((sum, store) => sum + store.charLimit, 0) / 4,
  );
  const [contextLimit, modalities, draftResources] = await Promise.all([
    memoryTokens > 0 ? getContextLimit(agent.model) : 0,
    getInputModalities(agent.model),
    state.draft && resourcesOf(db, [state.draft.config]),
  ]);
  const memoryShare = contextLimit ? memoryTokens / contextLimit : 0;
  const names = {
    ...(draftResources && namesOf(draftResources)),
    ...Object.fromEntries(
      [
        ...agent.skills,
        ...agent.tools,
        ...agent.subAgents,
        ...agent.mcpTools.map((group) => ({
          id: group.serverId,
          name: group.serverName,
        })),
        ...catalogs.skills,
        ...catalogs.tools,
        ...catalogs.subAgentCandidates,
        ...catalogs.mcpServers,
        ...collections,
      ].map((item) => [item.id, item.name]),
    ),
  };

  return (
    <div className="flex flex-col gap-4">
      <BreadcrumbTitle name={agent.name} />
      <PageHeader
        eyebrow="Agent · detail"
        title={agent.name}
        description={agent.description ?? undefined}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <ActiveBadge isActive={agent.isActive} />
            <Button
              variant="ghost"
              nativeButton={false}
              render={<Link href={`/runs?agent=${agent.id}`} />}
            >
              Runs
              <ArrowUpRightIcon />
            </Button>
            <Button
              variant="ghost"
              nativeButton={false}
              render={<Link href={`/metrics/${agent.id}`} />}
            >
              Metrics
              <ArrowUpRightIcon />
            </Button>
            <AgentActionsMenu
              agentId={id}
              isActive={Boolean(agent.isActive)}
              wasUsed={wasUsed}
            />
          </div>
        }
      />

      <AgentWarningsBanner warnings={agent.warnings} />

      {memoryShare > MEMORY_CONTEXT_SHARE && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Memory can take a large share of the context</AlertTitle>
          <AlertDescription>
            Full, its memory adds about {memoryTokens.toLocaleString("en-US")}{" "}
            tokens to every run, {Math.round(memoryShare * 100)}% of the{" "}
            {contextLimit.toLocaleString("en-US")} tokens {agent.model} takes.
            Lower its character limit or use a model with a larger context.
          </AlertDescription>
        </Alert>
      )}

      {runWarnings.length > 0 && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Runs that ran without part of their context</AlertTitle>
          <AlertDescription>
            <ul>
              {runWarnings.map((warning) => (
                <li key={warning.message}>
                  {warning.runs} {warning.runs === 1 ? "run" : "runs"} in the
                  last {WARNING_WINDOW_DAYS} days: {warning.message}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <AgentTabs>
        <TabsList>
          <TabsTrigger value="build">Build</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="evaluation">Evaluation</TabsTrigger>
          <TabsTrigger value="connect">Connect</TabsTrigger>
        </TabsList>

        <AgentEditor
          initial={{
            ...state.published,
            id: agent.id,
            name: agent.name,
            slug: agent.slug,
            description: agent.description,
            recordTraffic: agent.recordTraffic,
            showReasoning: agent.showReasoning,
            autoEvaluate: agent.autoEvaluate,
            memory: memoryConfigOf(agent.memoryStores),
            chat: {
              access: agent.chatAccess as ChatAccess,
              groupIds: chatGroupIds,
            },
          }}
          state={state}
          tests={testCases}
          names={names}
          catalogs={catalogs}
          collections={collections}
          models={models}
          contextFallback={fallbackContextLimit()}
          groups={groups}
          acceptsImages={modalities === null || modalities.includes("image")}
          showMemoryKey={agent.memoryStores.some(
            (store) => store.scope === "custom",
          )}
          builderConfigured={Boolean(settings.builderModel)}
          builderOpen={builder !== undefined}
        >
          <Card>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">What it remembers</dt>
                <dd>
                  {usedMemories.length === 0 ? (
                    "None"
                  ) : (
                    <ul className="flex flex-col gap-0.5">
                      {usedMemories.map((store) => (
                        <li key={store.id}>
                          <Link
                            href={`/memory/${store.id}`}
                            className="hover:underline"
                          >
                            {MEMORY_SCOPE_LABEL[store.scope]}
                          </Link>
                          {store.scope === "custom" && (
                            <span className="text-muted-foreground">
                              {" "}
                              · {store.name}
                              {!store.isActive && " (inactive)"}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
                <dt className="text-muted-foreground">Schedules</dt>
                <dd>
                  {agentSchedules.length === 0 ? (
                    "None"
                  ) : (
                    <ul className="flex flex-col gap-0.5">
                      {agentSchedules.map((schedule) => (
                        <li key={schedule.id}>
                          <Link
                            href={`/schedules/${schedule.id}`}
                            className="hover:underline"
                          >
                            {schedule.name}
                          </Link>
                          <span className="text-muted-foreground">
                            {" "}
                            · {describeTrigger(schedule)}
                            {!schedule.isActive &&
                              (schedule.pausedReason
                                ? " (paused)"
                                : " (inactive)")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </dl>
            </CardContent>
          </Card>
        </AgentEditor>

        <TabsContent
          value="evaluation"
          keepMounted
          className="mt-3 flex flex-col gap-6"
        >
          <CriteriaPanel
            agentId={id}
            autoEvaluate={agent.autoEvaluate}
            recordTraffic={agent.recordTraffic}
            criteria={criteriaData.criteria}
            lastEvaluationError={criteriaData.lastEvaluationError}
            copySources={copySources}
          />
          <FailuresPanel
            agentId={id}
            builderConfigured={Boolean(settings.builderModel)}
            {...failures}
          />
          <TestCasesPanel
            agentId={id}
            draftSavedAt={state.draft?.savedAt ?? null}
            {...testCases}
          />
        </TabsContent>

        <TabsContent value="connect" className="mt-3">
          <AgentConnect slug={agent.slug} />
        </TabsContent>
      </AgentTabs>
    </div>
  );
}
