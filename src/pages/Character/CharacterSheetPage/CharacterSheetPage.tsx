import { Alert, Box, Button, LinearProgress, Stack } from "@mui/material";
import { EmptyState } from "components/shared/EmptyState/EmptyState";
import { TabsSection } from "./components/TabsSection";
import { TracksSection } from "./components/TracksSection";
import { CharacterHeader } from "./components/CharacterHeader";
import { CHARACTER_ROUTES, constructCharacterPath } from "../routes";
import { PageContent, PageHeader } from "components/shared/Layout";
import { Head } from "providers/HeadProvider/Head";
import { useStore } from "stores/store";
import { useSyncStore } from "./hooks/useSyncStore";
import { useEffect, useState } from "react";
import { Sidebar } from "./components/Sidebar";
import { SectionWithSidebar } from "components/shared/Layout/SectionWithSidebar";
import { useIsMobile } from "hooks/useIsMobile";
import { StatsSectionMobile } from "./components/StatsSectionMobile";
import { LinkComponent } from "components/shared/LinkComponent";

export function CharacterSheetPage() {
  useSyncStore();
  const loading = useStore((store) => store.characters.loading);
  const isCharacterLoaded = useStore(
    (store) => !!store.characters.currentCharacter.currentCharacter
  );
  const characterName = useStore(
    (store) => store.characters.currentCharacter.currentCharacter?.name
  );
  const rulesetLoadError = useStore((store) => store.rules.rulesetLoadError);
  const characterRulesetId = useStore(
    (store) =>
      store.characters.currentCharacter.currentCharacter?.rulesetId
  );
  const setRuleset = useStore((store) => store.rules.setRuleset);

  const isMobile = useIsMobile();

  const [syncLoading, setSyncLoading] = useState(true);

  useEffect(() => {
    const timeout = setTimeout(() => {
      setSyncLoading(false);
    }, 2 * 1000);

    return () => {
      clearTimeout(timeout);
    };
  }, []);

  if (loading || (!isCharacterLoaded && syncLoading)) {
    return <LinearProgress />;
  }

  if (!isCharacterLoaded) {
    return (
      <>
        <Head title={"Character not Found"} />
        <PageHeader />
        <PageContent isPaper>
          <EmptyState
            isPageTitle
            title={"Character not Found"}
            message={"Please try again from the character selection page"}
            showImage
            callToAction={
              <Button
                LinkComponent={LinkComponent}
                href={constructCharacterPath(CHARACTER_ROUTES.SELECT)}
                variant={"contained"}
                size={"large"}
              >
                Character Select
              </Button>
            }
          />
        </PageContent>
      </>
    );
  }

  // A character whose ruleset file is gone must not play by another
  // ruleset's rules in silence (#298, as on the campaign page): the
  // store records the catalogue's message, and this page shows it
  // instead of the sheet (PR #503 review, round 2).
  if (rulesetLoadError) {
    return (
      <>
        <Head title={"Ruleset could not be loaded"} />
        <PageHeader label={characterName ?? ""} />
        <PageContent isPaper>
          <Stack spacing={2}>
            <Alert severity={"error"}>{rulesetLoadError}</Alert>
            <Box>
              <Button
                variant={"outlined"}
                type={"button"}
                disabled={!characterRulesetId}
                onClick={() => {
                  if (characterRulesetId) {
                    setRuleset(characterRulesetId).catch(() => {});
                  }
                }}
              >
                Retry
              </Button>
            </Box>
          </Stack>
        </PageContent>
      </>
    );
  }

  return (
    <>
      <Head
        title={characterName ?? ""}
        description={`${characterName ?? ""}'s character sheet`}
      />
      <PageHeader />
      <PageContent
        viewHeight
        hiddenHeader
        isPaper
        sx={(theme) => ({
          bgcolor:
            theme.palette.mode === "light" && isMobile
              ? "background.paperInlay"
              : undefined,
          pb: { xs: 0, md: 2 },
        })}
      >
        <CharacterHeader />
        {!isMobile ? (
          <SectionWithSidebar
            respectUserSetting
            sx={{ mt: 2 }}
            sidebar={<Sidebar />}
            mainContent={
              <>
                <TracksSection />
                <TabsSection />
              </>
            }
          />
        ) : (
          <>
            <StatsSectionMobile />
            <TracksSection />
            <TabsSection />
          </>
        )}
      </PageContent>
    </>
  );
}
