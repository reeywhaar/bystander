import { useEffect, useState } from "react";

import { Alert } from "@app/components/ui/Alert";
import { Button } from "@app/components/ui/Button";
import { Modal } from "@app/components/ui/Modal";
import { Spinner } from "@app/components/ui/Spinner";
import { useSetStarterFeeds } from "@app/queries/hooks";

import {
  StarterChecklist,
  chosenFeeds,
  useStarterChoices,
} from "@app/apps/admin/StarterFeeds";

/**
 * The basic set: the feeds every new invitation starts out offering.
 *
 * A default rather than a rule. Each invitation is made with this ticked and can tick or untick
 * anything for the person it is for, and changing it here changes nothing about invitations
 * already out — each keeps the list it was made with.
 */
export function StarterFeedsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { choices, basic, error } = useStarterChoices();
  const save = useSetStarterFeeds();
  const [chosen, setChosen] = useState<Set<string>>(new Set());

  // From what is saved, every time it opens, so an abandoned edit is not waiting next time.
  useEffect(() => {
    if (open && basic) setChosen(new Set(basic.map((feed) => feed.feed_url)));
  }, [open, basic]);

  function close() {
    save.reset();
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="New people start with"
      footer={
        <>
          <Button onClick={close} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={save.isPending || !choices}
            onClick={() =>
              choices &&
              save.mutate(chosenFeeds(choices, chosen), { onSuccess: close })
            }
          >
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink-muted">
        Ticked in every new invitation, filed under the tags shown. Each
        invitation can change them for the person it is for, and invitations
        already sent keep what they were made with.
      </p>
      {error ? <Alert>{error.message}</Alert> : null}
      {save.error ? <Alert>{save.error.message}</Alert> : null}
      {choices ? (
        <StarterChecklist
          feeds={choices}
          chosen={chosen}
          onChange={setChosen}
          label="Feeds new people start with"
        />
      ) : error ? null : (
        <Spinner />
      )}
    </Modal>
  );
}
