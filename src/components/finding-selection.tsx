"use client";

import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { answerFindingsAction, decideOnAnswersAction } from "@/app/(app)/versions/[id]/findings/actions";
import { Field } from "@/components/form";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ANSWERS, type Answer } from "@/domain/vulnerabilities/finding";
import type { ActionResult } from "@/lib/action-result";
import { ANSWER_LABELS } from "@/lib/labels";

type Selection = Readonly<{ ids: ReadonlySet<string>; toggle: (id: string) => void }>;
const SelectionContext = createContext<Selection | null>(null);

const ANSWER_HINTS: Readonly<Record<Answer, string>> = {
  affected: "The vulnerability matters here. Say what is being done about it.",
  not_affected: "It cannot be used here. Say why.",
  fixed: "It was patched without changing the version of the component. Say how.",
};

export function SelectBox({ id, label }: { id: string; label: string }) {
  const selection = useContext(SelectionContext);
  if (!selection) return null;
  return (
    <input
      type="checkbox"
      aria-label={`Select ${label}`}
      checked={selection.ids.has(id)}
      onChange={() => selection.toggle(id)}
      className="mt-1 size-4 shrink-0 accent-primary"
    />
  );
}

function AnswerChoice({ error }: { error?: string }) {
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={error && `${id}-error`}>
      <legend className="mb-2 text-sm font-medium">Answer</legend>
      {ANSWERS.map((answer) => (
        <div key={answer} className="grid grid-cols-[auto_1fr] gap-x-2">
          <input
            type="radio"
            id={`${id}-${answer}`}
            name="answer"
            value={answer}
            aria-describedby={`${id}-${answer}-hint`}
            className="mt-1 accent-primary"
          />
          <label htmlFor={`${id}-${answer}`}>{ANSWER_LABELS[answer]}</label>
          <p id={`${id}-${answer}-hint`} className="col-start-2 text-sm text-muted-foreground">
            {ANSWER_HINTS[answer]}
          </p>
        </div>
      ))}
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function ReasonField({ hint, error }: { hint?: string; error?: string }) {
  return (
    <Field label="Reason" hint={hint} error={error}>
      {(control) => <Textarea {...control} name="reason" rows={4} />}
    </Field>
  );
}

type DialogProps = Readonly<{
  versionId: string;
  ids: readonly string[];
  /** Runs an action, and clears the selection if it worked. */
  finish: (action: Promise<ActionResult>) => Promise<ActionResult>;
}>;

function AnswerDialog({ versionId, ids, finish }: DialogProps) {
  return (
    <FormDialog
      trigger={<Button disabled={ids.length === 0}>Answer selected</Button>}
      title="Answer findings"
      description={`This answer applies to all selected findings (${ids.length}). For serious ones, an approver has to confirm "Not affected" and "Fixed".`}
      submitLabel="Save answer"
      action={(form) =>
        finish(
          answerFindingsAction(versionId, {
            findingIds: ids,
            answer: form.get("answer") as Answer,
            reason: String(form.get("reason")),
          }),
        )
      }
    >
      {(fields) => (
        <>
          <AnswerChoice error={fields.answer} />
          <ReasonField error={fields.reason ?? fields.findingIds} />
        </>
      )}
    </FormDialog>
  );
}

function DecisionDialogs({ versionId, ids, finish }: DialogProps) {
  const decide = (decision: "confirm" | "refuse", form: FormData) =>
    finish(decideOnAnswersAction(versionId, { answerIds: ids, decision, reason: String(form.get("reason")) }));
  return (
    <>
      <FormDialog
        trigger={<Button disabled={ids.length === 0}>Confirm selected</Button>}
        title="Confirm answers"
        description={`You agree with all selected answers (${ids.length}). Their warnings then disappear.`}
        submitLabel="Confirm"
        action={(form) => decide("confirm", form)}
      >
        {(fields) => <ReasonField hint="Optional." error={fields.reason ?? fields.answerIds} />}
      </FormDialog>
      <FormDialog
        trigger={
          <Button variant="outline" disabled={ids.length === 0}>
            Refuse selected
          </Button>
        }
        title="Refuse answers"
        description={`The selected findings (${ids.length}) then need new answers.`}
        submitLabel="Refuse"
        action={(form) => decide("refuse", form)}
      >
        {(fields) => <ReasonField hint="What is missing?" error={fields.reason ?? fields.answerIds} />}
      </FormDialog>
    </>
  );
}

type FindingSelectionProps = Readonly<{
  versionId: string;
  /** Owners answer findings, approvers confirm answers. */
  mode: "answer" | "confirm";
  /** IDs that can be selected: of findings to answer them, of answers to confirm them. */
  selectable: readonly string[];
  quickChoice: Readonly<{ label: string; ids: readonly string[] }>;
  children: ReactNode;
}>;

/** Remembers what is selected, also while the reader moves between pages of the list. */
export function FindingSelection({ versionId, mode, selectable, quickChoice, children }: FindingSelectionProps) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  // Something selected earlier can be gone after the page was refreshed.
  const ids = new Set(selectable.filter((id) => chosen.has(id)));
  const toggle = (id: string) => setChosen(ids.has(id) ? new Set([...ids].filter((other) => other !== id)) : new Set([...ids, id]));

  async function finish(action: Promise<ActionResult>): Promise<ActionResult> {
    const result = await action;
    if (result.ok) setChosen(new Set());
    return result;
  }

  const Dialogs = mode === "answer" ? AnswerDialog : DecisionDialogs;
  return (
    <SelectionContext value={{ ids, toggle }}>
      <div
        role="group"
        aria-label="Selection"
        className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3"
      >
        {quickChoice.ids.length > 0 && (
          <Button variant="outline" onClick={() => setChosen(new Set(quickChoice.ids))}>
            {quickChoice.label}
          </Button>
        )}
        <span aria-live="polite" className="text-sm">
          {ids.size} selected
        </span>
        {ids.size > 0 && (
          <Button variant="ghost" onClick={() => setChosen(new Set())}>
            Clear
          </Button>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <Dialogs versionId={versionId} ids={[...ids]} finish={finish} />
        </div>
      </div>
      {children}
    </SelectionContext>
  );
}
