import { Box } from "@mui/material";
import { StatComponent } from "components/features/characters/StatComponent";
import { TryItOut } from "./TryItOut";
import { useCallback, useEffect, useRef, useState } from "react";
import { useClassicRulesetProfile } from "hooks/useRulesetProfile";
import { useRoller } from "stores/appState/useRoller";
import { TextFieldWithOracle } from "components/shared/TextFieldWithOracle/TextFieldWithOracle";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";

export function ExampleStatsSection() {
  const profile = useClassicRulesetProfile();
  const nameOracles = profile.oracles.characterNames;
  const joinOracles = profile.oracles.joinCharacterNames;

  const [name, setName] = useState("");

  const setRuleset = useStore((store) => store.rules.setRuleset);
  const setExpansionIds = useStore((store) => store.rules.setExpansionIds);
  const classicLoadRef = useRef<Promise<boolean> | undefined>(undefined);

  // The home page stands outside any campaign or sheet, so no start-up
  // load puts a ruleset in the store for its oracle to read (#522):
  // load the classic ruleset the example shows (with no expansions, as
  // on the Rules page), and make every roll wait for that load, so a
  // fresh page can never clear the name field for want of a tree to
  // look the oracle up in. A failed load reports false instead of
  // resolving into a roll with no tree, so the roll can leave the
  // field as it is rather than clearing it.
  const ensureClassicRulesetLoaded = useCallback((): Promise<boolean> => {
    if (useStore.getState().rules.loadedRulesetId === "classic") {
      return Promise.resolve(true);
    }
    classicLoadRef.current ??= (async () => {
      setExpansionIds([]);
      try {
        await setRuleset("classic");
        return true;
      } catch (e) {
        classicLoadRef.current = undefined;
        logError("ExampleStatsSection", e);
        return false;
      }
    })();
    return classicLoadRef.current;
  }, [setExpansionIds, setRuleset]);

  useEffect(() => {
    void ensureClassicRulesetLoaded();
  }, [ensureClassicRulesetLoaded]);

  const { rollOracleTable } = useRoller();
  const handleOracleRoll = useCallback(async () => {
    if (!(await ensureClassicRulesetLoaded())) {
      return name;
    }
    if (joinOracles) {
      const names: string[] = [];
      for (const id of nameOracles) {
        const name = await rollOracleTable(id, false);
        names.push(name?.result ?? "")
      }
      return names.join(" ");
    } else {
      const oracleIndex = Math.floor(Math.random() * nameOracles.length);

      return (await rollOracleTable(nameOracles[oracleIndex], false))?.result;
    }
  }, [
    rollOracleTable,
    nameOracles,
    joinOracles,
    ensureClassicRulesetLoaded,
    name,
  ]);

  return (
    <TryItOut>
      <Box
        display={"flex"}
        flexWrap={"wrap"}
        alignItems={"center"}
        justifyContent={"space-between"}
      >
        <TextFieldWithOracle
          getOracleValue={async () => await handleOracleRoll() ?? ""}
          label={"Name"}
          name={"name"}
          value={name}
          onChange={(value) => setName(value)}
          sx={{ maxWidth: 350, my: 0.5 }}
          fullWidth
          variant={"outlined"}
          color={"primary"}
          autoComplete={"off"}
        />
        <Box
          display={"flex"}
          flexDirection={"column"}
          alignItems={"center"}
          my={0.5}
        >
          <Box display={"flex"} flexWrap={"wrap"} justifyContent={"center"}>
            <StatComponent label={"Edge"} value={2} sx={{ mx: 0.5, my: 0.5 }} />
            <StatComponent
              label={"Heart"}
              value={3}
              sx={{ mx: 0.5, my: 0.5 }}
            />
            <StatComponent label={"Iron"} value={1} sx={{ mx: 0.5, my: 0.5 }} />
            <StatComponent
              label={"Shadow"}
              value={1}
              sx={{ mx: 0.5, my: 0.5 }}
            />
            <StatComponent label={"Wits"} value={2} sx={{ mx: 0.5, my: 0.5 }} />
          </Box>
        </Box>
      </Box>
    </TryItOut>
  );
}
