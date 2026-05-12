// Shared error mapping for DocuSign envelope handlers.
// Goal: surface an actionable error code + safe message to the frontend so
// the advisor sees something specific instead of a generic toast, while
// keeping the raw error available in CloudWatch / Sentry.

export type DocusignErrorPayload = {
  error: string;
  errorCode?: string;
  recoverable?: boolean;
};

const DOCUSIGN_ERROR_TO_HTTP: Record<string, { status: number; message: string; recoverable?: boolean }> = {
  RECIPIENT_NOT_IN_SEQUENCE: {
    status: 409,
    message: 'A previous recipient must sign before this signer can be reached.',
    recoverable: true,
  },
  ENVELOPE_INVALID_STATUS: {
    status: 409,
    message: 'This envelope is no longer in a state that can be modified.',
    recoverable: false,
  },
  ENVELOPE_CANNOT_VOID_INVALID_STATE: {
    status: 409,
    message: 'This envelope cannot be voided in its current state.',
    recoverable: false,
  },
  ENVELOPE_DOES_NOT_EXIST: {
    status: 404,
    message: 'The envelope no longer exists in the signing provider.',
    recoverable: false,
  },
  ENVELOPE_IS_VOIDED: {
    status: 410,
    message: 'This envelope has been voided. Please create a new envelope.',
    recoverable: false,
  },
  USER_LACKS_PERMISSIONS: {
    status: 403,
    message: 'The signing provider rejected this request due to a permissions issue.',
    recoverable: false,
  },
};

// Extract a DocuSign error code from the inconsistent shapes the SDK throws.
export const extractDocusignErrorCode = (err: any): string | undefined => {
  return err?.response?.body?.errorCode || err?.response?.data?.errorCode || err?.errorCode;
};

// Map a thrown error from a DocuSign call to a structured payload + http status.
export const mapDocusignError = (err: any): { status: number; payload: DocusignErrorPayload } | null => {
  const code = extractDocusignErrorCode(err);
  if (!code) return null;
  const known = DOCUSIGN_ERROR_TO_HTTP[code];
  if (!known) {
    return {
      status: err?.response?.status || 502,
      payload: { error: 'Signing provider returned an unexpected error.', errorCode: code },
    };
  }
  return {
    status: known.status,
    payload: { error: known.message, errorCode: code, recoverable: known.recoverable },
  };
};

// Guard for DB-side envelope states that should short-circuit before we hit DocuSign.
export const TERMINAL_ENVELOPE_STATUSES = new Set(['completed', 'cancelled', 'voided', 'declined', 'expired']);
