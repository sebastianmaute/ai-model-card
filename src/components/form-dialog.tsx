"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { FormError, useAction } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { ActionResult } from "@/lib/action-result";

type FormDialogProps = Readonly<{
  trigger: ReactNode;
  title: string;
  description: string;
  submitLabel: string;
  action: (form: FormData) => Promise<ActionResult>;
  children: (fields: Readonly<Record<string, string>>) => ReactNode;
}>;

function DialogForm({ description, submitLabel, action, children, onDone }: FormDialogProps & { onDone: () => void }) {
  const { run, isPending, failure, fields } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(() => action(form), onDone);
  }

  return (
    <form method="post" onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogDescription>{description}</DialogDescription>
      <FormError failure={failure} />
      {children(fields)}
      <DialogFooter>
        <Button type="submit" disabled={isPending}>
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A button that opens a form. The form closes when its action succeeds, and is empty when opened again. */
export function FormDialog(props: FormDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>{props.trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
        </DialogHeader>
        <DialogForm {...props} onDone={() => setIsOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
