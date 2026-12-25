"use client";

import { unstable_isUnrecognizedActionError as isFromOlderApp, unstable_rethrow } from "next/navigation";
import { useId, useState, useTransition, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { COPY_AND_RELOAD } from "@/domain/errors";
import type { ActionResult } from "@/lib/action-result";

type Failure = Extract<ActionResult, { ok: false }>;

const UNREACHABLE = "The server could not be reached. Please try again.";
const UPDATED = `The app was updated after you opened this page, so nothing was saved. ${COPY_AND_RELOAD}`;

/** Runs a server action and keeps its error, while what the user typed stays in the form. */
export function useAction() {
  const [isPending, startTransition] = useTransition();
  const [failure, setFailure] = useState<Failure | null>(null);

  function run<T>(action: () => Promise<ActionResult<T>>, onSuccess?: (data: T) => void): void {
    startTransition(async () => {
      try {
        const result = await action();
        setFailure(result.ok ? null : result);
        if (result.ok) onSuccess?.(result.data);
      } catch (error) {
        unstable_rethrow(error);
        setFailure({ ok: false, message: isFromOlderApp(error) ? UPDATED : UNREACHABLE });
      }
    });
  }

  return { run, isPending, failure, setFailure, fields: failure?.fields ?? {} };
}

export function FormError({ failure }: { failure: Failure | null }) {
  if (!failure) return null;
  return (
    <Alert variant="destructive">
      <AlertDescription>{failure.message}</AlertDescription>
    </Alert>
  );
}

type ControlProps = Readonly<{ id: string; "aria-invalid": boolean; "aria-describedby": string | undefined }>;

type FieldProps = Readonly<{
  label: string;
  hint?: string;
  error?: string;
  children: (control: ControlProps) => ReactNode;
}>;

/** A label, a control and its error, connected for screen readers. */
export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children({ id, "aria-invalid": Boolean(error), "aria-describedby": describedBy })}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

type SelectFieldProps<T extends string> = Readonly<{
  label: string;
  value: T;
  options: Readonly<Record<T, string>>;
  onChange: (value: T) => void;
  error?: string;
}>;

export function SelectField<T extends string>({ label, value, options, onChange, error }: SelectFieldProps<T>) {
  return (
    <Field label={label} error={error}>
      {(control) => (
        <Select value={value} onValueChange={(next) => onChange(next as T)}>
          <SelectTrigger {...control} className="w-full bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {Object.entries<string>(options).map(([key, text]) => (
              <SelectItem key={key} value={key}>
                {text}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}
