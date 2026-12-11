import { LoadingButton } from "@mui/lab";
import { Alert, Box, Button, LinearProgress } from "@mui/material";
import { acceptEditorInvite } from "api-calls/homebrew/editorFunction/acceptEditorInvite";
import { getHomebrewCollectionFromInviteUrl } from "api-calls/homebrew/editorFunction/getHomebrewCollectionFromInviteUrl";
import { EmptyState } from "components/shared/EmptyState";
import { PageContent, PageHeader } from "components/shared/Layout";
import { Head } from "providers/HeadProvider/Head";
import { useSnackbar } from "providers/SnackbarProvider";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useListenToHomebrewContent } from "stores/homebrew/useListenToHomebrewContent";
import { useStore } from "stores/store";
import { constructHomebrewEditorPath } from "../routes";
import { useHomebrewCollectionRuleset } from "../hooks/useHomebrewCollectionRuleset";
import { logError } from "functions/errorReference";

export function HomebrewEditorInvitationPage() {
  const { editorInviteKey } = useParams<{ editorInviteKey: string }>();
  const [homebrewId, setHomebrewId] = useState<string>();

  useEffect(() => {
    if (editorInviteKey) {
      getHomebrewCollectionFromInviteUrl(editorInviteKey)
        .then((parsedHomebrewId) => {
          setHomebrewId(parsedHomebrewId ?? undefined);
        })
        .catch((e) => logError("HomebrewEditorInvitationPage", e));
    } else {
      setHomebrewId(undefined);
    }
  }, [editorInviteKey]);

  const homebrewIds = useMemo(() => {
    if (homebrewId) {
      return [homebrewId];
    }
    return [];
  }, [homebrewId]);

  useListenToHomebrewContent(homebrewIds);

  const homebrewDetails = useStore(
    (store) =>
      homebrewId ? store.homebrew.collections[homebrewId]?.base : undefined,
    (a, b) => JSON.stringify(a) === JSON.stringify(b)
  );

  const rulesetLoadError = useStore(
    (store) => store.rules.rulesetLoadError
  );

  // The invitation follows its collection's ruleset too, as the editor
  // it leads to does. The invitation itself needs no rules, so a failed
  // load shows a retryable error here without blocking accepting it;
  // the editor it leads to gates its sections on the load instead.
  const collectionRulesetId = useStore(
    (store) =>
      homebrewId
        ? store.homebrew.collections[homebrewId]?.base?.rulesetId
        : undefined
  );
  const { loadFailed, retryLoad } =
    useHomebrewCollectionRuleset(collectionRulesetId);

  const navigate = useNavigate();
  const { success, error } = useSnackbar();
  const [acceptLoading, setAcceptLoading] = useState(false);
  const handleAccept = useCallback(() => {
    if (homebrewId && editorInviteKey) {
      setAcceptLoading(true);
      acceptEditorInvite(homebrewId, editorInviteKey)
        .then((result) => {
          if (result) {
            success("You have been added as an editor");
            navigate(constructHomebrewEditorPath(homebrewId));
          } else {
            error("Failed to add you as an editor.");
          }
        })
        .catch(() => {
          error("Failed to add you as an editor.");
        })
        .finally(() => {
          setAcceptLoading(false);
        });
    }
  }, [homebrewId, editorInviteKey, success, error, navigate]);

  if (!homebrewDetails) {
    return <LinearProgress />;
  }

  return (
    <>
      <Head title={`Join ${homebrewDetails.title}`} />
      <PageHeader label={`Join ${homebrewDetails.title}`} />
      <PageContent isPaper>
        {loadFailed && (
          <Alert
            severity={"error"}
            sx={{ mt: 2 }}
            action={
              <Button color={"inherit"} size={"small"} onClick={retryLoad}>
                Retry
              </Button>
            }
          >
            {rulesetLoadError ??
              "Could not load this collection's ruleset."}
          </Alert>
        )}
        <Box display={"flex"} mt={4} justifyContent={"center"}>
          <EmptyState
            title={"Invitation to Edit"}
            message={`By accepting this invitation, you will be allowed to edit the contents of the homebrew collection ${homebrewDetails.title}.`}
            showImage
            callToAction={
              <LoadingButton
                loading={acceptLoading}
                variant={"contained"}
                onClick={handleAccept}
              >
                Accept Invitation
              </LoadingButton>
            }
          />
        </Box>
      </PageContent>
    </>
  );
}
