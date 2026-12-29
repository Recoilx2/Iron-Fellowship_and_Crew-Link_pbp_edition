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
import { useEffect, useState } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { listPlaysets } from "api-calls/playsets/listPlaysets";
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
} from "../routes";

/** The four steps' names, in order (#759). Step 4 creates the campaign
 *  and shows the join link in the next ticket; this page carries the
 *  choices to it in the address. */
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

/** One whole-card radio choice: the radio itself is the card, labelled
 *  with its title and one line saying what it means. */
function ChoiceCard(props: {
  value: string;
  title: string;
  description?: string;
  selected: boolean;
}) {
  const { value, title, description, selected } = props;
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
          {description && (
            <Typography variant={"body2"} color={"text.secondary"}>
              {description}
            </Typography>
          )}
        </Box>
      }
    />
  );
}

/**
 * New campaign in four steps (#759), first half: the name and how
 * you'll play, the rules, the adventure, and the summary step 4
 * builds on. Nothing links here yet and nothing is created: the next
 * ticket adds Create campaign and the join link. The step and every
 * choice ride in the address, so the browser's Back moves between
 * steps and a reload keeps what was chosen; choice edits replace the
 * current entry and step changes push a new one.
 */
export function NewCampaignPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const uid = useStore((store) => store.auth.uid);

  const step = readStep(searchParams.get("step"));
  const [name, setName] = useState(() => searchParams.get("name") ?? "");
  const [type, setType] = useState<CampaignType>(() =>
    readType(searchParams.get("type"))
  );
  const [adventureId, setAdventureId] = useState(
    () => searchParams.get("adventure") ?? ""
  );

  const {
    entries: rulesets,
    loadFailed: rulesetsLoadFailed,
    loadFailureRef,
    pickedId: cataloguePickedId,
  } = useRulesetCatalogue({ hasRowOnly: true });
  const [rulesetId, setRulesetId] = useState(
    () => searchParams.get("ruleset") ?? "classic"
  );

  // The catalogue read starts the pick on Ironsworn (classic) or its
  // fallback, unless the address already carries a choice.
  useEffect(() => {
    if (rulesets !== null && !searchParams.get("ruleset")) {
      setRulesetId(cataloguePickedId);
    }
    // Only the settled entries and the catalogue's own pick drive this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rulesets, cataloguePickedId]);

  const { items: adventures, loadFailed: adventuresLoadFailed } = useLoadList(
    listPlaysets,
    "NewCampaignPage adventures"
  );

  // Keep the choices in the address (replacing this entry), so a
  // reload keeps them; the step itself is pushed by goToStep.
  useEffect(() => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (name.trim()) {
          next.set("name", name);
        } else {
          next.delete("name");
        }
        next.set("type", type);
        next.set("ruleset", rulesetId);
        if (adventureId) {
          next.set("adventure", adventureId);
        } else {
          next.delete("adventure");
        }
        return next.toString() === current.toString() ? current : next;
      },
      { replace: true }
    );
  }, [name, type, rulesetId, adventureId, setSearchParams]);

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
    });

  const rulesetSourceLabel = (source: string, creator: string | null) => {
    if (source !== "user") {
      return "Built in";
    }
    return creator !== null && creator === uid ? "Yours" : "Another GM's";
  };

  const chosenRuleset = rulesets?.find((entry) => entry.id === rulesetId);
  const chosenAdventure = adventures?.find(
    (adventure) => adventure.id === adventureId
  );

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
    (step === 2 && (rulesetsLoadFailed || rulesets === null));

  return (
    <>
      <Head
        title={"New campaign"}
        description={"Set up a new campaign in four steps"}
      />
      <PageHeader label={"New campaign"} />
      <PageContent
        isPaper
        setup
        sx={{
          display: "flex",
          flexDirection: "column",
          height: { xs: "calc(100dvh - 140px)", sm: "calc(100dvh - 96px)" },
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
              <FormControl component={"fieldset"}>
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
              <FormControl component={"fieldset"}>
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
                    {(adventures ?? []).map((adventure) => (
                      <ChoiceCard
                        key={adventure.id}
                        value={adventure.id}
                        title={adventure.name}
                        description={adventure.description || undefined}
                        selected={adventure.id === adventureId}
                      />
                    ))}
                  </Stack>
                </RadioGroup>
              </FormControl>
            </Stack>
          )}

          {step === 4 && (
            <Stack spacing={2}>
              <Typography>
                Here is what you chose. The next step creates the campaign
                and shows its join link.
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
                  </Box>
                ))}
              </Stack>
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
        </Box>
      </PageContent>
    </>
  );
}
