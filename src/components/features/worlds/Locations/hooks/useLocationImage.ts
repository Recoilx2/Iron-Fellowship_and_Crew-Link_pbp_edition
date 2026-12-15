import { mergeIcons } from "components/shared/GameIcons/mergeIcons";
import { locationConfigs } from "config/locations.config";
import { useRulesetProfile } from "hooks/useRulesetProfile";
import { LocationWithGMProperties } from "stores/world/currentWorld/locations/locations.slice.type";
import { IconColors } from "types/Icon.type";

export function useLocationImage(location?: LocationWithGMProperties) {
  const settingId = useRulesetProfile().world.locationConfigKey;
  let settingConfig = { ...locationConfigs[settingId] };
  if (location?.type && settingConfig.locationTypeOverrides?.[location.type]) {
    settingConfig = {
      ...settingConfig,
      ...settingConfig.locationTypeOverrides[location.type]?.config,
    };
  }

  const icon = mergeIcons(
    { key: "GiCompass", color: IconColors.White },
    settingConfig.defaultIcon,
    location?.icon
  );

  return {
    imageUrl: location?.imageUrl,
    icon,
  };
}
