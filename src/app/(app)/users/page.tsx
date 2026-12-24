import type { Metadata } from "next";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import type { AccountSnapshot } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { formatDateTime } from "@/lib/dates";
import { HISTORY_LABELS, ROLE_LABELS } from "@/lib/labels";
import { orNotFound } from "@/lib/pages";
import { ACCOUNT_HISTORY_LIMIT, accountHistory, type AccountHistoryRow } from "@/services/queries";
import { listUsers, type UserRow } from "@/services/users";
import { AddUserDialog, EditUserDialog, SetPasswordDialog } from "./user-dialogs";

export const metadata: Metadata = { title: "Users" };

function UserTable({ users }: { users: readonly UserRow[] }) {
  return (
    <Table aria-label="Users">
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>Email</TableHead>
          <TableHead>Role</TableHead>
          <TableHead>Access</TableHead>
          <TableHead>Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {users.map((user) => (
          <TableRow key={user.id}>
            <TableCell className="min-w-32 wrap-anywhere whitespace-normal">{user.name}</TableCell>
            <TableCell className="min-w-40 wrap-anywhere whitespace-normal">{user.email}</TableCell>
            <TableCell>{ROLE_LABELS[user.role]}</TableCell>
            <TableCell>
              <Badge variant={user.isActive ? "secondary" : "destructive"}>
                {user.isActive ? "Active" : "Deactivated"}
              </Badge>
            </TableCell>
            <TableCell className="flex gap-2">
              {/* The key resets the form when the saved values change. */}
              <EditUserDialog key={`${user.role}-${user.isActive}`} user={user} />
              <SetPasswordDialog user={user} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function describeAccount({ role, isActive }: AccountSnapshot): string {
  return `${ROLE_LABELS[role]}, ${isActive ? "active" : "deactivated"}`;
}

function HistoryTable({ entries }: { entries: readonly AccountHistoryRow[] }) {
  return (
    <Table aria-label="Account history">
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          <TableHead>User</TableHead>
          <TableHead>Change</TableHead>
          <TableHead>Result</TableHead>
          <TableHead>By</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((entry) => (
          <TableRow key={entry.id}>
            <TableCell>{formatDateTime(entry.at)}</TableCell>
            <TableCell className="min-w-32 wrap-anywhere whitespace-normal">{entry.subjectName}</TableCell>
            <TableCell>{HISTORY_LABELS[entry.action]}</TableCell>
            {/* Entries about accounts only ever hold account snapshots. */}
            <TableCell>{entry.snapshot ? describeAccount(entry.snapshot as AccountSnapshot) : ""}</TableCell>
            <TableCell className="min-w-32 wrap-anywhere whitespace-normal">{entry.actorName ?? "Command line"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default async function UsersPage() {
  const actor = await requireActor();
  const db = getDb();
  const [users, entries] = await orNotFound(Promise.all([listUsers(db, actor), accountHistory(db, actor)]));
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Users</h1>
          <AddUserDialog />
        </div>
        <UserTable users={users} />
      </section>
      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Account history</h2>
        {entries.length === ACCOUNT_HISTORY_LIMIT && (
          <p className="text-sm text-muted-foreground">Shows the latest {ACCOUNT_HISTORY_LIMIT} changes.</p>
        )}
        <HistoryTable entries={entries} />
      </section>
    </div>
  );
}
