import { IconButton, Menu, MenuItem } from "@mui/material";
import { useId, useRef, useState } from "react";
import { MapBackgroundImageFit, MapStrokeColors } from "types/Locations.type";
import OverflowMenuIcon from "@mui/icons-material/MoreHoriz";
import { useStore } from "stores/store";
import { useSnackbar } from "providers/SnackbarProvider";
import { useConfirm } from "material-ui-confirm";
import {
  MAX_FILE_SIZE,
  MAX_FILE_SIZE_LABEL,
  imageSizeError,
  imageSizeRefusalMessage,
} from "api-calls/storage/imageLimits";
import { DropTarget } from "components/shared/DropTarget";
import { ResizeMapDialog } from "./ResizeMapDialog";

export interface MapOverflowOptionsMenuProps {
  locationId: string;
  hasBackgroundImage: boolean;
  mapStrokeColor: MapStrokeColors;
  mapBackgroundImageFit: MapBackgroundImageFit;
}

/** The map background picker's own accept attribute, shared with the drop target. */
const MAP_IMAGE_ACCEPT = "image/*";

export function MapOverflowOptionsMenu(props: MapOverflowOptionsMenuProps) {
  const {
    locationId,
    hasBackgroundImage,
    mapStrokeColor,
    mapBackgroundImageFit,
  } = props;

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isResizeDialogOpen, setIsResizeDialogOpen] = useState(false);
  const menuParentRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const mapInputRef = useRef<HTMLInputElement>(null);

  const updateLocation = useStore(
    (store) => store.worlds.currentWorld.currentWorldLocations.updateLocation
  );
  const uploadBackgroundImage = useStore(
    (store) =>
      store.worlds.currentWorld.currentWorldLocations
        .uploadLocationMapBackground
  );
  const removeBackgroundImage = useStore(
    (store) =>
      store.worlds.currentWorld.currentWorldLocations
        .removeLocationMapBackground
  );

  const { error } = useSnackbar();
  const confirm = useConfirm();
  const handleFileUpload = (file: File) => {
    if (file) {
      const tooLarge = imageSizeError(file.size);
      if (tooLarge) {
        error(tooLarge);
        return;
      }
      uploadBackgroundImage(locationId, file).catch((uploadError) => {
        const refusal = imageSizeRefusalMessage(uploadError);
        if (refusal) {
          error(refusal);
        }
      });
    }
  };

  const handleFileRemove = () => {
    confirm({
      description: "Are you sure you want to remove the map background?",
      confirmationText: "Remove",
      confirmationButtonProps: {
        color: "error",
      },
    }).then(() => {
      removeBackgroundImage(locationId).catch(() => {});
    });
  };

  return (
    <>
      <DropTarget
        accept={MAP_IMAGE_ACCEPT}
        maxSizeBytes={MAX_FILE_SIZE}
        maxSizeLabel={MAX_FILE_SIZE_LABEL}
        acceptDescription="a PNG, JPEG or WebP picture"
        subjectNoun="picture"
        onFile={handleFileUpload}
        onActivate={() => setIsMenuOpen(true)}
        label="Map background upload"
        hint="Drop a picture here or choose a file"
      >
        <IconButton
          color={"inherit"}
          ref={menuParentRef}
          aria-label={"Map Options"}
          aria-haspopup={"menu"}
          aria-expanded={isMenuOpen}
          aria-controls={isMenuOpen ? menuId : undefined}
          onClick={() => setIsMenuOpen(true)}
        >
          <OverflowMenuIcon />
        </IconButton>
      </DropTarget>
      <Menu
        id={menuId}
        open={isMenuOpen}
        onClose={() => setIsMenuOpen(false)}
        anchorEl={menuParentRef.current}
      >
        <MenuItem
          onClick={() => {
            setIsMenuOpen(false);
            mapInputRef.current?.click();
          }}
        >
          {hasBackgroundImage ? "Replace" : "Upload"} Background Image
        </MenuItem>
        <MenuItem
          onClick={() => {
            setIsMenuOpen(false);
            setIsResizeDialogOpen(true);
          }}
        >
          Resize Map
        </MenuItem>
        {hasBackgroundImage && (
          <MenuItem
            onClick={() => {
              setIsMenuOpen(false);
              handleFileRemove();
            }}
          >
            Remove Background Image
          </MenuItem>
        )}
        {hasBackgroundImage && (
          <MenuItem
            onClick={() => {
              setIsMenuOpen(false);
              updateLocation(locationId, {
                mapStrokeColor:
                  mapStrokeColor === MapStrokeColors.Dark
                    ? MapStrokeColors.Light
                    : MapStrokeColors.Dark,
              }).catch(() => {});
            }}
          >
            Use {mapStrokeColor === MapStrokeColors.Dark ? "Light" : "Dark"}{" "}
            Line Colors
          </MenuItem>
        )}
        {hasBackgroundImage && (
          <MenuItem
            onClick={() => {
              setIsMenuOpen(false);
              updateLocation(locationId, {
                mapBackgroundImageFit:
                  mapBackgroundImageFit === MapBackgroundImageFit.Contain
                    ? MapBackgroundImageFit.Cover
                    : MapBackgroundImageFit.Contain,
              }).catch(() => {});
            }}
          >
            {mapBackgroundImageFit === MapBackgroundImageFit.Contain
              ? "Crop image to default grid size"
              : "Resize grid to fit image"}
          </MenuItem>
        )}
      </Menu>
      <input
        ref={mapInputRef}
        hidden
        accept={MAP_IMAGE_ACCEPT}
        multiple
        type="file"
        onChange={(evt) => {
          const file = evt.target.files?.[0];
          if (file) {
            handleFileUpload(file);
          }
        }}
      />
      <ResizeMapDialog
        locationId={locationId}
        open={isResizeDialogOpen}
        onClose={() => setIsResizeDialogOpen(false)}
      />
    </>
  );
}
