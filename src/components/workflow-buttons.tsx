"use client";

import { transitionAction, type TransitionInput } from "@/app/(app)/versions/[id]/actions";
import { Field, FormError, useAction } from "@/components/form";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Action } from "@/domain/lifecycle";

type WorkflowButtonsProps = Readonly<{
  versionId: string;
  /** The revision this page shows. A decision on an older one is refused. */
  revision: number;
  /** Identifies the open findings this page shows. An approval is refused if there are other ones now. */
  seenFindings: string;
  /** The names of the open findings. */
  openFindings: readonly string[];
  /** The actions this person may take now. The server checks them again. */
  actions: readonly Action[];
}>;

function ReasonField({ error, hint }: { error?: string; hint: string }) {
  return (
    <Field label="Reason" hint={hint} error={error}>
      {(control) => <Textarea {...control} name="reason" rows={4} />}
    </Field>
  );
}

function OpenFindings({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="font-semibold text-destructive">
        {names.length === 1 ? "1 serious finding has" : `${names.length} serious findings have`} no valid answer. You can
        still approve, and the approval records {names.length === 1 ? "it" : "them"}.
      </p>
      {/* Reachable by keyboard, because the list can be longer than its box. */}
      <ul tabIndex={0} aria-label="Open findings" className="max-h-40 overflow-y-auto text-sm wrap-anywhere">
        {names.map((name, index) => (
          <li key={index}>{name}</li>
        ))}
      </ul>
    </div>
  );
}

export function WorkflowButtons({ versionId, revision, seenFindings, openFindings, actions }: WorkflowButtonsProps) {
  const { run, isPending, failure } = useAction();
  const send = (input: TransitionInput) => transitionAction(versionId, input);
  const isAllowed = (action: Action) => actions.includes(action);
  if (actions.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      <FormError failure={failure} />
      <div className="flex flex-wrap gap-2">
        {isAllowed("submit") && (
          <Button disabled={isPending} onClick={() => run(() => send({ action: "submit", expectedRevision: revision }))}>
            Submit for review
          </Button>
        )}
        {isAllowed("withdraw") && (
          <Button variant="outline" disabled={isPending} onClick={() => run(() => send({ action: "withdraw" }))}>
            Withdraw
          </Button>
        )}
        {isAllowed("reopen") && (
          <Button disabled={isPending} onClick={() => run(() => send({ action: "reopen" }))}>
            Reopen as draft
          </Button>
        )}
        {isAllowed("approve") && (
          <FormDialog
            trigger={<Button>Approve</Button>}
            title="Approve this version"
            description="The approval applies to the card exactly as shown on this page."
            submitLabel="Approve"
            action={(form) =>
              send({
                action: "approve",
                expectedRevision: revision,
                expiresOn: String(form.get("expiresOn")),
                conditions: String(form.get("conditions")),
                seenFindings,
              })
            }
          >
            {(fields) => (
              <>
                <OpenFindings names={openFindings} />
                <Field
                  label="Valid until"
                  hint="The last day of the approval. A new review is due by then."
                  error={fields.expiresOn}
                >
                  {(control) => <Input {...control} name="expiresOn" type="date" />}
                </Field>
                <Field label="Conditions" hint="Optional. Shown wherever this version appears." error={fields.conditions}>
                  {(control) => <Textarea {...control} name="conditions" rows={4} />}
                </Field>
              </>
            )}
          </FormDialog>
        )}
        {isAllowed("reject") && (
          <FormDialog
            trigger={<Button variant="outline">Reject</Button>}
            title="Reject this version"
            description="The model owner can then reopen it, change the card and submit it again."
            submitLabel="Reject"
            action={(form) =>
              send({ action: "reject", expectedRevision: revision, reason: String(form.get("reason")) })
            }
          >
            {(fields) => <ReasonField error={fields.reason} hint="What has to change before it can be approved?" />}
          </FormDialog>
        )}
        {isAllowed("retire") && (
          <FormDialog
            trigger={<Button variant="outline">Retire</Button>}
            title="Retire this version"
            description="It is then no longer approved for use. This cannot be undone."
            submitLabel="Retire"
            action={(form) => send({ action: "retire", reason: String(form.get("reason")) })}
          >
            {(fields) => <ReasonField error={fields.reason} hint="For example, which version replaces it." />}
          </FormDialog>
        )}
      </div>
    </div>
  );
}
