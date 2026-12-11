import { Control, Controller } from "react-hook-form";
import { Form } from "../CharacterCreatePageContent";
import { SectionHeading } from "components/shared/SectionHeading";
import { ExpansionSelector } from "components/features/charactersAndCampaigns/ExpansionSelector";
import { useDataswornRulesetId } from "hooks/useDataswornRulesetId";

export interface CharacterDetailsProps {
  control: Control<Form>;
  /** The catalogue id of the ruleset this character is created against. */
  catalogueRulesetId?: string;
}

export function ExpansionsAndHomebrew(props: CharacterDetailsProps) {
  const { catalogueRulesetId, control } = props;
  // Expansions are offered for this character's ruleset (#303), matched
  // by its Datasworn id rather than its catalogue id.
  const dataswornRulesetId = useDataswornRulesetId(catalogueRulesetId);

  return (
    <>
      <SectionHeading breakContainer label={"Expansions & Homebrew"} />
      <Controller
        name={"enabledExpansionMap"}
        control={control}
        defaultValue={{}}
        render={({ field }) => (
          <ExpansionSelector
            catalogueRulesetId={catalogueRulesetId}
            dataswornRulesetId={dataswornRulesetId}
            enabledExpansionMap={field.value}
            toggleEnableExpansion={(changes) =>
              field.onChange({ ...field.value, ...changes })
            }
          />
        )}
      />
    </>
  );
}
