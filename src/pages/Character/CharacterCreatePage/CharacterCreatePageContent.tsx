import { PageContent, PageHeader } from "components/shared/Layout";
import { useAppName } from "hooks/useAppName";
import { Head } from "providers/HeadProvider/Head";
import { SubmitHandler, useForm } from "react-hook-form";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useSyncHomebrewContent } from "./hooks/useSyncHomebrewContent";
import { useEffect, useState } from "react";
import { logError } from "functions/errorReference";
import { CharacterDetails } from "./components/CharacterDetails";
import { RulesetPicker } from "components/features/rulesets/RulesetPicker";
import { SectionHeading } from "components/shared/SectionHeading";
import { useRulesetCatalogue } from "hooks/useRulesetCatalogue";
import { ExpansionsAndHomebrew } from "./components/ExpansionsAndHomebrew";
import { Stats } from "./components/Stats";
import { Assets } from "./components/Assets";
import { AssetDocument } from "api-calls/assets/_asset.type";
import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Stack,
  Typography,
} from "@mui/material";
import { useStore } from "stores/store";
import { addCharacterToCampaign } from "api-calls/campaign/addCharacterToCampaign";
import {
  CAMPAIGN_ROUTES,
  constructCampaignSheetPath,
} from "pages/Campaign/routes";
import { constructCharacterSheetPath } from "../routes";

export interface Form {
  name: string;
  portrait?: {
    image: File | string;
    scale: number;
    position: {
      x: number;
      y: number;
    };
  };
  enabledExpansionMap: Record<string, boolean>;
  stats: Record<string, number>;
  assets: AssetDocument[];
}

export function CharacterCreatePageContent() {
  const uid = useStore((store) => store.auth.uid);
  const campaignId = useSearchParams()[0].get("campaignId");

  const navigate = useNavigate();

  const appName = useAppName();

  const [loading, setLoading] = useState(false);

  const stats = useStore((store) => store.rules.stats);
  const createCharacter = useStore((store) => store.characters.createCharacter);
  // A character created in a campaign takes that campaign's ruleset (#285),
  // so the join that follows carries a matching ruleset.
  const campaignRulesetId = useStore((store) =>
    campaignId
      ? store.campaigns.campaignMap[campaignId]?.rulesetId
      : undefined
  );
  const setRuleset = useStore((store) => store.rules.setRuleset);
  const loadedRulesetId = useStore((store) => store.rules.loadedRulesetId);
  const rulesetLoadError = useStore((store) => store.rules.rulesetLoadError);

  const [rulesetLoadFailed, setRulesetLoadFailed] = useState(false);
  const [rulesetLoadAttempt, setRulesetLoadAttempt] = useState(0);

  // A lone character picks its own ruleset (#302), the way a campaign
  // does in the create-campaign dialog.
  const {
    pickedId: loneRulesetId,
    setPickedId: setLoneRulesetId,
    entries: loneRulesets,
    loadFailed: loneCatalogueLoadFailed,
  } = useRulesetCatalogue({ enabled: !campaignId, hasRowOnly: true });

  // The ruleset this character builds against: its campaign's in a
  // campaign, the picker's pick on its own. Creation records the same
  // id, so the sheet and the database agree on the character's ruleset.
  const effectiveRulesetId = campaignId ? campaignRulesetId : loneRulesetId;

  // Build the character against that ruleset (#455): on a fresh page
  // load the store may still hold a previously loaded ruleset (or none),
  // so load the character's first. This also covers arriving in-app
  // from elsewhere.
  useEffect(() => {
    if (
      effectiveRulesetId &&
      effectiveRulesetId !== loadedRulesetId &&
      !rulesetLoadFailed
    ) {
      setRuleset(effectiveRulesetId).catch((e) => {
        logError("CharacterCreatePageContent", e);
        setRulesetLoadFailed(true);
      });
    }
  }, [
    effectiveRulesetId,
    loadedRulesetId,
    setRuleset,
    rulesetLoadFailed,
    rulesetLoadAttempt,
  ]);

  // Nothing of the form may build against a previously loaded ruleset
  // while the character's ruleset (or, in a campaign, the campaign
  // itself) is still loading: stats, assets and name oracles would
  // come from the wrong ruleset.
  const awaitingRuleset =
    !rulesetLoadFailed &&
    (!effectiveRulesetId || loadedRulesetId !== effectiveRulesetId);

  const { control, watch, handleSubmit, setValue } = useForm<Form>({
    disabled: loading,
  });

  useSyncHomebrewContent(watch, campaignId ?? undefined);

  const onSubmit: SubmitHandler<Form> = (values) => {
    setLoading(true);
    const parsedStats: Record<string, number> = {};
    Object.keys(stats ?? {}).forEach((statKey) => {
      parsedStats[statKey] = values.stats[statKey];
    });

    const expansionIds = Object.keys(values.enabledExpansionMap ?? {}).filter(
      (expansionId) => values.enabledExpansionMap[expansionId]
    );

    createCharacter(
      values.name,
      parsedStats,
      values.assets,
      values.portrait,
      expansionIds,
      effectiveRulesetId
    )
      .then((characterId) => {
        if (campaignId) {
          addCharacterToCampaign({ uid, campaignId, characterId }).finally(
            () => {
              // add character to campaign
              navigate(
                constructCampaignSheetPath(campaignId, CAMPAIGN_ROUTES.SHEET)
              );
            }
          );
        } else {
          navigate(constructCharacterSheetPath(characterId));
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  // Picking another ruleset after a failed load clears the failure, so
  // the effect loads the new pick: a lone user is never stuck on Retry
  // for a ruleset that will never load (PR #503 review, round 1).
  // Assets and expansions chosen under the previous ruleset belong to
  // its catalogue, so the pick drops them: otherwise they would stay
  // in the form invisibly (the new ruleset offers no card or switch
  // for them) and be stored on the character (PR #503 review, round 2).
  const handleLoneRulesetChange = (rulesetId: string) => {
    setLoneRulesetId(rulesetId);
    setValue("assets", []);
    setValue("enabledExpansionMap", {});
    setRulesetLoadFailed(false);
  };

  const loneRulesetPicker = (
    <RulesetPicker
      rulesetId={loneRulesetId}
      rulesets={loneRulesets ?? []}
      onChange={handleLoneRulesetChange}
      disabled={loading || loneCatalogueLoadFailed}
      heading={<SectionHeading breakContainer label={"Ruleset"} />}
    />
  );

  return (
    <>
      <Head
        title={"Create a Character"}
        description={`Create a character on ${appName}`}
      />
      <PageHeader label={"Create your Character"} />
      <PageContent
        isPaper
        sx={{
          "&>form": { display: "flex", flexDirection: "column" },
          "&>form>:not(*:first-of-type)": { mt: 2 },
        }}
      >
        {rulesetLoadFailed ? (
          <Stack spacing={2}>
            <Alert severity={"error"}>
              {rulesetLoadError ??
                (campaignId
                  ? "Could not load this campaign's ruleset."
                  : "Could not load this ruleset.")}
            </Alert>
            {!campaignId && loneRulesetPicker}
            <Box>
              <Button
                variant={"outlined"}
                type={"button"}
                onClick={() => {
                  setRulesetLoadFailed(false);
                  setRulesetLoadAttempt((attempt) => attempt + 1);
                }}
              >
                Retry
              </Button>
            </Box>
          </Stack>
        ) : awaitingRuleset ? (
          <Stack spacing={2}>
            <LinearProgress />
            <Typography>
              {campaignId
                ? "Loading this campaign's ruleset…"
                : "Loading this ruleset…"}
            </Typography>
          </Stack>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)}>
            {!campaignId && loneRulesetPicker}
            {!campaignId && loneCatalogueLoadFailed && (
              <Alert severity={"error"}>Error loading your rulesets.</Alert>
            )}
            <CharacterDetails
              control={control}
              watch={watch}
              campaignId={campaignId ?? undefined}
            />
            {!campaignId && (
              <ExpansionsAndHomebrew
                control={control}
                catalogueRulesetId={effectiveRulesetId}
              />
            )}
            <Stats control={control} />
            <Assets control={control} campaignId={campaignId || undefined} />
            <Box display={"flex"} justifyContent={"flex-end"}>
              <Button
                variant={"contained"}
                type={"submit"}
                onClick={() => {}}
                // A lone character's Create waits for the catalogue's
                // first read (#523): until it settles the picker still
                // holds its classic default unseen. In a campaign there
                // is no catalogue read (the hook is disabled and its
                // entries stay null), and the campaign's own ruleset
                // load above already gates this form.
                disabled={
                  loading ||
                  loneCatalogueLoadFailed ||
                  (!campaignId && loneRulesets === null)
                }
              >
                Create Character
              </Button>
            </Box>
          </form>
        )}
      </PageContent>
    </>
  );
}
