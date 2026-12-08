"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Check, Copy, EyeOff } from "lucide-react";
import {
  submitOwner,
  type OwnerAction,
  type Outcome,
} from "@/app/(owner)/actions";

export function CopyButton({
  text,
  children,
}: {
  text: string;
  children: ReactNode;
}) {
  const [status, setStatus] = useState("");
  return (
    <button
      type="button"
      className="button secondary small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setStatus("Copied");
        } catch {
          setStatus("Copy failed. Allow clipboard access and retry.");
        }
      }}
    >
      {status === "Copied" ? <Check size={15} /> : <Copy size={15} />}{" "}
      <span aria-live="polite">{status || children}</span>
    </button>
  );
}

export function ActionForm({
  action,
  children,
  className,
  confirmText,
  resetOnSuccess,
}: {
  action: OwnerAction;
  children: ReactNode;
  className?: string;
  confirmText?: string;
  resetOnSuccess?: boolean;
}) {
  const [state, dispatch, pending] = useActionState(
    (_previous: Outcome, data: FormData) => submitOwner(action, data),
    {},
  );
  const [hiddenKey, setHiddenKey] = useState<number>();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnSuccess && state.nonce) form.current?.reset();
  }, [resetOnSuccess, state.nonce]);
  return (
    <form
      ref={form}
      action={dispatch}
      className={className}
      aria-busy={pending}
      onSubmit={(event) => {
        if (pending || (confirmText && !window.confirm(confirmText)))
          event.preventDefault();
      }}
    >
      {children}
      {state.error && (
        <span className="form-error" role="alert">
          {state.error}
        </span>
      )}
      {state.success && (
        <span className="form-status" role="status">
          {state.success}
        </span>
      )}
      {state.key && hiddenKey !== state.nonce && (
        <div className="issued-key" role="status">
          <strong>Save this key now</strong>
          <p>
            Store it in your agent platform’s secret manager. You can view it
            only here.
          </p>
          <code>{state.key}</code>
          <div className="controls">
            <CopyButton text={state.key}>Copy key</CopyButton>
            <button
              className="button secondary small"
              type="button"
              onClick={() => setHiddenKey(state.nonce)}
            >
              <EyeOff size={15} />
              Hide key
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
