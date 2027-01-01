import { Breakpoint, Container, Paper, SxProps, Theme } from "@mui/material";
import { PropsWithChildren, useEffect } from "react";
import { useIsMobile } from "hooks/useIsMobile";

/** The body class the theme's phone touch-size rule is scoped to. */
export const SETUP_SCREEN_CLASS = "setup-screen";

// Frames flagged `setup` that are mounted right now. A page change can mount
// the next flagged page before the last one unmounts, so the class comes off
// only when the count reaches zero.
let setupFramesMounted = 0;

export interface PageContentProps extends PropsWithChildren {
  isPaper?: boolean;
  viewHeight?: boolean;
  hiddenHeader?: boolean;
  /**
   * Marks a setup screen. While this frame is mounted the document body
   * carries the `setup-screen` class, so the theme's 44 px phone touch
   * rule covers the page and everything it opens outside itself (dialogs,
   * menus, drawers). This frame is the only writer of the class. The
   * campaign screen never passes it.
   */
  setup?: boolean;
  maxWidth?: false | Breakpoint;
  sx?: SxProps<Theme>;
}

export function PageContent(props: PageContentProps) {
  const { children, isPaper, viewHeight, hiddenHeader, maxWidth, setup, sx } =
    props;

  const isMobile = useIsMobile();

  useEffect(() => {
    if (!setup) {
      return;
    }
    setupFramesMounted += 1;
    document.body.classList.add(SETUP_SCREEN_CLASS);
    return () => {
      setupFramesMounted -= 1;
      if (setupFramesMounted === 0) {
        document.body.classList.remove(SETUP_SCREEN_CLASS);
      }
    };
  }, [setup]);

  return (
    <Container
      component={isPaper ? Paper : "div"}
      maxWidth={maxWidth ?? "xl"}
      sx={[
        (theme) => ({
          position: "relative",
          borderRadius: isPaper ? `${theme.shape.borderRadius}px` : 0,
          borderBottomLeftRadius: 0,
          borderBottomRightRadius: 0,
          flexGrow: 1,
          pl: !isMobile ? 0 : undefined,
          // Clear of the card's top edge: a first control or floating label
          // would otherwise touch or be clipped by it.
          pt: isPaper ? 2 : undefined,
          pb: 2,
          display: "flex",
          flexDirection: "column",
        }),
        viewHeight
          ? (theme) => ({
              [theme.breakpoints.up("md")]: {
                display: "flex",
                flexDirection: "column",
                height: "100vh",
              },
              mt: hiddenHeader ? -4 : 0,
              borderRadius: hiddenHeader ? 0 : undefined,
            })
          : {},
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {children}
    </Container>
  );
}
