import { useState } from "react";

import type { Passkey } from "@app/api/types";
import { KeyIcon } from "@app/components/icons/KeyIcon";
import { Alert } from "@app/components/ui/Alert";
import { Button } from "@app/components/ui/Button";
import { exact, since } from "@app/lib/time";
import { passkeyFailure, passkeysSupported } from "@app/lib/webauthn";
import {
  useAddPasskey,
  usePasskeys,
  usePublicInstance,
  useRemovePasskey,
  useRenamePasskey,
} from "@app/queries/hooks";

/**
 * Your passkeys: Touch ID, Windows Hello, a phone or a security key, as a way in with no
 * password typed.
 *
 * A second way in, not a second factor. A passkey stands beside the password with the same
 * authority, and changing the password leaves passkeys working — which is why the way to
 * shut a lost device out is to remove its passkey here.
 *
 * Absent entirely where the instance does not take them. An instance on plain http behind a
 * private proxy is a fine way to run this, and a section explaining a feature that cannot
 * exist there would be a section about the instance's setup, which is not this person's to
 * change.
 */
export function Passkeys() {
  const instance = usePublicInstance();
  if (!instance.data?.passkeys) return null;

  return (
    <section className="flex flex-col gap-3 border-t border-rule pt-8">
      <h2 className="font-serif text-xl text-ink">Passkeys</h2>
      <p className="max-w-prose text-sm text-ink-muted">
        Sign in with Touch ID, Windows Hello, your phone or a security key,
        without typing a password. Your password keeps working either way, and
        changing it does not remove a passkey — remove one here to shut a lost
        device out.
      </p>
      {passkeysSupported() ? (
        <PasskeyList />
      ) : (
        <p className="text-sm text-ink-faint">
          This browser cannot use passkeys.
        </p>
      )}
    </section>
  );
}

function PasskeyList() {
  const passkeys = usePasskeys(true);
  const add = useAddPasskey();
  const [notDiscoverable, setNotDiscoverable] = useState(false);

  const listed = passkeys.data ?? [];

  return (
    <>
      {notDiscoverable ? (
        <Alert tone="note">
          That device saved a passkey that cannot sign in without a name typed,
          which is the only way this offers. Your phone, or a security key that
          keeps passkeys on itself, will work.
        </Alert>
      ) : null}
      {add.error ? <Alert>{addMessage(add.error)}</Alert> : null}
      {passkeys.error ? <Alert>{passkeys.error.message}</Alert> : null}

      {listed.length > 0 ? (
        <ul aria-label="Passkeys" className="flex flex-col">
          {listed.map((passkey) => (
            <PasskeyRow key={passkey.id} passkey={passkey} />
          ))}
        </ul>
      ) : passkeys.isSuccess ? (
        <p className="text-sm text-ink-faint">None yet.</p>
      ) : null}

      <div>
        <Button
          disabled={add.isPending}
          onClick={() => {
            setNotDiscoverable(false);
            add.mutate(undefined, {
              onSuccess: ({ discoverable }) =>
                setNotDiscoverable(!discoverable),
            });
          }}
        >
          {add.isPending ? "Waiting for your device…" : "Add a passkey"}
        </Button>
      </div>
    </>
  );
}

function PasskeyRow({ passkey }: { passkey: Passkey }) {
  const rename = useRenamePasskey();
  const remove = useRemovePasskey();
  const [editing, setEditing] = useState(false);
  // The stored name, which is usually empty and should be: starting the field from the
  // provider's name would look as though somebody had chosen it, and clearing it would then
  // read as deleting a name rather than as never having set one.
  const [label, setLabel] = useState(passkey.label);
  // Asks inline, on the row, as signing a device out does.
  const [confirming, setConfirming] = useState(false);
  const name = displayName(passkey);
  const error = rename.error ?? remove.error;

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule py-3 last:border-b-0">
      <ProviderLogo passkey={passkey} />

      {editing ? (
        <form
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            rename.mutate(
              { id: passkey.id, label: label.trim() },
              { onSuccess: () => setEditing(false) },
            );
          }}
        >
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            aria-label={`Name for ${name}`}
            // What it falls back to, where a typed name would go. Empty is a real answer:
            // clearing the field is how a name is taken away.
            placeholder={name}
            maxLength={64}
            autoFocus
            className="min-w-0 flex-1 rounded-md border border-rule bg-paper-raised px-2.5 py-1.5 text-sm text-ink"
          />
          <Button type="submit" variant="primary" disabled={rename.isPending}>
            Save
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setLabel(passkey.label);
              setEditing(false);
            }}
          >
            Cancel
          </Button>
        </form>
      ) : (
        <>
          <div className="min-w-0 flex-1">
            <p className="text-sm text-ink">
              <span className="wrap-anywhere">{name}</span>
              <span className="ml-2 text-xs text-ink-faint">
                {passkey.synced ? "synced" : "this device only"}
              </span>
            </p>
            <p className="text-xs text-ink-faint">
              {/* Only when it says something the name above does not. An unnamed passkey is
                  already called after its provider. */}
              {passkey.provider && passkey.provider !== name
                ? `${passkey.provider} · `
                : null}
              added{" "}
              <span title={exact(passkey.created_at)}>
                {since(passkey.created_at)}
              </span>
              {" · "}
              {passkey.last_used_at ? (
                <>
                  last used{" "}
                  <span title={exact(passkey.last_used_at)}>
                    {since(passkey.last_used_at)}
                  </span>
                </>
              ) : (
                "not used yet"
              )}
            </p>
          </div>

          {confirming ? (
            <span className="flex shrink-0 items-center gap-1">
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Keep
              </Button>
              <Button
                variant="danger"
                disabled={remove.isPending}
                onClick={() => remove.mutate(passkey.id)}
              >
                Remove it
              </Button>
            </span>
          ) : (
            <span className="flex shrink-0 items-center gap-1">
              <Button variant="ghost" onClick={() => setEditing(true)}>
                Rename
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(true)}>
                Remove
              </Button>
            </span>
          )}
        </>
      )}

      {error ? (
        <p role="alert" className="w-full text-sm text-accent">
          {error.message}
        </p>
      ) : null}
    </li>
  );
}

/**
 * The provider's logo, or a key where we hold none.
 *
 * `alt=""`: the provider's name is beside it on the same row, and a screen reader saying
 * "Bitwarden Bitwarden" is worse than one that skips the picture. A `<picture>` rather than a
 * theme check in script, because the page follows the system's dark mode the same way.
 */
function ProviderLogo({ passkey }: { passkey: Passkey }) {
  const [broken, setBroken] = useState(false);
  if (!passkey.logo || broken) {
    return (
      <span className="shrink-0 text-base text-ink-faint">
        <KeyIcon />
      </span>
    );
  }
  return (
    <picture className="shrink-0">
      {passkey.logo_dark ? (
        <source
          media="(prefers-color-scheme: dark)"
          srcSet={passkey.logo_dark}
        />
      ) : null}
      <img
        src={passkey.logo}
        alt=""
        width={20}
        height={20}
        // Somebody else's logos, several wider than they are tall: fitted, never stretched.
        className="size-5 object-contain"
        // Only for a logo the list offered, so a failure is the network rather than a missing
        // file — and a key beats a broken-image mark on a row about a credential.
        onError={() => setBroken(true)}
      />
    </picture>
  );
}

/** An unnamed passkey is called after its provider, worked out here rather than stored. */
function displayName(passkey: Passkey): string {
  return passkey.label || passkey.provider || "A passkey";
}

function addMessage(error: unknown): string {
  // A refusal from the device is a DOMException rather than the server's sentence.
  if (error instanceof DOMException) {
    const f = passkeyFailure(error);
    switch (f.kind) {
      case "cancelled":
        return "Cancelled, or your device took too long. Try again.";
      case "already-registered":
        return "This device already has a passkey for your account.";
      case "misconfigured":
        return "Passkeys are not set up for the address you are using.";
      case "aborted":
        return "That was interrupted. Try again.";
      case "unsupported":
        return "This browser cannot make passkeys.";
      default:
        return f.message;
    }
  }
  return error instanceof Error ? error.message : "That did not work.";
}
