import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Tab,
  Tabs,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { useIsMobile } from "hooks/useIsMobile";

/** Where a builder page stands, from its target row read to ready. */
export type BuilderPageFrameStatus = "loading" | "refused" | "failed" | "ready";

/**
 * The builder's panels (#776): Conversation first, then Documents,
 * Earlier conversations and Contents. The earlier conversations
 * tab has no panel of its own here -- it shows the conversation
 * panel, whose area renders its earlier-conversations list in
 * place of the thread while that tab is active (the page passes
 * the active panel to the area, which owns the conversations).
 */
export type BuilderPanelId =
  | "conversation"
  | "documents"
  | "earlier"
  | "contents";

/** The three panel contents a builder page passes the frame. */
export interface BuilderPanels {
  conversation: ReactNode;
  documents: ReactNode;
  contents: ReactNode;
}

const PANEL_TABS: { id: BuilderPanelId; label: string }[] = [
  { id: "conversation", label: "Conversation" },
  { id: "documents", label: "Documents" },
  { id: "earlier", label: "Earlier conversations" },
  { id: "contents", label: "Contents" },
];

/**
 * The frame both builder pages share (#376, decision #359: one
 * builder with a target; header style #751): the loading bar, the
 * head, and a header naming what is built -- a back link to the
 * target's page first, then the title "Builder", then the target's
 * kind and name -- over the creator-only refusal or the load failure
 * with no areas, and the flex row the ready page's areas sit in.
 * Each page owns its target read and creator check and hands this
 * frame its status and wording; the target decides which areas
 * show, as the ready children each page passes. The frame passes
 * the setup flag to its content, so the theme's 44 px phone touch
 * rule applies to the builder pages and what they open (#751).
 * Below the theme's sm breakpoint the frame holds the phone tab
 * row (#776) and shows one panel at a time -- every panel stays
 * mounted, so typed text, ticked documents and expanded rows
 * survive a tab switch; on wider screens there are no tabs and
 * the panels sit beside the conversation as before. The page
 * owns the active panel (controlled through `activePanel` /
 * `onActivePanelChange`, defaulting to Conversation inside the
 * frame) because the conversation area reads it to show its
 * earlier-conversations list in place of the thread.
 */
export function BuilderPageFrame(props: {
  headTitle: string;
  headerLabel: string;
  /** The target's kind and name under the title, ready pages only. */
  targetLine?: string;
  /** The target page's address, from its page address helper. */
  backPath?: string;
  /** The back link's words. */
  backLabel?: string;
  status: BuilderPageFrameStatus;
  /** The plain creator-only message a refused page shows (#397). */
  refusedText: string;
  /** The load-failure message a failed page shows. */
  failedText: string;
  /** The ready page's areas. */
  children?: ReactNode;
  /**
   * The ready page's panels, for the phone tab row (#776). When
   * passed, they replace `children`: each page passes its
   * conversation, documents and contents areas here.
   */
  panels?: BuilderPanels;
  /** The phone tab showing (#776); Conversation when uncontrolled. */
  activePanel?: BuilderPanelId;
  /** Called when a phone tab is pressed (#776). */
  onActivePanelChange?: (panel: BuilderPanelId) => void;
}) {
  const {
    headTitle,
    headerLabel,
    targetLine,
    backPath,
    backLabel,
    status,
    refusedText,
    failedText,
    children,
    panels,
    activePanel: controlledPanel,
    onActivePanelChange,
  } = props;
  const isMobile = useIsMobile();
  const [uncontrolledPanel, setUncontrolledPanel] =
    useState<BuilderPanelId>("conversation");
  const activePanel = controlledPanel ?? uncontrolledPanel;
  const selectPanel = (panel: BuilderPanelId): void => {
    setUncontrolledPanel(panel);
    onActivePanelChange?.(panel);
  };

  if (status === "loading") {
    return (
      <LinearProgress
        sx={{
          width: "100vw",
          position: "absolute",
          left: 0,
          marginTop: -3,
        }}
      />
    );
  }

  return (
    <>
      <Head title={headTitle} />
      <PageHeader
        label={
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
            }}
          >
            {backPath && (
              <Button
                component={Link}
                to={backPath}
                startIcon={<ArrowBackIcon />}
                color={"inherit"}
                sx={{ minHeight: 44, px: 0, alignSelf: "flex-start" }}
              >
                {backLabel ?? "Back"}
              </Button>
            )}
            <Typography
              variant={"h4"}
              component={"h1"}
              fontFamily={(theme) => theme.fontFamilyTitle}
            >
              {headerLabel}
            </Typography>
          </Box>
        }
        subLabel={
          status === "ready" && targetLine ? (
            <Typography
              variant={"h6"}
              component={"h2"}
              fontFamily={(theme) => theme.fontFamilyTitle}
              sx={{ overflowWrap: "anywhere" }}
            >
              {targetLine}
            </Typography>
          ) : undefined
        }
      />
      <PageContent isPaper setup>
        {status === "refused" && <Typography>{refusedText}</Typography>}
        {status === "failed" && (
          <Alert severity={"error"}>{failedText}</Alert>
        )}
        {status === "ready" && (
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap",
              gap: 3,
              py: 1.5,
              px: { xs: 2, sm: 0 },
            }}
          >
            {panels ? (
              <>
                {isMobile && (
                  <Tabs
                    value={activePanel}
                    onChange={(_event, value: BuilderPanelId) =>
                      selectPanel(value)
                    }
                    variant={"fullWidth"}
                    aria-label={"Builder panels"}
                    sx={{ flex: "1 1 100%", minWidth: 0 }}
                  >
                    {PANEL_TABS.map((tab) => (
                      <Tab
                        key={tab.id}
                        value={tab.id}
                        label={tab.label}
                        sx={{
                          minHeight: 44,
                          minWidth: 0,
                          px: 0.25,
                          fontSize: 13,
                          textTransform: "none",
                          whiteSpace: "normal",
                          // "Conversations" alone is wider than a
                          // quarter of a phone screen (#776 review):
                          // let the long word break rather than clip.
                          overflowWrap: "anywhere",
                          lineHeight: 1.2,
                        }}
                      />
                    ))}
                  </Tabs>
                )}
                {(
                  [
                    ["conversation", panels.conversation],
                    ["documents", panels.documents],
                    ["contents", panels.contents],
                  ] as [BuilderPanelId, ReactNode][]
                ).map(([panelId, content]) => {
                  // The conversation panel shows for both the
                  // Conversation and Earlier conversations tabs
                  // (#776): the area swaps thread and list inside.
                  const visible =
                    !isMobile ||
                    activePanel === panelId ||
                    (panelId === "conversation" &&
                      activePanel === "earlier");
                  return (
                    <Box
                      key={panelId}
                      data-builder-panel={panelId}
                      aria-hidden={!visible}
                      sx={{
                        display: visible
                          ? isMobile
                            ? "flex"
                            : "contents"
                          : "none",
                        ...(isMobile && visible
                          ? { flex: "1 1 100%", minWidth: 0 }
                          : {}),
                      }}
                    >
                      {content}
                    </Box>
                  );
                })}
              </>
            ) : (
              children
            )}
          </Box>
        )}
      </PageContent>
    </>
  );
}
