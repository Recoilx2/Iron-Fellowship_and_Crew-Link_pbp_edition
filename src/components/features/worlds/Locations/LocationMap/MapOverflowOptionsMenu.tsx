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
import {
  fileMatchesAccept,
  fileTypeDisplayName,
} from "components/shared/dropTargetUtils";
import { ResizeMapDialog } from "./ResizeMapDialog";

export interface MapOverflowOptionsMenuProps {
  locationId: string;
  hasBackgroundImage: boolean;
  mapStrokeColor: MapStrokeColors;
  mapBackgroundImageFit: MapBackgroundImageFit;
}

export function MapOverflowOptionsMenu(props: MapOverflowOptionsMenuProps) {
  const {
    locationId,
    hasBackgroundImage,
    mapStrokeColor,
    mapBackgroundImageFit,
  } = props;

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isResizeDialogOpen, setIsResizeDialogOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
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

  const handleDrop = (event: React.DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    if (!fileMatchesAccept(file, "image/*")) {
      error(
        `That file is a ${fileTypeDisplayName(file)}; pick a PNG, JPEG or WebP picture`
      );
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      error(`That picture is ${sizeMb} MB; the limit is ${MAX_FILE_SIZE_LABEL}`);
      return;
    }
    handleFileUpload(file);
  };

  return (
    <>
      <IconButton
        color={"inherit"}
        ref={menuParentRef}
        aria-label={"Map Options"}
        aria-haspopup={"menu"}
        aria-expanded={isMenuOpen}
        aria-controls={isMenuOpen ? menuId : undefined}
        onClick={() => setIsMenuOpen(true)}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragOver(false);
        }}
        onDrop={handleDrop}
        sx={{
          outline: isDragOver ? "2px dashed" : "none",
          outlineColor: "primary.main",
          outlineOffset: 2,
        }}
      >
        <OverflowMenuIcon />
      </IconButton>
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
        accept="image/*"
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
