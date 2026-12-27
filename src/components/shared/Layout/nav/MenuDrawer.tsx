import {
  Box,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useLocation } from "react-router-dom";
import { LinkComponent } from "components/shared/LinkComponent";
import { useAppName } from "hooks/useAppName";
import { useActiveNavRoute } from "hooks/useActiveNavRoute";
import { AUTH_STATE } from "stores/auth/auth.slice.type";
import { useStore } from "stores/store";
import { MAIN_MENU_ITEMS } from "./mainMenuItems";

export interface MenuDrawerProps {
  open: boolean;
  onClose: () => void;
}

/**
 * The phone main menu (ticket #764, spec #707): below the theme's sm
 * breakpoint this drawer replaces the deleted bottom bar. The top bar's
 * "Main menu" button opens it; it closes on choosing an item, on its close
 * button, on a tap outside and on Escape. Focus returns to the menu button
 * because the top bar focuses that button when opening and MUI's focus
 * trap restores the previously focused element on close.
 *
 * The drawer slides from the left, full height, at most 320 px wide, with
 * the app's name and a close button at the top, then the shared main-menu
 * items as list rows at least 48 px high with icons, the current one
 * highlighted.
 */
export function MenuDrawer(props: MenuDrawerProps) {
  const { open, onClose } = props;
  const authStatus = useStore((store) => store.auth.status);
  const activeRoute = useActiveNavRoute();
  const { pathname } = useLocation();
  const title = useAppName();

  const items = MAIN_MENU_ITEMS.filter((item) =>
    authStatus === AUTH_STATE.AUTHENTICATED ? item.signedIn : !item.signedIn
  );

  return (
    <Drawer
      anchor={"left"}
      open={open}
      onClose={onClose}
      PaperProps={{
        component: "nav",
        "aria-label": "Main menu",
        sx: (theme) => ({
          width: 320,
          maxWidth: "100vw",
          bgcolor: theme.palette.darkGrey.main,
          color: theme.palette.darkGrey.contrastText,
        }),
      }}
    >
      <Box
        display={"flex"}
        alignItems={"center"}
        justifyContent={"space-between"}
        pl={2}
        pr={1}
        py={1}
      >
        <Typography
          variant={"h6"}
          component={"p"}
          fontFamily={(theme) => theme.fontFamilyTitle}
        >
          {title}
        </Typography>
        <IconButton
          aria-label={"Close menu"}
          onClick={onClose}
          className={"dark-focus-outline"}
          sx={{
            minWidth: 44,
            minHeight: 44,
            color: "inherit",
          }}
        >
          <CloseIcon />
        </IconButton>
      </Box>
      <List disablePadding>
        {items.map((item) => {
          const active = activeRoute === item.route;
          return (
            <ListItemButton
              key={item.href}
              LinkComponent={LinkComponent}
              href={item.href}
              selected={active}
              onClick={onClose}
              aria-current={
                active ? (pathname === item.href ? "page" : "true") : undefined
              }
              sx={{ minHeight: 48 }}
            >
              <ListItemIcon sx={{ color: "inherit", minWidth: 40 }}>
                {item.icon}
              </ListItemIcon>
              <ListItemText primary={item.label} />
            </ListItemButton>
          );
        })}
      </List>
    </Drawer>
  );
}
