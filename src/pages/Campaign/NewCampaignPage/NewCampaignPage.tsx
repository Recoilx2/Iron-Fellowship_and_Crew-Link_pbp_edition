import {
  Alert,
  Box,
  Button,
  FormControl,
  FormControlLabel,
  Link,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useRef, useState } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { listPlaysets } from "api-calls/playsets/listPlaysets";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import { logError, shownReference } from "functions/errorReference";
import { useSnackbar } from "providers/SnackbarProvider";
import { CampaignTypeChooser } from "components/features/campaigns/CampaignTypeChooser";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { useLoadList } from "hooks/useLoadList";
import { useRulesetCatalogue } from "hooks/useRulesetCatalogue";
import { Head } from "providers/HeadProvider/Head";
import { BASE_ROUTES, basePaths } from "routes";
import { useStore } from "stores/store";
import {
  CAMPAIGN_ROUTES,
  constructCampaignNewPath,
  constructCampaignPath,
  constructCampaignSheetPath,
} from "../routes";
import { PlaysetImageCopyRetry } from "../components/PlaysetImageCopyRetry";
import { usePlaysetImageCopyRetry } from "../components/usePlaysetImageCopyRetry";

/** The four steps' names, in order (#759). Step 4 creates the campaign
 *  and shows its join link (#731); this page carries the choices to
 *  it in the address. */
const STEP_NAMES = ["Name", "Rules", "Adventure", "Invite"] as const;

const STEP_HEADINGS = [
  "Name your campaign",
  "Pick the rules",
  "Choose an adventure",
  "Invite your players",
] as const;

const TYPE_LABELS: Record<CampaignType, string> = {
  [CampaignType.Guided]: "With a GM",
  [CampaignType.Coop]: "Co-op",
  [CampaignType.Solo]: "Solo",
};

function readStep(raw: string | null): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 4) {
    return 1;
  }
  return parsed;
}

function readType(raw: string | null): CampaignType {
  return Object.values(CampaignType).includes(raw as CampaignType)
    ? (raw as CampaignType)
    : CampaignType.Guided;
}

/** The created campaign for one set of choices, kept in session
 *  storage (#731 review): the `campaign` address param only rides
 *  the step-4 entry it replaced, so browser Back to step 3's older
 *  entry and Next again would otherwise create a second campaign.
 *  Keyed by the choices, a different set of choices is a different
 *  campaign-to-be and finds nothing here. */
const CREATED_CAMPAIGN_STORAGE_PREFIX = "new-campaign-created:";

function readStoredCreatedCampaign(signature: string): string {
  try {
    return (
      window.sessionStorage.getItem(
        `${CREATED_CAMPAIGN_STORAGE_PREFIX}${signature}`
      ) ?? ""
    );
  } catch {
    return "";
  }
}

function storeCreatedCampaign(signature: string, campaignId: string): void {
  try {
    window.sessionStorage.setItem(
      `${CREATED_CAMPAIGN_STORAGE_PREFIX}${signature}`,
      campaignId
    );
  } catch {
    // Session storage unavailable: the address param still carries
    // the created campaign for a reload of this entry.
  }
}

/** One whole-card radio choice: the radio itself is the card, labelled
 *  with its title and one line saying what it means. */
function ChoiceCard(props: {
  value: string;
  title: string;
  description?: string;
  suggestion?: string;
  selected: boolean;
}) {
  const { value, title, description, suggestion, selected } = props;
  return (
    <FormControlLabel
      value={value}
      control={<Radio />}
      sx={(theme) => ({
        m: 0,
        p: 1.5,
        borderRadius: 2,
        border: "2px solid",
        borderColor: selected ? "primary.main" : "divider",
        bgcolor: selected ? theme.palette.action.selected : undefined,
        "&:focus-within": {
          borderColor: "primary.main",
          outline: `2px solid ${theme.palette.primary.main}`,
          outlineOffset: 2,
        },
      })}
      label={
        <Box>
          <Typography variant={"subtitle1"} component={"span"} display={"block"}>
            {title}
          </Typography>
          {[description, suggestion]
            .filter((line) => !!line)
            .map((line, index) => (
              <Typography
                key={`${index}-${line}`}
                variant={"body2"}
                color={"text.secondary"}
              >
                {line}
              </Typography>
            ))}
        </Box>
      }
    />
  );
}

/**
 * New campaign in four steps (#759, #731): the name and how you'll
 * play, the rules, the adventure, and the summary on step 4, whose
 * Create campaign makes the campaign (from the picked adventure
 * when there is one) and then shows its join link. The step and
 * every choice ride in the address, so the browser's Back moves
 * between steps and a reload keeps what was chosen; the created
 * campaign's id rides there too, so Back or a reload never creates
 * a second one. Choice edits replace the current entry and step
 * changes push a new one.
 */
export function NewCampaignPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // The adventure the address opened with (#763), if any: only that
  // adventure's suggestion becomes step 2's starting rules. An
  // adventure picked later in step 3 never moves the rules by
  // itself — picking one that suggests another ruleset shows the
  // mismatch note instead.
  const openingAdventureRef = useRef(searchParams.get("adventure") ?? "");
  const uid = useStore((store) => store.auth.uid);

  const rawStep = readStep(searchParams.get("step"));

  // The address is the one source of truth for the choices: choice
  // edits replace the current entry and step changes push a new one,
  // so the browser's Back always shows the choices its own address
  // carries, and a reload keeps them. There is no local copy to
  // diverge from the address after a Back.
  const updateParams = (patch: Record<string, string | null>) =>
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value) {
            next.set(key, value);
          } else {
            next.delete(key);
          }
        }
        return next;
      },
      { replace: true }
    );

  const name = searchParams.get("name") ?? "";
  const type = readType(searchParams.get("type"));

  // The choices as the address carries them, and the campaign they
  // already created (#731): from the `campaign` param on this entry,
  // else from session storage for these exact choices — the earlier
  // history entries browser Back lands on predate that param. Once a
  // campaign exists for these choices they are locked: editing them
  // would describe a campaign other than the one that was made.
  const choiceSignature = `${name.trim()}|${type}|${
    searchParams.get("ruleset") ?? ""
  }|${searchParams.get("adventure") ?? ""}`;
  const createdCampaignId =
    searchParams.get("campaign") ??
    readStoredCreatedCampaign(choiceSignature);

  const setName = (value: string) => {
    if (!createdCampaignId) {
      updateParams({ name: value || null });
    }
  };
  const setType = (value: CampaignType) => {
    if (!createdCampaignId) {
      updateParams({ type: value });
    }
  };

  const {
    entries: rulesets,
    loadFailed: rulesetsLoadFailed,
    loadFailureRef,
    pickedId: cataloguePickedId,
  } = useRulesetCatalogue({ hasRowOnly: true });

  // An archived adventure is never listed here (#833): the exclude
  // rides in the list call's query parameters.
  const { items: adventures, loadFailed: adventuresLoadFailed } = useLoadList(
    () => listPlaysets({ includeArchived: false }),
    "NewCampaignPage adventures"
  );

  // As with the rules: an adventure the loaded list no longer holds
  // falls back to no adventure, rather than staying chosen by id.
  // An adventure named in the address but unknown or unreadable
  // (the loaded list does not hold it, including a failed read)
  // lands an address that names no step on step 3, where the plain
  // note below offers a pick from the list or open play (#763).
  const adventureParam = searchParams.get("adventure") ?? "";
  const chosenAdventure = adventures?.find(
    (adventure) => adventure.id === adventureParam
  );
  const adventureIsUnavailable =
    adventureParam !== "" && adventures !== null && !chosenAdventure;
  const step =
    adventureIsUnavailable && searchParams.get("step") === null
      ? 3
      : rawStep;
  const adventureId =
    adventureParam && (adventures === null || chosenAdventure)
      ? adventureParam
      : "";
  const setAdventureId = (value: string) => {
    if (!createdCampaignId) {
      updateParams({ adventure: value || null });
    }
  };

  // The catalogue's pick starts on Ironsworn (classic) or its
  // fallback — unless the adventure the address opened with
  // suggests a ruleset the catalogue holds, which is where step 2
  // starts instead (#763). An explicit address choice still wins
  // over the suggestion, and an address choice the loaded catalogue
  // no longer holds falls back the same way, so a stale address
  // never leaves step 2 with nothing chosen.
  const suggestedRulesetId = chosenAdventure?.suggested_ruleset_id ?? null;
  const suggestedRulesetEntry = suggestedRulesetId
    ? rulesets?.find((entry) => entry.id === suggestedRulesetId)
    : undefined;
  const rulesetParam = searchParams.get("ruleset");
  const rulesetInCatalogue = rulesets?.some(
    (entry) => entry.id === rulesetParam
  );
  const rulesetId =
    rulesetParam && (rulesets === null || rulesetInCatalogue)
      ? rulesetParam
      : suggestedRulesetId &&
          adventureParam !== "" &&
          adventureParam === openingAdventureRef.current &&
          (rulesets === null || suggestedRulesetEntry)
        ? suggestedRulesetId
        : cataloguePickedId;
  const setRulesetId = (value: string) => {
    if (!createdCampaignId) {
      updateParams({ ruleset: value });
    }
  };

  // Adventures suggesting the chosen ruleset come first in step 3,
  // each group keeping the list's own order (#763).
  const suggestsChosenRuleset = (
    adventure: NonNullable<typeof adventures>[number]
  ) =>
    adventure.suggested_ruleset_id !== null &&
    adventure.suggested_ruleset_id === rulesetId;
  const orderedAdventures = [...(adventures ?? [])].sort(
    (a, b) =>
      Number(!suggestsChosenRuleset(a)) - Number(!suggestsChosenRuleset(b))
  );

  // Step 4's creation (#731). The created campaign's id rides in the
  // address from the moment it exists, so the button becomes Open
  // the campaign and a reload or Back to this step finds the
  // campaign already made rather than creating another. The ref
  // makes Create campaign one call however often it is pressed
  // while the first call is still in flight.
  const createCampaign = useStore((store) => store.campaigns.createCampaign);
  const { success } = useSnackbar();
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const [createFailureRef, setCreateFailureRef] = useState<string | null>(
    null
  );
  // Completing the picture copy needs nothing here: the campaign is
  // already in the address, so clearing the pending copy is what
  // turns the action row from the Retry piece over to Open.
  const { pendingCopy, copying, copyImages, retryCopy } =
    usePlaysetImageCopyRetry(
      () => {},
      `new-campaign-pending:${choiceSignature}`
    );

  const joinLink = createdCampaignId
    ? window.location.origin +
      constructCampaignSheetPath(createdCampaignId, CAMPAIGN_ROUTES.JOIN)
    : "";

  const handleCreateCampaign = async () => {
    if (createdCampaignId || creatingRef.current) {
      return;
    }
    creatingRef.current = true;
    setCreating(true);
    setCreateFailureRef(null);
    try {
      if (adventureId) {
        const started = await startFromPlayset({
          playsetId: adventureId,
          campaignName: name.trim(),
          campaignType: type,
          rulesetId,
        });
        // Record the campaign before copying its images, so even a
        // reload mid-copy never starts a second campaign.
        storeCreatedCampaign(choiceSignature, started.campaignId);
        updateParams({ campaign: started.campaignId });
        await copyImages({
          campaignId: started.campaignId,
          playsetStartId: started.playsetStartId,
          failedCopies: started.imageCopies,
        });
      } else {
        const campaignId = await createCampaign(
          name.trim(),
          type,
          rulesetId
        );
        storeCreatedCampaign(choiceSignature, campaignId);
        updateParams({ campaign: campaignId });
      }
    } catch (e) {
      setCreateFailureRef(shownReference(e));
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const copyJoinLink = () => {
    navigator.clipboard
      .writeText(joinLink)
      .then(() => {
        success("Copied Link to Clipboard");
      })
      .catch((e) => {
        logError("NewCampaignPage", e);
      });
  };

  const goToStep = (nextStep: number) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.set("step", String(nextStep));
      return next;
    });
  };

  const pathForStep = (targetStep: number) =>
    constructCampaignNewPath({
      step: targetStep,
      name: name.trim() ? name : undefined,
      type,
      ruleset: rulesetId,
      adventure: adventureId || undefined,
      campaign: createdCampaignId || undefined,
    });

  const rulesetSourceLabel = (source: string, creator: string | null) => {
    if (source !== "user") {
      return "Built in";
    }
    return creator !== null && creator === uid ? "Yours" : "Another GM's";
  };

  const chosenRuleset = rulesets?.find((entry) => entry.id === rulesetId);

  const summaryRows: { label: string; value: string; step: number }[] = [
    { label: "Name", value: name.trim() || "Not set yet", step: 1 },
    { label: "How you'll play", value: TYPE_LABELS[type], step: 1 },
    {
      label: "Rules",
      value: chosenRuleset?.name ?? rulesetId,
      step: 2,
    },
    {
      label: "Adventure",
      value: adventureId
        ? (chosenAdventure?.name ?? adventureId)
        : "No adventure",
      step: 3,
    },
  ];

  const nextLabel = ["Next: Rules", "Next: Adventure", "Next: Invite"][step - 1];
  const nextDisabled =
    (step === 1 && name.trim() === "") ||
    (step === 2 &&
      (rulesetsLoadFailed || rulesets === null || rulesets.length === 0));
  const createDisabled =
    creating ||
    copying ||
    name.trim() === "" ||
    rulesetsLoadFailed ||
    rulesets === null ||
    rulesets.length === 0 ||
    rulesetId === "";

  const pageTitle = chosenAdventure
    ? `New campaign from ${chosenAdventure.name}`
    : "New campaign";
  // A long "New campaign from <adventure>" title wraps to a second
  // line on narrow screens, pushing the steps' bottom bar below
  // the viewport; the content height gives that line back (#763).
  const wrappedTitleOffset = pageTitle.length > 28 ? 60 : 0;

  return (
    <>
      <Head
        title={pageTitle}
        description={"Set up a new campaign in four steps"}
      />
      <PageHeader label={pageTitle} />
      <PageContent
        isPaper
        setup
        sx={{
          display: "flex",
          flexDirection: "column",
          height: {
            xs: `calc(100dvh - ${140 + wrappedTitleOffset}px)`,
            sm: `calc(100dvh - ${96 + wrappedTitleOffset}px)`,
          },
          minHeight: 320,
        }}
      >
        <Box sx={{ pb: 2 }}>
          <Typography variant={"overline"} color={"text.secondary"}>
            {`Step ${step} of 4`}
          </Typography>
          <Box
            component={"ol"}
            aria-label={"Steps"}
            sx={{
              display: "flex",
              listStyle: "none",
              m: 0,
              p: 0,
              gap: 1,
            }}
          >
            {STEP_NAMES.map((stepName, index) => {
              const stepNumber = index + 1;
              const current = stepNumber === step;
              return (
                <Box
                  component={"li"}
                  key={stepName}
                  aria-current={current ? "step" : undefined}
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: 0.75,
                    color: current ? "primary.main" : "text.secondary",
                    fontWeight: current ? 700 : 400,
                  }}
                >
                  <Box
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 28,
                      height: 28,
                      borderRadius: "50%",
                      bgcolor: current ? "primary.main" : "action.disabledBackground",
                      color: current ? "primary.contrastText" : "text.secondary",
                      fontSize: "0.875rem",
                      flexShrink: 0,
                    }}
                  >
                    {stepNumber}
                  </Box>
                  <Typography
                    variant={"body2"}
                    sx={{ fontWeight: current ? 700 : 400 }}
                  >
                    {stepName}
                  </Typography>
                </Box>
              );
            })}
          </Box>
        </Box>

        <Box
          sx={{
            flexGrow: 1,
            minHeight: 0,
            overflowY: "auto",
            pr: 0.5,
          }}
        >
          <Typography
            variant={"h4"}
            component={"h2"}
            fontFamily={(theme) => theme.fontFamilyTitle}
            sx={{ mb: 2 }}
          >
            {STEP_HEADINGS[step - 1]}
          </Typography>

          {step === 1 && (
            <Stack spacing={3}>
              <TextField
                label={"Campaign name"}
                disabled={!!createdCampaignId}
                value={name}
                onChange={(evt) => setName(evt.target.value)}
                helperText={
                  "Your players will see this. You can also change it later."
                }
                fullWidth
              />
              <Box>
                <Typography
                  variant={"subtitle1"}
                  component={"h3"}
                  sx={{ mb: 1 }}
                >
                  {"How you'll play"}
                </Typography>
                <CampaignTypeChooser type={type} onChange={setType} />
              </Box>
            </Stack>
          )}

          {step === 2 && (
            <Stack spacing={2}>
              <Typography>
                The rules decide the moves, oracles and assets your players
                use.
              </Typography>
              {rulesetsLoadFailed && (
                <Alert severity={"error"}>
                  {loadFailureRef
                    ? `We could not load the rulesets. (ref: ${loadFailureRef})`
                    : "We could not load the rulesets."}
                </Alert>
              )}
              {rulesets === null && !rulesetsLoadFailed && (
                <Typography color={"text.secondary"}>
                  Loading the rules…
                </Typography>
              )}
              <FormControl component={"fieldset"} disabled={!!createdCampaignId}>
                <RadioGroup
                  value={rulesetId}
                  onChange={(evt) => setRulesetId(evt.target.value)}
                  aria-label={"Rules"}
                >
                  <Stack spacing={1.5}>
                    {(rulesets ?? []).map((entry) => (
                      <ChoiceCard
                        key={entry.id}
                        value={entry.id}
                        title={entry.name}
                        description={rulesetSourceLabel(
                          entry.source,
                          entry.creator
                        )}
                        selected={entry.id === rulesetId}
                      />
                    ))}
                  </Stack>
                </RadioGroup>
              </FormControl>
              <Box>
                <Link
                  component={RouterLink}
                  to={basePaths[BASE_ROUTES.RULESETS]}
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    minHeight: 44,
                  }}
                >
                  Make or edit your own rulesets
                </Link>
              </Box>
            </Stack>
          )}

          {step === 3 && (
            <Stack spacing={2}>
              {adventuresLoadFailed && (
                <Alert severity={"error"}>Error loading adventures.</Alert>
              )}
              {adventureIsUnavailable && (
                <Alert severity={"info"}>
                  {
                    "That adventure isn't available. Pick one below or play without one."
                  }
                </Alert>
              )}
              <FormControl component={"fieldset"} disabled={!!createdCampaignId}>
                <RadioGroup
                  value={adventureId}
                  onChange={(evt) => setAdventureId(evt.target.value)}
                  aria-label={"Adventure"}
                >
                  <Stack spacing={1.5}>
                    <ChoiceCard
                      value={""}
                      title={"No adventure (open play)"}
                      description={
                        "Start empty and make it up as you go. You can add one later."
                      }
                      selected={adventureId === ""}
                    />
                    {adventures === null && !adventuresLoadFailed && (
                      <Typography color={"text.secondary"}>
                        Loading adventures…
                      </Typography>
                    )}
                    {orderedAdventures.map((adventure) => {
                      const suggestedId =
                        adventure.suggested_ruleset_id ?? null;
                      const suggestedEntry = suggestedId
                        ? rulesets?.find((entry) => entry.id === suggestedId)
                        : undefined;
                      const suggestedName = suggestedId
                        ? (suggestedEntry?.name ?? suggestedId)
                        : null;
                      const showMismatchNote =
                        adventure.id === adventureId &&
                        suggestedId !== null &&
                        suggestedId !== rulesetId &&
                        suggestedEntry !== undefined &&
                        suggestedName !== null;
                      return (
                        <Box
                          key={adventure.id}
                          sx={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 1.5,
                          }}
                        >
                          <ChoiceCard
                            value={adventure.id}
                            title={adventure.name}
                            description={adventure.description || undefined}
                            suggestion={
                              suggestedId && rulesets !== null
                                ? `Suggests ${suggestedName}`
                                : undefined
                            }
                            selected={adventure.id === adventureId}
                          />
                          {showMismatchNote && (
                            <Alert
                              severity={"info"}
                              action={
                                <Button
                                  variant={"text"}
                                  disabled={!!createdCampaignId}
                                  onClick={() =>
                                    suggestedId && setRulesetId(suggestedId)
                                  }
                                  sx={{ minHeight: 44, minWidth: 44 }}
                                >
                                  {`Switch to ${suggestedName}`}
                                </Button>
                              }
                            >
                              {`${adventure.name} suggests ${suggestedName}.`}
                            </Alert>
                          )}
                        </Box>
                      );
                    })}
                  </Stack>
                </RadioGroup>
              </FormControl>
            </Stack>
          )}

          {step === 4 && (
            <Stack spacing={2}>
              <Typography>
                {"Here is what you chose."}
                {!createdCampaignId && type !== CampaignType.Solo
                  ? " Create the campaign to get its join link."
                  : ""}
              </Typography>
              <Stack spacing={1.5} component={"dl"} sx={{ m: 0 }}>
                {summaryRows.map((row) => (
                  <Box
                    key={row.label}
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 2,
                      p: 1.5,
                      border: "1px solid",
                      borderColor: "divider",
                      borderRadius: 2,
                    }}
                  >
                    <Box>
                      <Typography
                        variant={"body2"}
                        color={"text.secondary"}
                        component={"dt"}
                      >
                        {row.label}
                      </Typography>
                      <Typography component={"dd"} sx={{ m: 0 }}>
                        {row.value}
                      </Typography>
                    </Box>
                    {!createdCampaignId && (
                      <Link
                        component={RouterLink}
                        to={pathForStep(row.step)}
                        aria-label={`Change ${row.label.toLowerCase()}`}
                        sx={{
                          display: "inline-flex",
                          alignItems: "center",
                          minHeight: 44,
                          flexShrink: 0,
                        }}
                      >
                        Change
                      </Link>
                    )}
                  </Box>
                ))}
              </Stack>
              {createFailureRef && (
                <Alert severity={"error"}>
                  {`We could not create the campaign. (ref: ${createFailureRef})`}
                </Alert>
              )}
              {pendingCopy && (
                <PlaysetImageCopyRetry
                  pendingCopy={pendingCopy}
                  copying={copying}
                  onRetry={retryCopy}
                />
              )}
              {createdCampaignId && type !== CampaignType.Solo && (
                <Box>
                  <Typography
                    variant={"subtitle1"}
                    component={"h3"}
                    sx={{ mb: 0.5 }}
                  >
                    {"Share this link"}
                  </Typography>
                  <Typography
                    variant={"body2"}
                    color={"text.secondary"}
                    sx={{ mb: 1.5 }}
                  >
                    {
                      "Anyone with the link can join as a player. Send it by message, text or email."
                    }
                  </Typography>
                  <Box
                    sx={{
                      display: "flex",
                      flexDirection: { xs: "column", sm: "row" },
                      gap: 1,
                      alignItems: { xs: "stretch", sm: "flex-start" },
                    }}
                  >
                    <TextField
                      label={"Join link"}
                      value={joinLink}
                      inputProps={{ readOnly: true }}
                      sx={{ flexGrow: 1, minWidth: 0 }}
                    />
                    <Button
                      variant={"contained"}
                      onClick={copyJoinLink}
                      sx={{
                        minHeight: 44,
                        minWidth: 44,
                        flexShrink: 0,
                        alignSelf: { xs: "stretch", sm: "auto" },
                      }}
                    >
                      {"Copy"}
                    </Button>
                  </Box>
                </Box>
              )}
            </Stack>
          )}
        </Box>

        <Box
          sx={(theme) => ({
            display: "flex",
            gap: 1,
            pt: 2,
            mt: 2,
            borderTop: `1px solid ${theme.palette.divider}`,
            "& > button": { flex: { xs: 1, sm: "unset" } },
          })}
        >
          {step === 1 ? (
            <Button
              variant={"text"}
              onClick={() =>
                navigate(constructCampaignPath(CAMPAIGN_ROUTES.SELECT))
              }
            >
              Cancel
            </Button>
          ) : (
            <Button variant={"text"} onClick={() => goToStep(step - 1)}>
              Back
            </Button>
          )}
          {step < 4 && (
            <Button
              variant={"contained"}
              color={"primary"}
              disabled={nextDisabled}
              onClick={() => goToStep(step + 1)}
              sx={{ ml: "auto", minWidth: 160 }}
            >
              {nextLabel}
            </Button>
          )}
          {step === 4 &&
            !pendingCopy &&
            (createdCampaignId ? (
              <Button
                variant={"contained"}
                color={"primary"}
                onClick={() =>
                  navigate(
                    constructCampaignSheetPath(
                      createdCampaignId,
                      CAMPAIGN_ROUTES.SHEET
                    )
                  )
                }
                sx={{ ml: "auto", minWidth: 160, minHeight: 44 }}
              >
                {"Open the campaign"}
              </Button>
            ) : (
              <Button
                variant={"contained"}
                color={"primary"}
                disabled={createDisabled}
                onClick={handleCreateCampaign}
                sx={{ ml: "auto", minWidth: 160, minHeight: 44 }}
              >
                {"Create campaign"}
              </Button>
            ))}
        </Box>
      </PageContent>
    </>
  );
}
