import { Box, Button, Stack, Typography } from "@mui/material";
import { AdvanceHistory } from "components/features/characters/AdvanceHistory/AdvanceHistory";
import { ADVANCE_TOUCH_SX as TOUCH_SX } from "components/features/characters/AdvanceHistory/advanceTouchSx";
import { useConfirm } from "material-ui-confirm";
import { useMemo, useState } from "react";
import { advanceCharacter } from "api-calls/advancement/advanceCharacter";
import { SectionHeading } from "components/shared/SectionHeading";
import { idMap } from "data/idMap";
import {
  advancementOptions,
  defaultEnabledAbilities,
  isFullyUpgraded,
  unspentExperience,
  type HeldAsset,
} from "functions/advancementEligibility";
import { useAdvancementPaths } from "hooks/useAdvancementPaths";
import { useStore } from "stores/store";

/**
 * Advancement on the character sheet (#1389): the paths the ruleset
 * offers this character right now, each with Advance, and the advances
 * already made, each with Undo for whoever may undo it. Nothing shows
 * for a ruleset with no paths and a character with no advances.
 * Only the character's owner is offered Advance; the experience and the
 * assets it reads are the sheet's own.
 */
export function AdvancementSection() {
  const paths = useAdvancementPaths();
  const character = useStore(
    (store) => store.characters.currentCharacter.currentCharacter,
  );
  const characterId = useStore(
    (store) => store.characters.currentCharacter.currentCharacterId,
  );
  const uid = useStore((store) => store.auth.uid);
  const assets = useStore(
    (store) => store.characters.currentCharacter.assets.assets ?? {},
  );
  const assetMap = useStore((store) => store.rules.assetMaps.assetMap);
  const confirm = useConfirm();

  const [busy, setBusy] = useState(false);

  const isOwner = !!character && !!uid && character.uid === uid;
  const inCampaign = !!character?.campaignId;
  const spent = character?.experience?.spent ?? 0;

  // Advances change the assets and the spent experience, which stream
  // in live: the history below follows them, so a GM watching a
  // character's card sees an advance or an undo too.
  const assetsKey = Object.entries(assets)
    .map(([rowId, asset]) => `${rowId}${asset.completed ? "!" : ""}`)
    .sort()
    .join(",");

  const nameOf = (id: string) => assetMap[idMap[id] ?? id]?.name ?? id;

  const options = useMemo(() => {
    if (!isOwner) return [];
    const held: HeldAsset[] = Object.entries(assets)
      .sort(([, a], [, b]) => a.order - b.order)
      .map(([rowId, stored]) => {
        const id = idMap[stored.id] ?? stored.id;
        const asset = assetMap[id];
        return {
          rowId,
          id,
          completed: stored.completed === true,
          fullyUpgraded: asset
            ? isFullyUpgraded(asset.abilities, stored.enabledAbilities)
            : false,
        };
      });
    return advancementOptions(
      paths,
      held,
      unspentExperience(character?.experience),
    ).filter((option) => option.eligible && !!assetMap[option.path.asset]);
  }, [isOwner, assets, assetMap, paths, character?.experience]);

  if (!character || !characterId) return null;

  // A ruleset with no paths has nothing to offer: only the advances made
  // before, if any, show, under no heading of their own.
  if (paths.length === 0) {
    return (
      <Box px={2}>
        <AdvanceHistory
          characterId={characterId}
          campaignId={character.campaignId}
          isOwner={isOwner}
          refreshKey={`${assetsKey}|${spent}`}
        />
      </Box>
    );
  }

  const nextOrder =
    Object.values(assets).reduce((top, asset) => Math.max(top, asset.order), -1) + 1;

  const handleAdvance = (option: (typeof options)[number]) => {
    const target = assetMap[option.path.asset];
    if (!target) return;
    const fromNames = option.fromIds.map(nameOf).join(" and ");
    confirm({
      title: `Advance to ${target.name}?`,
      description:
        `This costs ${option.path.xp} XP. ${fromNames} will be marked completed ` +
        `and kept on your sheet, ${target.name} is added with its starting abilities` +
        (inCampaign ? ", and a note is posted to the campaign. A GM can undo it." : "."),
      confirmationText: "Advance",
      confirmationButtonProps: { variant: "contained", sx: TOUCH_SX },
      cancellationButtonProps: { sx: TOUCH_SX },
    })
      .then(() => {
        setBusy(true);
        return advanceCharacter({
          characterId,
          assetId: target._id,
          assetName: target.name,
          fromRowIds: option.fromRowIds,
          xp: option.path.xp,
          enabledAbilities: defaultEnabledAbilities(target.abilities),
          order: nextOrder,
        })
          .catch(() => {})
          .finally(() => setBusy(false));
      })
      .catch(() => {});
  };

  return (
    <>
      <SectionHeading label={"Advancement"} />
      <Stack spacing={1.5} p={2} component={"section"} aria-label={"Advancement"}>
        {isOwner && options.length === 0 && (
          <Typography color={"text.secondary"}>
            Nothing to advance to yet.
          </Typography>
        )}
        {options.map((option) => {
          const name = nameOf(option.path.asset);
          return (
            <Box
              key={option.path.asset}
              display={"flex"}
              flexWrap={"wrap"}
              alignItems={"center"}
              justifyContent={"space-between"}
              gap={1}
            >
              <Box>
                <Typography fontWeight={"bold"}>{name}</Typography>
                <Typography variant={"body2"} color={"text.secondary"}>
                  {option.path.xp} XP, from {option.fromIds.map(nameOf).join(" and ")}
                </Typography>
              </Box>
              <Button
                variant={"contained"}
                disabled={busy}
                sx={TOUCH_SX}
                aria-label={`Advance to ${name}`}
                onClick={() => handleAdvance(option)}
              >
                Advance
              </Button>
            </Box>
          );
        })}
        <AdvanceHistory
          characterId={characterId}
          campaignId={character.campaignId}
          isOwner={isOwner}
          refreshKey={`${assetsKey}|${spent}`}
        />
      </Stack>
    </>
  );
}
