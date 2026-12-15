import { LocationWithGMProperties } from "stores/world/currentWorld/locations/locations.slice.type";
import { locationConfigs } from "config/locations.config";
import { useRulesetProfile } from "hooks/useRulesetProfile";
import { IconColors } from "types/Icon.type";
import { CardWithImage } from "../common/CardWithImage";
import { VisibilityToggleButton } from "../common/VisibilityToggleButton";
import { mergeIcons } from "components/shared/GameIcons/mergeIcons";

export interface LocationCardProps {
  location: LocationWithGMProperties;
  onClick: () => void;
  showHiddenTag?: boolean;
  showVisibilityToggle?: boolean;
  onVisibilityToggle?: () => void;
}

export function LocationCard(props: LocationCardProps) {
  const {
    location,
    onClick: openLocation,
    showHiddenTag,
    showVisibilityToggle,
    onVisibilityToggle,
  } = props;

  // Todo - replace with world type from datasworn once released
  const settingId = useRulesetProfile().world.locationConfigKey;
  let settingConfig = { ...locationConfigs[settingId] };
  if (location.type && settingConfig.locationTypeOverrides?.[location.type]) {
    settingConfig = {
      ...settingConfig,
      ...settingConfig.locationTypeOverrides[location.type].config,
    };
  }

  const icon = mergeIcons(
    { key: "GiCompass", color: IconColors.White },
    settingConfig.defaultIcon,
    location.icon
  );

  return (
    <CardWithImage
      name={location.name}
      type={location.type}
      imageUrl={location.imageUrl}
      icon={icon}
      showHiddenTag={showHiddenTag && !location.sharedWithPlayers}
      action={
        showVisibilityToggle && onVisibilityToggle ? (
          <VisibilityToggleButton
            sharedWithPlayers={location.sharedWithPlayers}
            onToggle={onVisibilityToggle}
          />
        ) : undefined
      }
      handleClick={openLocation}
    />
  );
}
