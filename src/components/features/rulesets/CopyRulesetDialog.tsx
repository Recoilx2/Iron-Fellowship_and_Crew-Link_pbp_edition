import { NameDialog } from "components/shared/NameDialog";

export interface CopyRulesetDialogProps {
  open: boolean;
  /** The ruleset being copied; the name starts as "Copy of <name>". */
  sourceName: string;
  /**
   * Makes the copy under the name the person chose (trimmed, never
   * blank). The dialog stays open, with Copy busy, until this settles;
   * a rejection shows `failureText` and keeps the dialog open to retry.
   */
  onCopy: (name: string) => Promise<void>;
  onClose: () => void;
  /** Shown when `onCopy` rejects: generic wording plus the "ref:" code. */
  failureText?: string;
}

/**
 * Asks for a new ruleset's name before copying one (#726), shared by the
 * ruleset page and, later, the Rulesets page. The name starts as
 * "Copy of <source>" each time the dialog opens, and Copy stays off
 * while it is blank. It owns no copying itself: the caller's `onCopy`
 * does the work and, on success, the caller closes the dialog. The
 * asking itself is the shared NameDialog's (#1304).
 */
export function CopyRulesetDialog(props: CopyRulesetDialogProps) {
  const { open, sourceName, onCopy, onClose, failureText } = props;

  return (
    <NameDialog
      open={open}
      title={"Copy ruleset"}
      fieldLabel={"New ruleset name"}
      initialName={`Copy of ${sourceName}`}
      submitLabel={"Copy"}
      failureText={failureText}
      onSubmit={onCopy}
      onClose={onClose}
    />
  );
}
