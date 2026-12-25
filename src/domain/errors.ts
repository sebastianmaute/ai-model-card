/** An expected refusal whose message may be shown to the user. */
export class AppError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** Reloading empties every open form. */
export const COPY_AND_RELOAD = "If you typed something, copy it first. Then reload the page and try again.";

export class PermissionDenied extends AppError {
  constructor(message = "You are not allowed to do this.") {
    super(message);
  }
}

export class SessionEnded extends AppError {
  constructor(
    message = "Your session has ended, so nothing was saved. Your text is still here. Sign in again in another tab, then try again.",
  ) {
    super(message);
  }
}

export class InvalidTransition extends AppError {
  constructor(message = "This action is not possible in the current status.") {
    super(message);
  }
}

export class StaleEdit extends AppError {
  constructor(message = `This card has changed since you opened it. ${COPY_AND_RELOAD}`) {
    super(message);
  }
}

export class NotFound extends AppError {
  constructor(message = "Not found.") {
    super(message);
  }
}

export class ValidationFailed extends AppError {
  readonly fields: Readonly<Record<string, string>>;

  constructor(fields: Readonly<Record<string, string>>, message = "Please check the marked fields.") {
    super(message);
    this.fields = fields;
  }
}
