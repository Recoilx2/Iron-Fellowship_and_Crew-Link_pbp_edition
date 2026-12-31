import { NameDialog } from "components/shared/NameDialog";

export interface NewAdventureDialogProps {
  open: boolean;
  /**
   * Makes the adventure under the name the person chose (trimmed, never
   * blank) and opens its page. The dialog stays open, with Create busy,
   * until this settles; a rejection shows `failureText` and keeps the
   * dialog open to retry.
   */
  onCreate: (name: string) => Promise<void>;
  onClose: () => void;
  /** Shown when `onCreate` rejects: generic wording plus the "ref:" code. */
  failureText?: string;
}

/**
 * Asks for a new adventure's name (#733): New adventure on the
 * Adventures page opens it, and Create makes the adventure and lands
 * on its page. It owns no creating itself: the caller's `onCreate`
 * does the work and, on success, the caller closes the dialog and
 * navigates. Create stays off while the name is blank. The asking
 * itself is the shared NameDialog's (#1304).
 */
export function NewAdventureDialog(props: NewAdventureDialogProps) {
  const { open, onCreate, onClose, failureText } = props;

  return (
    <NameDialog
      open={open}
      title={"New adventure"}
      fieldLabel={"Adventure name"}
      initialName={""}
      submitLabel={"Create"}
      failureText={failureText}
      onSubmit={onCreate}
      onClose={onClose}
    />
  );
}
