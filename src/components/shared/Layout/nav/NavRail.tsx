import { Box, ButtonBase, Slide, Stack } from "@mui/material";
import { LinkComponent } from "components/shared/LinkComponent";
import { useAppName } from "hooks/useAppName";
import { NavItem } from "./NavItem";
import { visibleMainMenuItems } from "./mainMenuItems";
import { NAV_ROUTES, useActiveNavRoute } from "hooks/useActiveNavRoute";
import { SettingsMenu } from "./SettingsMenu";
import { useStore } from "stores/store";

import { useState } from "react";
import { NavRailFlyouts } from "./NavRailFlyouts";
import { AppsMenu } from "./AppsMenu";
import { useThemeValue } from "providers/ThemeProvider/useThemeValue";

export const NAV_RAIL_WIDTH = 80;

/** The sections whose rail item opens a flyout on hover. */
const FLYOUT_ROUTES: NAV_ROUTES[] = [
  NAV_ROUTES.CHARACTER,
  NAV_ROUTES.CAMPAIGN,
  NAV_ROUTES.WORLD,
];

export function NavRail() {
  const iconPath = useThemeValue("iconPath") as string;
  const authStatus = useStore((store) => store.auth.status);

  const title = useAppName();

  const activeRoute = useActiveNavRoute();

  const [selectedMenu, setSelectedMenu] = useState<NAV_ROUTES>();
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  // The rail reads the shared main-menu list, the same one the phone
  // drawer reads, so the two menus always agree. Items with a flyout
  // open it on hover; the others just close it.
  const items = visibleMainMenuItems(authStatus);

  return (
    <Box
      onMouseLeave={() => {
        setIsMenuOpen(false);
      }}
      sx={{
        display: { xs: "none", sm: "flex" },
        flexShrink: 0,
      }}
    >
      <Box
        sx={(theme) => ({
          width: NAV_RAIL_WIDTH,
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
          bgcolor: theme.palette.darkGrey.main,
          color: theme.palette.darkGrey.contrastText,
          py: 2,
          px: 1.5,
          zIndex: 11,
        })}
      >
        <Box flexGrow={1}>
          <ButtonBase
            focusRipple
            LinkComponent={LinkComponent}
            href={"/"}
            className={"dark-focus-outline"}
            sx={(theme) => ({
              display: "flex",
              alignItems: "center",
              "&:hover": {
                bgcolor: theme.palette.darkGrey.light,
              },
              py: 1,
              px: 1,
              borderRadius: theme.shape.borderRadius + "px",
            })}
          >
            <img width={32} height={32} alt={title} src={iconPath} />
          </ButtonBase>
          {/* Fab box */}
          {/* <Box
        sx={{
          width: 56,
          height: 56,
          flexShrink: 0,
          bgcolor: "primary.main",
          mt: 2,
        }}
      ></Box> */}
          <Stack spacing={1.5} component={"nav"} mt={5}>
            {items.map((item) => {
              const hasFlyout = FLYOUT_ROUTES.includes(item.route);
              return (
                <NavItem
                  key={item.href}
                  href={item.href}
                  label={item.label}
                  icon={item.icon}
                  active={activeRoute === item.route}
                  onMouseEnter={() =>
                    hasFlyout
                      ? setSelectedMenu(item.route)
                      : setIsMenuOpen(false)
                  }
                  onHover={hasFlyout ? () => setIsMenuOpen(true) : undefined}
                  onClick={hasFlyout ? () => setIsMenuOpen(false) : undefined}
                />
              );
            })}
          </Stack>
        </Box>
        <Box
          display={"flex"}
          flexDirection={"column"}
          alignItems={"center"}
          justifyContent={"center"}
        >
          <AppsMenu />
          <SettingsMenu />
        </Box>
      </Box>
      <Box
        sx={{
          left: NAV_RAIL_WIDTH,
          position: "fixed",
          top: 0,
          bottom: 0,
          zIndex: 10,
        }}
      >
        <Slide
          in={!!(isMenuOpen && selectedMenu)}
          direction={"right"}
          unmountOnExit
          mountOnEnter
        >
          <Box
            bgcolor={"darkGrey.main"}
            color={"darkGrey.contrastText"}
            sx={(theme) => ({
              borderTopRightRadius: theme.shape.borderRadius,
              borderBottomRightRadius: theme.shape.borderRadius,
              borderColor: "darkGrey.light",
              borderStyle: "solid",
              borderWidth: 1,
              borderLeftWidth: 2,
              py: 2,
              height: "100%",
              maxWidth: "250px",
              minWidth: "250px",
              width: "100%",
              overflowY: "auto",
            })}
          >
            {selectedMenu && <NavRailFlyouts openMenu={selectedMenu} />}
          </Box>
        </Slide>
      </Box>
    </Box>
  );
}
