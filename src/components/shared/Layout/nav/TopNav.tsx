import {
  AppBar,
  Box,
  ButtonBase,
  Container,
  IconButton,
  Toolbar,
  Typography,
  useTheme,
} from "@mui/material";
import MenuIcon from "@mui/icons-material/Menu";
import { useRef, useState } from "react";
import { useAppName } from "hooks/useAppName";
import { LinkComponent } from "../../LinkComponent";
import { SettingsMenu } from "./SettingsMenu";
import { AppsMenu } from "./AppsMenu";
import { MenuDrawer } from "./MenuDrawer";
import { useThemeValue } from "providers/ThemeProvider/useThemeValue";

export function TopNav() {
  const isLightTheme = useTheme().palette.mode === "light";
  const iconPath = useThemeValue("iconPath") as string;

  const title = useAppName();

  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const openMenu = () => {
    // Focus the button before the drawer opens: MUI's focus trap returns
    // focus to the element focused when the drawer opened, so every close
    // (Escape, the close button, a tap outside, a chosen item) lands back
    // on the Main menu button.
    menuButtonRef.current?.focus();
    setMenuOpen(true);
  };

  return (
    <>
      <AppBar
        elevation={0}
        position={"static"}
        color={isLightTheme ? "darkGrey" : "transparent"}
        enableColorOnDark
        sx={{ border: "unset", display: { xs: "block", sm: "none" } }} // Undo border I added to the paper component in dark mode
      >
        <Container maxWidth={"xl"}>
          <Toolbar
            variant={"dense"}
            disableGutters
            sx={{
              display: "flex",
              justifyContent: "space-between",
            }}
          >
            <Box display={"flex"} alignItems={"center"}>
              <IconButton
                ref={menuButtonRef}
                aria-label={"Main menu"}
                onClick={openMenu}
                className={"dark-focus-outline"}
                sx={(theme) => ({
                  // A standalone control, so the phone touch size applies
                  // to it (the setup pages' layout check measures it).
                  minWidth: 44,
                  minHeight: 44,
                  color: "inherit",
                  "&:hover": {
                    bgcolor: theme.palette.darkGrey.light,
                  },
                  borderRadius: theme.shape.borderRadius + "px",
                })}
              >
                <MenuIcon />
              </IconButton>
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
                  py: 0.5,
                  px: 1,
                  // A standalone link, so the phone touch size applies to it
                  // (the setup pages' layout check measures it, #726).
                  minHeight: 44,
                  borderRadius: theme.shape.borderRadius + "px",
                })}
              >
                <img alt={""} width={32} height={32} src={iconPath} />
                <Typography
                  fontFamily={(theme) => theme.fontFamilyTitle}
                  variant={"h5"}
                  component={"p"}
                  ml={1}
                >
                  {title}
                </Typography>
              </ButtonBase>
            </Box>
            <Box>
              <AppsMenu />
              <SettingsMenu />
            </Box>
          </Toolbar>
        </Container>
      </AppBar>
      <MenuDrawer open={menuOpen} onClose={() => setMenuOpen(false)} />
    </>
  );
}
