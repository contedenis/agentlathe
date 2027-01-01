import Link from "next/link";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";

const SECTIONS = [
  { id: "first-agent", title: "Your first agent" },
  { id: "what-goes-where", title: "What goes where" },
  { id: "tools", title: "Tools" },
  { id: "memory", title: "Memory" },
  { id: "knowledge", title: "Knowledge" },
  { id: "chat", title: "Chat and access" },
  { id: "review", title: "Recording and evaluation" },
  { id: "faq", title: "Questions" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function Section({ id, children }: { id: SectionId; children: ReactNode }) {
  const title = SECTIONS.find((section) => section.id === id)?.title;
  return (
    <section id={id} className="flex scroll-mt-20 flex-col gap-3 border-t pt-6">
      <h2 className="text-[17px] font-semibold tracking-[-0.015em]">{title}</h2>
      {children}
    </section>
  );
}

function H3({ children }: { children: ReactNode }) {
  return <h3 className="mt-2 text-[14px] font-semibold">{children}</h3>;
}

function P({ children }: { children: ReactNode }) {
  return (
    <p className="text-[13.5px] leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}

function List({ children }: { children: ReactNode }) {
  return (
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[13.5px] leading-relaxed text-muted-foreground">
      {children}
    </ul>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return (
    <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-[13.5px] leading-relaxed text-muted-foreground">
      {children}
    </ol>
  );
}

function B({ children }: { children: ReactNode }) {
  return <strong className="font-medium text-foreground">{children}</strong>;
}

function C({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px] text-foreground">
      {children}
    </code>
  );
}

function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-foreground underline underline-offset-2">
      {children}
    </Link>
  );
}

function Table({
  head,
  rows,
}: {
  head: [string, string, ...string[]];
  rows: [string, ...ReactNode[]][];
}) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-left text-[13px]">
        <thead className="bg-muted/50 text-[12px] text-muted-foreground">
          <tr>
            {head.map((cell) => (
              <th key={cell} className="px-3 py-2 font-medium">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]} className="border-t align-top">
              {row.map((cell, cellIndex) => (
                <td
                  key={head[cellIndex]}
                  className={
                    cellIndex === 0
                      ? "px-3 py-2 font-medium"
                      : "px-3 py-2 text-muted-foreground"
                  }
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Question({
  question,
  children,
}: {
  question: string;
  children: ReactNode;
}) {
  return (
    <details className="group rounded-lg border px-4 py-3">
      <summary className="cursor-pointer text-[13.5px] font-medium">
        {question}
      </summary>
      <div className="mt-2 flex flex-col gap-2">{children}</div>
    </details>
  );
}

export default function GuidePage() {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        eyebrow="Workshop · guide"
        title="Guide"
        description="How to set up an agent, which option does what, and when you need each one."
      />

      <nav
        aria-label="Guide sections"
        className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px]"
      >
        {SECTIONS.map((section) => (
          <a
            key={section.id}
            href={`#${section.id}`}
            className="text-muted-foreground hover:text-foreground"
          >
            {section.title}
          </a>
        ))}
      </nav>

      <Section id="first-agent">
        <P>
          Start small: a prompt and a model are an agent. Add the rest only when
          a run shows the agent needs it.
        </P>
        <Steps>
          <li>
            <A href="/agents/new">Agents → New agent</A>. Give it a name, pick a
            model and write a system prompt that says what the agent is for, who
            it talks to and what it must not do. If you set a builder model in{" "}
            <A href="/settings">Settings</A>, <B>Describe it to the builder</B>{" "}
            fills the form for you to review.
          </li>
          <li>
            Save and try it in the chat of its <B>Build</B> tab, with the kind
            of messages it will really get. Its tools run for real there, so a
            test can send an actual email. What you change later is a draft:
            people keep getting the published agent until you choose{" "}
            <B>Review and publish</B>, and <B>History</B> takes you back to an
            earlier version.
          </li>
          <li>
            When it needs to act or look something up, attach{" "}
            <A href="#tools">tools</A>. When it needs your documents, attach{" "}
            <A href="#knowledge">knowledge</A>. When it needs to remember things
            between conversations, turn on <A href="#memory">memory</A>.
          </li>
          <li>
            Before anyone uses it, write a few <A href="#review">test cases</A>{" "}
            in the <B>Evaluation</B> tab, and run them again after each change.
          </li>
          <li>
            To let people use it, put it in the <A href="#chat">chat</A> from
            its <B>Settings</B> tab. The <B>Connect</B> tab shows how to call it
            from your code (an OpenAI-compatible API) or from an MCP client such
            as an editor, with a key from <A href="/api-keys">API keys</A>.
          </li>
          <li>
            Review what it did on <A href="/runs">Runs</A>: note what went wrong
            with <B>Note a fix</B>, and write criteria in the <B>Evaluation</B>{" "}
            tab so a judge checks every new run.
          </li>
        </Steps>
      </Section>

      <Section id="what-goes-where">
        <P>
          Most confusion comes from options that look alike. Pick by what you
          want the agent to do:
        </P>
        <Table
          head={["You want the agent to…", "Use"]}
          rows={[
            [
              "Always behave a certain way, follow a few fixed rules",
              <>
                The <B>system prompt</B>
              </>,
            ],
            [
              "Follow a long procedure, but only in some conversations",
              <>
                A <A href="/skills">skill</A>. Only its name and description are
                in every run; the text is read when the agent needs it.
              </>,
            ],
            [
              "Compute something exactly: dates, arithmetic, parsing",
              "A skill with a script",
            ],
            [
              "Read or change data in another system",
              <>
                An <A href="/tools">HTTP tool</A> or the tools of an{" "}
                <A href="/mcp-servers">MCP server</A>
              </>,
            ],
            [
              "Hand a well-defined task to a specialist",
              "Another agent, attached as a sub-agent",
            ],
            [
              "Look things up in documents you have: manuals, policies, FAQs",
              <>
                <A href="/knowledge">Knowledge</A>, in <B>Search</B> mode
              </>,
            ],
            [
              "Keep a short reference in mind on every run",
              <>
                Knowledge in <B>Always read</B> mode, or the system prompt if it
                is short and rarely changes
              </>,
            ],
            [
              "Remember what it learned in earlier runs",
              <B key="memory">Memory</B>,
            ],
            [
              "Run on its own, at a set time",
              <>
                A <A href="/schedules">schedule</A>
              </>,
            ],
          ]}
        />
        <H3>Memory or knowledge?</H3>
        <Table
          head={["", "Knowledge", "Memory"]}
          rows={[
            [
              "Who writes it",
              "You, by uploading documents",
              "The agent, while it works",
            ],
            [
              "Size",
              "Large: up to 20 MB per document",
              "Small: 8,000 characters by default, 20,000 at most",
            ],
            [
              "How the agent gets it",
              "It searches for the passages it needs, or reads short collections whole",
              "All of it is added to its instructions on every run",
            ],
            [
              "When it changes",
              "When you upload or delete a document",
              "After each run that changed it, seen from the next run",
            ],
            [
              "Example",
              "The refund policy, a product manual",
              "“This customer prefers email”, “The team deploys on Thursdays”",
            ],
          ]}
        />
      </Section>

      <Section id="tools">
        <P>
          The agent picks a tool by its name and description, so a clear
          description matters as much as the tool itself: say what it does and
          when to use it.
        </P>
        <List>
          <li>
            <B>HTTP tools</B> call a URL of yours: the agent fills a JSON input
            you describe with a schema, and gets the response text back. If the
            call fails, the agent sees the error and can retry.
          </li>
          <li>
            <B>MCP tools</B> come from an MCP server you register. You pick each
            tool an agent may use; there is no &ldquo;all tools&rdquo; option,
            so a new tool on the server never reaches an agent by surprise. If
            the server describes a tool badly, the pencil on it puts your text
            in place of the server&apos;s.
          </li>
          <li>
            <B>Skills</B> are instructions the agent loads when it needs them.
            Five long playbooks cost five lines of context until one is used. A
            skill with a script also becomes a tool that runs code in a sandbox.
          </li>
          <li>
            <B>Sub-agents</B> are other agents this one can hand a task to. The
            sub-agent gets only the task, not the conversation, and its{" "}
            <B>description</B> is what tells this agent when to use it. Open its
            call on the page of a run to see what it did.
          </li>
        </List>
        <H3>Approvals</H3>
        <P>
          A tool that changes something (closes a ticket, sends an email) can
          require approval. The Playground asks you before it runs, the chat
          asks the person in it, and an MCP client that supports it asks its
          user. Calls through the API, schedules and sub-agents have nobody to
          ask, so the tool is denied and the agent is told why.
        </P>
      </Section>

      <Section id="memory">
        <P>
          Memory is a short list of notes the agent keeps between runs. At the
          start of every run the notes are added to the end of its instructions;
          during the run it can add, change or delete them. The changes are
          saved when the run ends, so they show from the next run on, never in
          the run that made them.
        </P>
        <H3>Which memory</H3>
        <Table
          head={["Memory", "What it is for", "Example"]}
          rows={[
            [
              "Agent memory",
              "One memory for every run. Everything the agent keeps is seen by every caller.",
              "An internal assistant that learns the team's conventions",
            ],
            [
              "Per subject",
              "One memory for each subject, so what it learns about one is never shown to another.",
              "A support agent that remembers each customer",
            ],
            [
              "Custom key",
              "One memory, loaded only when the request sends the key you set. Other calls run without it.",
              "Production traffic sends the key; tests and one-off calls leave the memory alone",
            ],
          ]}
        />
        <H3>Subjects and keys</H3>
        <P>
          A <B>subject</B> is who or what a run acts for: a customer, an
          account, a ticket. Your code sends it in the <C>x-subject-id</C>{" "}
          header with a service key; in the Playground it is{" "}
          <B>Act as subject</B>, on a schedule <B>Subject</B>. A personal API
          key always acts for its owner, whatever the header says. A custom-key
          memory reads the <C>x-memory-key</C> header the same way. Both are
          labels, not passwords: the integration holding the service key decides
          them, so it must set them from who it knows its user is.
        </P>
        <P>
          A run that lacks what its memory needs goes on without memory and says
          so on its run page. It never fails for it.
        </P>
        <H3>Settings</H3>
        <List>
          <li>
            <B>Purpose</B> tells the agent what to keep. Be specific:
            &ldquo;What each customer told you about their plan, devices and
            preferences&rdquo; works far better than &ldquo;Useful facts&rdquo;.
          </li>
          <li>
            <B>Character limit</B> caps the memory, and with it what it adds to
            every run. Past 90% the agent&apos;s model consolidates it down to
            60%, merging and dropping notes. A merged or dropped note keeps its
            history and can be restored.
          </li>
          <li>
            <B>Require approval</B> holds the agent&apos;s changes until a
            person approves them on the <A href="/memory">Memory</A> page. Use
            it when the agent reads text from people you do not trust, who could
            try to plant notes in it.
          </li>
        </List>
        <P>
          The <A href="/memory">Memory</A> page shows every memory: you can
          read, edit, pin and restore notes, and see which run changed what.
        </P>
      </Section>

      <Section id="knowledge">
        <P>
          Knowledge is documents an agent can consult. Create a collection in{" "}
          <A href="/knowledge">Knowledge</A>, upload PDFs (with selectable
          text), Markdown or plain text, and attach the collection to the agent.
        </P>
        <List>
          <li>
            <B>The collection&apos;s description</B> is what the agent reads to
            decide when to search it. &ldquo;Refund, shipping and warranty
            policies, current as of this year&rdquo; works better than
            &ldquo;Policies&rdquo;.
          </li>
          <li>
            <B>Check the extracted text</B> on a document&apos;s page: it is
            what the agent sees. A scanned PDF without a text layer has none.
          </li>
        </List>
        <H3>Search or Always read</H3>
        <Table
          head={["Mode", "What happens", "Use it for"]}
          rows={[
            [
              "Search",
              "The agent gets a search tool and calls it when it needs to. It gets the ten passages closest in meaning to its query.",
              "Large collections, where only a small part matters to each question",
            ],
            [
              "Always read",
              "The whole text is added to the agent's instructions on every run.",
              "Short documents the agent must always keep in mind",
            ],
          ]}
        />
        <P>
          Search finds meaning, not exact text: an order number or an error code
          may not come back first. Collections read whole share a quarter of the
          model&apos;s context; one that does not fit is searched instead for
          that run, and the run says so.
        </P>
      </Section>

      <Section id="chat">
        <P>
          The <A href="/chat">chat</A> is where the rest of your team talks to
          the agents you publish. What each account can do depends on its role:
        </P>
        <Table
          head={["Role", "What it can do"]}
          rows={[
            ["User", "Chat with the agents published for them. No dashboard."],
            [
              "Editor",
              "Build agents, tools, skills, knowledge and schedules, and review runs. In the chat, sees every active agent.",
            ],
            [
              "Admin",
              "Everything. Only an admin manages users, settings, MCP servers and the scripts of skills, and deletes a memory or an agent that was used outside the Playground.",
            ],
          ]}
        />
        <List>
          <li>
            <B>Who can chat with an agent</B> is set in its <B>Settings</B> tab:{" "}
            <B>Not in the chat</B> (the default), <B>Everyone</B>, or{" "}
            <B>Some groups</B>. Admins make groups and give people their role on{" "}
            <A href="/users">Users</A>; a new account waits as pending until
            then, unless an admin lets new accounts in as users.
          </li>
          <li>
            Admins can limit what each person spends on models in a month, for
            everyone, per group or per person, on <A href="/users">Users</A>. At
            the limit, new messages are refused until the next month.
          </li>
          <li>
            Each chat turn is a run with source <B>Chat</B>, recorded with its
            messages. People can attach files, approve gated tools themselves,
            and rate an answer 👍 or 👎. An ⓘ by an attached file says when the
            agent will not get all of it.
          </li>
          <li>
            An answer cut off by <B>Stop</B> or a restart says so and offers{" "}
            <B>Try again</B>, naming the tools it had already used: trying again
            may repeat what they did.
          </li>
          <li>
            A 👎 lands in <B>Needs attention</B> on Home and Runs, with the
            person&apos;s comment, until someone marks it reviewed on the run
            page.
          </li>
          <li>
            The chat shows what the agent is doing, not what its tools received
            or returned. <B>Show its reasoning in the chat</B>, on the same
            card, also lets people open the model&apos;s reasoning, which often
            repeats the system prompt and tool results.
          </li>
          <li>
            An agent with one shared memory carries what one person tells it to
            everyone else who chats with it. Give a published agent a memory per
            subject instead: in the chat, the subject is the person.
          </li>
          <li>
            Code and other tools reach agents through{" "}
            <A href="/api-keys">API keys</A>. A <B>personal</B> key acts as you,
            with your memory. A <B>service</B> key, made by an admin, reaches
            only the agents it lists and names the subject of each run, for an
            integration that serves other people.
          </li>
        </List>
      </Section>

      <Section id="review">
        <P>
          What makes the workshop useful is reviewing what agents actually did.
        </P>
        <List>
          <li>
            <B>Which runs are recorded</B> is set per source in{" "}
            <A href="/settings">Settings</A>: Playground, chat and schedule runs
            by default, API and MCP calls only if you turn them on.
          </li>
          <li>
            <B>Record external traffic</B>, on each agent, also stores the
            messages of its API and MCP calls, so you can read and judge them.
            Playground, draft, chat and schedule runs always keep their
            messages.
          </li>
          <li>
            <B>Runs and their messages are deleted</B> after 180 days by
            default. An admin can change it in <A href="/settings">Settings</A>.
          </li>
          <li>
            <B>Criteria</B> are yes/no questions a judge answers about every
            run, written in the agent&apos;s <B>Evaluation</B> tab. With{" "}
            <B>Evaluate new runs automatically</B> on, each new run with stored
            messages is judged as soon as it ends.
          </li>
          <li>
            <B>Needs review</B>, on <A href="/runs">Runs</A>, lists the runs the
            judge was not sure about. On the run page, <B>Pass</B> or{" "}
            <B>Fail</B> records your own verdict, which counts instead of the
            judge&apos;s, also when the judge was sure and wrong.
          </li>
          <li>
            <B>Note a fix</B> on a turn or a tool call records what went wrong
            and what to change. <B>Improve with builder</B> reads those notes
            and the failed verdicts and proposes a change.
          </li>
          <li>
            <B>Failures that repeat</B>, in the same <B>Evaluation</B> tab,
            shows what goes wrong in the most runs. <B>Group them</B> joins the
            notes and thumbs down about the same failure. Once you publish the
            fix, <B>Mark as fixed</B> takes it off the list; it comes back if it
            happens again.
          </li>
          <li>
            <B>Test cases</B>, below them, are messages to check a change
            against. <B>Write a case</B> takes a message and a yes/no question
            for the judge, and needs no runs; the builder can propose some too.{" "}
            <B>Add cases</B>, on a failure, copies runs that had it, and{" "}
            <B>Add good runs</B>, runs that went well.
          </li>
          <li>
            <B>Run with the draft</B> answers every case and says what the draft
            fixes and breaks, and what the answers cost with it and without it.
            A tool call with no recorded result is simulated, unless you marked
            the tool <B>Only reads</B>.
          </li>
          <li>
            <B>Try with draft</B>, on a run whose agent has a draft, repeats its
            last message with it and shows both answers side by side, before you
            publish.
          </li>
          <li>
            <A href="/metrics">Metrics</A> compares agent versions, so you can
            tell whether your last change helped.
          </li>
        </List>
      </Section>

      <Section id="faq">
        <Question question="My agent did not remember something it was told.">
          <List>
            <li>
              Changes to memory show from the next run, not in the run that made
              them.
            </li>
            <li>
              A per-subject memory needs a subject on the run, and a custom-key
              memory the exact key. Without them the run page shows a warning.
            </li>
            <li>
              With <B>Require approval</B> on, the change waits on the Memory
              page until someone approves it.
            </li>
            <li>
              The agent decides what to keep. If it keeps the wrong things, make
              the <B>Purpose</B> more specific.
            </li>
          </List>
        </Question>
        <Question question="Search does not find something that is in the document.">
          <P>
            Search matches meaning, so exact strings like codes and ids can be
            missed. Check the document&apos;s extracted text first; if it is
            there, use <B>Always read</B> for short reference lists, or a tool
            that looks the value up.
          </P>
        </Question>
        <Question question="My agent stops before finishing.">
          <P>
            It reached <B>Max steps</B>: each model call is a step, and a task
            with many tool calls needs more of them. A run is also stopped after
            30 minutes by default, or after 5 without a word from its model, and
            then recorded as failed. One marked <B>interrupted</B> was cut from
            outside: someone stopped it, its client left or the app restarted.
          </P>
        </Question>
        <Question question="My agent does not use an MCP tool when it should.">
          <P>
            It decides by the description, which the server writes. Correct it
            with the pencil on the selected tool, under <B>Build</B> →{" "}
            <B>Tools</B>. It applies at once, without publishing, to every agent
            that uses the tool, and <B>Use the server&apos;s</B> takes it back.
          </P>
        </Question>
        <Question question="A tool that needs approval is always denied.">
          <P>
            Calls through the API, schedules and sub-agents have nobody to ask,
            so gated tools are denied there. Use the Playground, the chat or an
            MCP client that supports approvals, or remove the gate if the tool
            is safe to run unattended.
          </P>
        </Question>
        <Question question="Can I test an agent that nobody has used yet?">
          <P>
            Yes. <B>Write a case</B>, in its <B>Evaluation</B> tab, or ask the
            builder for some, and run them. Each is one message, answered with
            the agent&apos;s memory empty. Make up every name and detail:{" "}
            <B>Forget subject</B> does not find a written case.
          </P>
        </Question>
        <Question question="I changed an agent and people still get the old one.">
          <P>
            What you change on the <B>Build</B> tab is a draft. Choose{" "}
            <B>Review and publish</B> to put it in front of them. The{" "}
            <B>Settings</B> tab is not part of the draft: it applies as soon as
            you save it.
          </P>
        </Question>
        <Question question="Evaluating a run fails.">
          <P>
            The Evaluation tab shows the error. The usual causes are a judge
            model that cannot answer yes/no questions, chosen under{" "}
            <A href="/settings">Settings</A>, or a provider that serves no
            judge, such as a local one: then whoever runs the server has to set{" "}
            <C>JUDGE_URL</C> and <C>JUDGE_API_KEY</C>.
          </P>
        </Question>
        <Question question="Metrics shows a dash instead of the cost.">
          <P>
            The provider did not say what the runs cost, and nobody publishes a
            price for that agent&apos;s model. It is normal for a model you run
            yourself. Runs, tokens and latency are measured all the same.
          </P>
        </Question>
        <Question question="The agent misses the images or tables of an attached PDF.">
          <P>
            Only some models read a PDF as it is; the rest get its text, so
            images, layout and scanned pages are lost. Attach those pages as
            images, if the model reads images, or use a model that reads files.
          </P>
        </Question>
        <Question question="My API calls do not show on Runs.">
          <P>
            API and MCP runs are not recorded by default. Turn them on under{" "}
            <A href="/settings">Settings</A>, and turn on{" "}
            <B>Record external traffic</B> on the agent to keep their messages.
          </P>
        </Question>
        <Question question="The API ignores my temperature, max_tokens or tools.">
          <P>
            On purpose: an agent answers as you built and tested it, whoever
            calls it, and only uses the tools you attached to it here. What a
            client can choose is the format: <C>response_format</C> asks for
            JSON.
          </P>
        </Question>
        <Question question="My API calls get a 401 or a 403.">
          <P>
            A 401 is the key: the API and MCP need one, sent as{" "}
            <C>Authorization: Bearer &lt;key&gt;</C>. Create one under{" "}
            <A href="/api-keys">API keys</A>; it is shown only once. A 403 means
            the call goes to an address the server does not know as its own:
            whoever runs it has to set <C>APP_URL</C> to that address.
          </P>
        </Question>
        <Question question="Someone does not see an agent in the chat.">
          <P>
            Check <B>Chat</B> in the agent&apos;s <B>Settings</B> tab, that the
            agent is active, and, for <B>Some groups</B>, that the person is in
            one of them on <A href="/users">Users</A>. An account that is still
            pending sees nothing.
          </P>
        </Question>
        <Question question="Someone reached their spending limit.">
          <P>
            Their new messages, and the calls with their API keys, are refused
            until the first of the next month. To let them go on, an admin
            changes their limit on <A href="/users">Users</A>, which takes
            effect at once. The table says whether it is their own, their
            group&apos;s or everyone&apos;s. A service key has its limit on{" "}
            <A href="/api-keys">API keys</A>.
          </P>
          <P>
            Schedules, the builder, the judge and test cases do not count, and
            neither does a model with no known price, such as one you run
            yourself: the table says how many of those runs there were, and a
            limit does not stop them.
          </P>
        </Question>
        <Question question="My schedule skipped a run, or paused itself.">
          <P>
            A run that comes due while the app is down, or while the previous
            one is still going, is skipped and not made up later. After five
            failed or blocked runs in a row, over at least a day, the schedule
            pauses and says why on its page; activate it again once that is
            solved.
          </P>
        </Question>
        <Question question="Someone left the team, or wants their data deleted.">
          <P>
            If they only left, an admin turns their account off on{" "}
            <A href="/users">Users</A>: they cannot sign in, and nothing is
            deleted. <B>Forget subject</B>, on <A href="/runs">Runs</A> filtered
            by a subject and also only for admins, is for when their data has to
            go: it deletes their chats, their memory, the messages of their
            runs, the test cases made from those runs and the schedules that act
            for them. It cannot be undone, and it does not remove the account.
          </P>
        </Question>
        <Question question="Can I change an agent's ID?">
          <P>
            Yes, but the ID is the model name in the API and part of the MCP
            address: every client calling the agent by it stops working until
            you update it.
          </P>
        </Question>
      </Section>

      <P>
        Every option in detail, with API examples: <C>docs/USAGE.md</C> in the
        repository.
      </P>
    </div>
  );
}
