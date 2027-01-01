"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  WRITTEN_CASES_MAX,
  type WrittenCaseDraft,
  writtenCasesSchema,
} from "@/app/api/agents/[id]/test-cases/schema";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/mutate";

const FIELDS = [
  "message",
  "question",
  "passDescription",
  "failDescription",
] as const;
type Field = (typeof FIELDS)[number];
type Values = Record<Field, string> & { id: number };
type Problem = { message: string; fieldId?: string };

const casesOf = (count: number) => `${count} ${count === 1 ? "case" : "cases"}`;
const fieldId = (id: number, field: Field) => `written-case-${id}-${field}`;

const valuesOf = (id: number, draft?: WrittenCaseDraft): Values => ({
  id,
  message: draft?.message ?? "",
  question: draft?.question ?? "",
  passDescription: draft?.passDescription ?? "",
  failDescription: draft?.failDescription ?? "",
});

function ErrorText({ problem }: { problem: Problem }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (problem) ref.current?.scrollIntoView({ block: "center" });
  }, [problem]);
  return (
    <p ref={ref} role="alert" className="text-sm break-words text-destructive">
      {problem.message}
    </p>
  );
}

function CaseField({
  values,
  field,
  label,
  rows,
  placeholder,
  problem,
  onChange,
}: {
  values: Values;
  field: Field;
  label: string;
  rows: number;
  placeholder?: string;
  problem: Problem | null;
  onChange: (value: string) => void;
}) {
  const id = fieldId(values.id, field);
  const wrong = problem?.fieldId === id;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        rows={rows}
        value={values[field]}
        placeholder={placeholder}
        aria-invalid={wrong || undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {wrong && <ErrorText problem={problem} />}
    </div>
  );
}

function WrittenCasesForm({
  agentId,
  draft,
  saving,
  onSaved,
  onClose,
}: {
  agentId: string;
  draft?: WrittenCaseDraft[] | null;
  saving: RefObject<boolean>;
  onSaved?: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [cases, setCases] = useState<Values[]>(() =>
    draft?.length
      ? draft.map((item, index) => valuesOf(index, item))
      : [valuesOf(0)],
  );
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  function update(id: number, field: Field, value: string) {
    if (problem?.fieldId === fieldId(id, field)) setProblem(null);
    setCases((current) =>
      current.map((item) =>
        item.id === id ? { ...item, [field]: value } : item,
      ),
    );
  }

  const add = () =>
    setCases((current) => [
      ...current,
      valuesOf(Math.max(...current.map(({ id }) => id)) + 1),
    ]);

  function remove(id: number) {
    setProblem(null);
    setCases((current) => current.filter((item) => item.id !== id));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const parsed = writtenCasesSchema.safeParse(cases);
    if (!parsed.success) {
      const { message, path } = parsed.error.issues[0];
      const [index, field] = path;
      const wrong = typeof index === "number" ? cases[index] : undefined;
      const wrongField = FIELDS.find((name) => name === field);
      if (!wrong || !wrongField) return setProblem({ message });
      const id = fieldId(wrong.id, wrongField);
      setProblem({
        message:
          cases.length === 1
            ? message
            : `Case ${Number(index) + 1}: ${message}`,
        fieldId: id,
      });
      document.getElementById(id)?.focus();
      return;
    }
    setProblem(null);
    setPending(true);
    saving.current = true;
    try {
      const { created } = await apiRequest<{ created: number }>(
        `/api/agents/${agentId}/test-cases`,
        {
          method: "POST",
          body: JSON.stringify({ kind: "written", cases: parsed.data }),
        },
      );
      toast.success(`Added ${casesOf(created)}.`);
      onSaved?.();
      onClose();
      router.refresh();
    } catch (err) {
      setProblem({
        message:
          err instanceof Error ? err.message : "Could not save the cases.",
      });
      setPending(false);
    } finally {
      saving.current = false;
    }
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      className="flex min-w-0 flex-col gap-4"
    >
      {cases.map((item, index) => {
        const field = (
          name: Field,
          label: string,
          rows: number,
          placeholder?: string,
        ) => (
          <CaseField
            values={item}
            field={name}
            label={label}
            rows={rows}
            placeholder={placeholder}
            problem={problem}
            onChange={(value) => update(item.id, name, value)}
          />
        );
        return (
          <fieldset
            key={item.id}
            className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
          >
            <legend className="sr-only">Case {index + 1}</legend>
            {cases.length > 1 && (
              <div className="flex items-center justify-between gap-2">
                <p aria-hidden className="text-xs font-semibold">
                  Case {index + 1}
                </p>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove case ${index + 1}`}
                  disabled={pending}
                  onClick={() => remove(item.id)}
                >
                  <Trash2Icon />
                </Button>
              </div>
            )}
            {field(
              "message",
              "Message",
              3,
              "I bought a lamp 40 days ago. Can I still return it?",
            )}
            {field(
              "question",
              "Question",
              2,
              "Did it say that returns close after 30 days?",
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {field("passDescription", "Passes when (optional)", 2)}
              {field("failDescription", "Fails when (optional)", 2)}
            </div>
          </fieldset>
        );
      })}

      <Button
        type="button"
        size="sm"
        variant="outline"
        className="self-start"
        disabled={pending || cases.length >= WRITTEN_CASES_MAX}
        onClick={add}
      >
        <PlusIcon />
        Add another case
      </Button>

      {problem && !problem.fieldId && <ErrorText problem={problem} />}

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : `Save ${casesOf(cases.length)}`}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function WrittenCasesDialog({
  agentId,
  open,
  onOpenChange,
  draft,
  onSaved,
}: {
  agentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft?: WrittenCaseDraft[] | null;
  onSaved?: () => void;
}) {
  const saving = useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) =>
        saving.current ? details.cancel() : onOpenChange(next)
      }
    >
      <DialogContent
        initialFocus={() => document.getElementById(fieldId(0, "message"))}
        className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>
            {draft ? "Review the test cases" : "Write a test case"}
          </DialogTitle>
          <DialogDescription>
            The agent answers the message, and the judge answers the question
            about what it did, where yes means it did well. Make up every name
            and detail: never use a real person's data.
          </DialogDescription>
        </DialogHeader>
        <WrittenCasesForm
          key={draft ? JSON.stringify(draft) : "new"}
          agentId={agentId}
          draft={draft}
          saving={saving}
          onSaved={onSaved}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
