/** What to say about a failed sign-in, by the status of the answer. */
export function messageFor(status: number): string {
  if (status === 429) return "Too many attempts. Please wait a minute and try again.";
  // Better Auth refuses every request from another address than BETTER_AUTH_URL, whatever the password is.
  if (status === 403) {
    return "The app does not accept sign-ins from this address. Open it at its usual address, or tell your administrator.";
  }
  // The same text for an unknown email, a wrong password and a deactivated account.
  if (status >= 400 && status < 500) return "Email or password is incorrect.";
  return "Something went wrong. Please try again.";
}
