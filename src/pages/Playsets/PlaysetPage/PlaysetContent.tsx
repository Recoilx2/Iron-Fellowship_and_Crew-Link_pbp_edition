import {
  Box,
  Button,
  Divider,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AddIcon from "@mui/icons-material/Add";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router-dom";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { MarkdownEditor } from "components/shared/RichTextEditor/MarkdownEditor";
import type {
  PlaysetContentFilter,
  PlaysetTableRow,
} from "api-calls/playsets/_getRef";
import { PlaysetThreats } from "./PlaysetThreats";
import { PlaysetHandouts } from "./PlaysetHandouts";
import { PlaysetPictures } from "./PlaysetPictures";
import { PlaysetSourceBooks } from "./PlaysetSourceBooks";
import { PlaysetLocations } from "./PlaysetLocations";
import { PlaysetNPCs } from "./PlaysetNPCs";
import { PlaysetLore } from "./PlaysetLore";
import { PlaysetRandomTables } from "./PlaysetRandomTables";
import { PlaysetStory } from "./PlaysetStory";
import { PlaysetContentFilters } from "./PlaysetContentFilters";
import { PlaysetSuggestedRuleset } from "./PlaysetSuggestedRuleset";
import { PlaysetShareSwitch } from "./PlaysetShareSwitch";
import {
  HidePlaysetItemHeaderActionsContext,
  PlaysetSectionTitleRow,
} from "./PlaysetItemSection";
import { useIsMobile } from "hooks/useIsMobile";

export interface PlaysetContentProps {
  playset: PlaysetTableRow;
  isCreator: boolean;
  /**
   * The page has worked out that the creator's adventure holds
   * nothing yet (#748): the content leads with the empty-state
   * panel and the item sections hide their own Add buttons while
   * it shows. Omitted (other pages, other users) means not empty.
   */
  isEmptyAdventure?: boolean;
  /** Reports every section's loaded count upward (#748), so the
   * page can work out emptiness once and pass it to the header. */
  onSectionCountsChange?: (
    counts: Partial<Record<SectionKey, number>>
  ) => void;
  onUpdate: (fields: {
    name?: string;
    description?: string;
    introduction?: string;
    contentFilter?: PlaysetContentFilter;
    suggestedRulesetId?: string | null;
    shared?: boolean;
  }) => Promise<void> | void;
}

export type SectionKey =
  | "story"
  | "threats"
  | "npcs"
  | "locations"
  | "lore"
  | "tables"
  | "handouts"
  | "pictures"
  | "books"
  | "rules";

type AddSectionKey = "npcs" | "locations" | "lore" | "tables";

const SECTIONS: Array<{ key: SectionKey; title: string }> = [
  { key: "story", title: "Story" },
  { key: "threats", title: "Threats" },
  { key: "npcs", title: "NPCs" },
  { key: "locations", title: "Locations" },
  { key: "lore", title: "Lore" },
  { key: "tables", title: "Random tables" },
  { key: "handouts", title: "Handouts" },
  { key: "pictures", title: "Pictures" },
  { key: "books", title: "Source books" },
  { key: "rules", title: "Rules and filters" },
];

function isSectionKey(value: string | null): value is SectionKey {
  return SECTIONS.some((section) => section.key === value);
}

/**
 * One section panel (#760): a bordered paper panel on desktop. On a
 * phone the panel whose section the address names is the whole view
 * (its back bar shows); the others are out of the layout until the
 * hub names them. The panel's own title row (52 px, the
 * `playset-section-title` heading) hides on a phone, where the back
 * bar carries the title instead. The panel clips with
 * `overflow: clip`, not `hidden`, so content inside that sticks
 * while scrolling (the introduction editor's toolbar) keeps
 * sticking.
 */
function SectionPanel(props: {
  sectionKey: SectionKey;
  phoneActive: boolean;
  children: ReactNode;
}) {
  return (
    <Box
      id={`playset-section-${props.sectionKey}`}
      sx={{
        bgcolor: "background.paper",
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        overflow: "clip",
        minWidth: 0,
        scrollMarginTop: 16,
        display: { xs: props.phoneActive ? "block" : "none", sm: "block" },
        "& .playset-section-title": {
          display: { xs: "none", sm: "block" },
        },
      }}
    >
      {props.children}
    </Box>
  );
}

/** A phone section view's top row: back arrow, then the section title (#760). */
function PhoneBackBar(props: { title: string; onBack: () => void }) {
  return (
    <Box
      sx={{
        display: { xs: "flex", sm: "none" },
        alignItems: "center",
        minHeight: 52,
        px: 1,
        borderBottom: 1,
        borderColor: "divider",
      }}
    >
      <IconButton aria-label={"Back to sections"} onClick={props.onBack}>
        <ArrowBackIcon />
      </IconButton>
      <Typography variant={"h6"} component={"span"}>
        {props.title}
      </Typography>
    </Box>
  );
}

/**
 * The playset page's content area (#362, #760): the introduction
 * (Markdown) every signed-in user reads, shown under the single
 * "Introduction" heading with no visible editor label (the editor
 * keeps "Introduction" as its accessible name). Only the creator
 * edits it, through the Markdown editor saving on blur (the name and
 * description are edited in the header, #734).
 *
 * The creator alone sees the sections, in order: Story (the
 * introduction, then its chapters of scenes, #838), Threats, NPCs, Locations,
 * Lore, Random tables, Handouts, Pictures, Source books, and Rules
 * and filters (the suggested ruleset first (#742), then today's
 * content filters). The Threats, Handouts, Pictures and
 * Source books sections are empty placeholders for now (#802), each
 * its own component so the tickets that fill them need not touch
 * this page again; until they load items they report no count. Anyone
 * else sees the Story
 * section's introduction alone, with no section list or hub, plus
 * the suggested ruleset line when the creator set one. On desktop a sticky section list sits beside
 * every section panel: choosing an entry scrolls to its panel, marks
 * it, and puts `section=<key>` in the address; scrolling marks the
 * entry in view. Below the theme's `sm` breakpoint the page opens on
 * a hub of section tiles, each tile opening its section as its own
 * view with a back arrow; the address's `section` value picks the
 * view (the hub when absent), so Back, reload and shared links keep
 * the place. Item sections report their loaded counts, shown beside
 * their names in the list and on the hub tiles.
 *
 * While the page reports the creator's adventure empty (#748), the
 * content leads with the empty-state panel above the list and the
 * sections: its Add buttons bump the owning section's add signal
 * (each section still owns and opens its one form), Write the
 * introduction chooses the Story section, and the sections' own
 * header actions hide through the frame's context so each Add name
 * appears once. The counts the sections report go back up to the
 * page, which works out emptiness once for header and content.
 */
export function PlaysetContent(props: PlaysetContentProps) {
  const { playset, isCreator, onUpdate } = props;
  const isEmptyAdventure = Boolean(props.isEmptyAdventure);
  const isPhone = useIsMobile();
  const [introduction, setIntroduction] = useState(playset.introduction);
  const [searchParams, setSearchParams] = useSearchParams();
  const paramSection = searchParams.get("section");
  const addressSection: SectionKey | undefined = isSectionKey(paramSection)
    ? paramSection
    : undefined;
  const [counts, setCounts] = useState<
    Partial<Record<SectionKey, number>>
  >({});
  const [viewedSection, setViewedSection] = useState<
    SectionKey | undefined
  >(addressSection);
  // The marked section, mirrored for timers: the settled re-scroll
  // below reads the latest mark, not the one from when it was set.
  const viewedSectionRef = useRef(viewedSection);
  useEffect(() => {
    viewedSectionRef.current = viewedSection;
  }, [viewedSection]);

  const reportCount = useCallback(
    (key: SectionKey) => (count: number) => {
      setCounts((current) =>
        current[key] === count ? current : { ...current, [key]: count }
      );
    },
    []
  );

  // The page works out emptiness from the sections' counts (#748);
  // report the whole set upward whenever a count lands.
  const onSectionCountsChange = props.onSectionCountsChange;
  useEffect(() => {
    onSectionCountsChange?.(counts);
  }, [counts, onSectionCountsChange]);

  // The empty-state panel's Add buttons (#748) open each section's
  // own add form by bumping its signal; the sections own the forms.
  const [addSignals, setAddSignals] = useState<
    Record<AddSectionKey, number>
  >({ npcs: 0, locations: 0, lore: 0, tables: 0 });
  const openAdd = useCallback((key: AddSectionKey) => {
    setAddSignals((current) => ({ ...current, [key]: current[key] + 1 }));
  }, []);

  const chooseSection = useCallback(
    (key: SectionKey) => {
      setViewedSection(key);
      const next = new URLSearchParams(searchParams);
      next.set("section", key);
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  const backToHub = useCallback(() => {
    setViewedSection(undefined);
    const next = new URLSearchParams(searchParams);
    next.delete("section");
    setSearchParams(next);
  }, [searchParams, setSearchParams]);

  // A section named in the address (a reload, a shared link, or
  // Back/Forward) becomes the marked section; on desktop the page
  // scrolls to its panel, on a phone the view starts at the top.
  // The phone check must go through useIsMobile: a breakpoint query
  // string starts with "@media", which window.matchMedia reads as an
  // invalid query (never matching), while MUI's useMediaQuery strips
  // the prefix. Returning to the hub (no section named) also starts
  // at the top on a phone.
  useEffect(() => {
    if (!isCreator) {
      return;
    }
    if (isPhone) {
      if (addressSection) {
        setViewedSection(addressSection);
      }
      window.scrollTo(0, 0);
      return;
    }
    if (!addressSection) {
      return;
    }
    setViewedSection(addressSection);
    // Panels above the target load asynchronously (the editor, the
    // item lists), growing the page after the first scroll; scroll
    // again once they settle, unless the address moved on meanwhile
    // or the reader has already scrolled to another panel (the
    // scrollspy's mark moved off the address's section), which the
    // settled scroll must not yank back.
    const scrollToPanel = () =>
      document
        .getElementById(`playset-section-${addressSection}`)
        ?.scrollIntoView?.({ block: "start" });
    scrollToPanel();
    const frame = requestAnimationFrame(scrollToPanel);
    const settled = setTimeout(() => {
      if (viewedSectionRef.current !== addressSection) {
        return;
      }
      scrollToPanel();
    }, 600);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settled);
    };
  }, [addressSection, isCreator, isPhone]);

  // Desktop scrollspy: the entry for the panel in view is marked as
  // the page scrolls. Marking never writes the address; only choosing
  // an entry does. Two panels can sit in the band at once (a short
  // panel scrolled to the top still leaves the next panel's head in
  // the band), and the observer reports them together, so the mark
  // goes to the topmost panel in the band, recomputed from every
  // panel's place -- not to the last entry reported. A short panel
  // scrolled to the top may not reach the band at all (its head
  // lands below the panels' 16px scroll margin whenever the page
  // cannot scroll it fully there, #747), leaving the next panel's
  // head as the band's topmost; the first panel still showing at
  // the scrollport top (starting at or above the band, ending
  // below the viewport top) is the one in view then, so it wins
  // over the band.
  useEffect(() => {
    if (!isCreator || typeof IntersectionObserver === "undefined") {
      return;
    }
    const markInView = () => {
      const bandTop = window.innerHeight * 0.2;
      const bandBottom = window.innerHeight * 0.3;
      let topmost: { key: SectionKey; top: number } | undefined;
      let atTop: { key: SectionKey; top: number } | undefined;
      for (const section of SECTIONS) {
        const el = document.getElementById(
          `playset-section-${section.key}`
        );
        if (!el) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.top <= bandTop && rect.bottom > 16 && !atTop) {
          atTop = { key: section.key, top: rect.top };
        }
        if (
          rect.top < bandBottom &&
          rect.bottom > bandTop &&
          (!topmost || rect.top < topmost.top)
        ) {
          topmost = { key: section.key, top: rect.top };
        }
      }
      const marked = atTop ?? topmost;
      if (marked) {
        setViewedSection(marked.key);
      }
    };
    const observer = new IntersectionObserver(markInView, {
      rootMargin: "-20% 0px -70% 0px",
      threshold: 0,
    });
    for (const section of SECTIONS) {
      const el = document.getElementById(
        `playset-section-${section.key}`
      );
      if (el) {
        observer.observe(el);
      }
    }
    return () => observer.disconnect();
  }, [isCreator]);

  const introductionBlock = (
    <Box>
      <Typography variant={"h6"} component={"h2"}>
        Introduction
      </Typography>
      {isCreator ? (
        <MarkdownEditor
          label={"Introduction"}
          hideLabel
          content={introduction}
          onChange={(value) => setIntroduction(value)}
          onBlur={() => {
            if (introduction !== playset.introduction) {
              onUpdate({ introduction });
            }
          }}
        />
      ) : playset.introduction ? (
        <MarkdownRenderer markdown={playset.introduction} />
      ) : (
        <Typography variant={"body2"} color={"text.secondary"}>
          No introduction yet.
        </Typography>
      )}
    </Box>
  );

  if (!isCreator) {
    const panelSx = {
      bgcolor: "background.paper",
      border: 1,
      borderColor: "divider",
      borderRadius: 1,
      overflow: "clip" as const,
      minWidth: 0,
    };
    return (
      <Stack spacing={3}>
        <Box sx={panelSx}>
          <Box sx={{ px: 2, py: 2 }}>{introductionBlock}</Box>
        </Box>
        {playset.suggested_ruleset_id && (
          <Box sx={panelSx}>
            <PlaysetSectionTitleRow title={"Rules and filters"} />
            <Box sx={{ px: 2, py: 2 }}>
              <PlaysetSuggestedRuleset
                suggestedRulesetId={playset.suggested_ruleset_id}
                isCreator={false}
              />
            </Box>
          </Box>
        )}
      </Stack>
    );
  }

  const activeEntry = viewedSection ?? addressSection ?? "story";
  const countFor = (key: SectionKey) => counts[key];

  const panelButtonSx = {
    minHeight: 44,
    width: { xs: "100%", sm: "auto" },
  };
  return (
    <HidePlaysetItemHeaderActionsContext.Provider value={isEmptyAdventure}>
        {isEmptyAdventure && (
          <Box
            sx={{
              bgcolor: "background.paper",
              border: 1,
              borderColor: "divider",
              borderRadius: 1,
              p: 2,
              mb: 3,
            }}
          >
            <Typography variant={"body1"}>
              {
                "This adventure is empty. Add a person, a place, a lore entry or a table, or write the introduction."
              }
            </Typography>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1}
              sx={{ mt: 2, flexWrap: "wrap" }}
            >
              <Button
                variant={"contained"}
                startIcon={<AddIcon />}
                onClick={() => openAdd("npcs")}
                sx={panelButtonSx}
              >
                Add person
              </Button>
              <Button
                variant={"outlined"}
                startIcon={<AddIcon />}
                onClick={() => openAdd("locations")}
                sx={panelButtonSx}
              >
                Add place
              </Button>
              <Button
                variant={"outlined"}
                startIcon={<AddIcon />}
                onClick={() => openAdd("lore")}
                sx={panelButtonSx}
              >
                Add lore entry
              </Button>
              <Button
                variant={"outlined"}
                startIcon={<AddIcon />}
                onClick={() => openAdd("tables")}
                sx={panelButtonSx}
              >
                Add table
              </Button>
              <Button
                variant={"outlined"}
                onClick={() => chooseSection("story")}
                sx={panelButtonSx}
              >
                Write the introduction
              </Button>
            </Stack>
          </Box>
        )}
    <Box
      sx={{
        display: "flex",
        gap: 3,
        alignItems: "flex-start",
        minWidth: 0,
        flexDirection: { xs: "column", sm: "row" },
      }}
    >
      <Box
        component={"nav"}
        aria-label={"Adventure sections"}
        sx={{
          display: { xs: "none", sm: "block" },
          width: 240,
          flexShrink: 0,
          position: "sticky",
          top: 16,
          alignSelf: "flex-start",
          bgcolor: "background.paper",
          border: 1,
          borderColor: "divider",
          borderRadius: 1,
          p: 1,
        }}
      >
        <Stack spacing={0.5}>
          {SECTIONS.map((section) => {
            const active = activeEntry === section.key;
            const count = countFor(section.key);
            return (
              <Button
                key={section.key}
                variant={"text"}
                fullWidth
                aria-current={active ? "true" : undefined}
                onClick={() => chooseSection(section.key)}
                sx={{
                  justifyContent: "flex-start",
                  textTransform: "none",
                  color: active ? "text.primary" : "text.secondary",
                  bgcolor: active ? "action.selected" : undefined,
                  px: 2,
                }}
              >
                <Typography
                  variant={"body1"}
                  component={"span"}
                  sx={{ flexGrow: 1, textAlign: "left" }}
                >
                  {section.title}
                </Typography>{" "}
                {count !== undefined && (
                  <Typography
                    variant={"body2"}
                    component={"span"}
                    color={"text.secondary"}
                  >
                    {count}
                  </Typography>
                )}
              </Button>
            );
          })}
        </Stack>
      </Box>
      <Box sx={{ flex: 1, minWidth: 0, width: "100%" }}>
        <Box
          component={"nav"}
          aria-label={"Adventure section hub"}
          sx={{
            display: { xs: addressSection ? "none" : "block", sm: "none" },
            mb: 3,
          }}
        >
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 1.5,
            }}
          >
            {SECTIONS.map((section) => {
              const count = countFor(section.key);
              return (
                <Button
                  key={section.key}
                  variant={"outlined"}
                  onClick={() => chooseSection(section.key)}
                  sx={{
                    minHeight: 64,
                    justifyContent: "space-between",
                    textTransform: "none",
                    color: "text.primary",
                    borderColor: "divider",
                    bgcolor: "background.paper",
                    px: 2,
                  }}
                >
                  <Typography variant={"subtitle1"} component={"span"}>
                    {section.title}
                  </Typography>{" "}
                  {count !== undefined && (
                    <Typography
                      variant={"body2"}
                      component={"span"}
                      color={"text.secondary"}
                    >
                      {count}
                    </Typography>
                  )}
                </Button>
              );
            })}
          </Box>
        </Box>
        <Stack spacing={3}>
          <SectionPanel sectionKey={"story"} phoneActive={addressSection === "story"}>
            <PhoneBackBar title={"Story"} onBack={backToHub} />
            <PlaysetSectionTitleRow title={"Story"} />
            <Box sx={{ px: 2, py: 2 }}>{introductionBlock}</Box>
            <Divider />
            <PlaysetStory
              playsetId={playset.id}
              onCountChange={reportCount("story")}
            />
          </SectionPanel>
          <SectionPanel
            sectionKey={"threats"}
            phoneActive={addressSection === "threats"}
          >
            <PhoneBackBar title={"Threats"} onBack={backToHub} />
            <PlaysetThreats
              playsetId={playset.id}
              onCountChange={reportCount("threats")}
            />
          </SectionPanel>
          <SectionPanel sectionKey={"npcs"} phoneActive={addressSection === "npcs"}>
            <PhoneBackBar title={"NPCs"} onBack={backToHub} />
            <PlaysetNPCs
              playsetId={playset.id}
              onCountChange={reportCount("npcs")}
              addSignal={addSignals.npcs}
            />
          </SectionPanel>
          <SectionPanel
            sectionKey={"locations"}
            phoneActive={addressSection === "locations"}
          >
            <PhoneBackBar title={"Locations"} onBack={backToHub} />
            <PlaysetLocations
              playsetId={playset.id}
              onCountChange={reportCount("locations")}
              addSignal={addSignals.locations}
            />
          </SectionPanel>
          <SectionPanel sectionKey={"lore"} phoneActive={addressSection === "lore"}>
            <PhoneBackBar title={"Lore"} onBack={backToHub} />
            <PlaysetLore
              playsetId={playset.id}
              onCountChange={reportCount("lore")}
              addSignal={addSignals.lore}
            />
          </SectionPanel>
          <SectionPanel
            sectionKey={"tables"}
            phoneActive={addressSection === "tables"}
          >
            <PhoneBackBar title={"Random tables"} onBack={backToHub} />
            <PlaysetRandomTables
              playsetId={playset.id}
              onCountChange={reportCount("tables")}
              addSignal={addSignals.tables}
            />
          </SectionPanel>
          <SectionPanel
            sectionKey={"handouts"}
            phoneActive={addressSection === "handouts"}
          >
            <PhoneBackBar title={"Handouts"} onBack={backToHub} />
            <PlaysetHandouts
              playsetId={playset.id}
              onCountChange={reportCount("handouts")}
            />
          </SectionPanel>
          <SectionPanel
            sectionKey={"pictures"}
            phoneActive={addressSection === "pictures"}
          >
            <PhoneBackBar title={"Pictures"} onBack={backToHub} />
            <PlaysetPictures
              playsetId={playset.id}
              onCountChange={reportCount("pictures")}
            />
          </SectionPanel>
          <SectionPanel
            sectionKey={"books"}
            phoneActive={addressSection === "books"}
          >
            <PhoneBackBar title={"Source books"} onBack={backToHub} />
            <PlaysetSourceBooks
              playsetId={playset.id}
              onCountChange={reportCount("books")}
            />
          </SectionPanel>
          <SectionPanel sectionKey={"rules"} phoneActive={addressSection === "rules"}>
            <PhoneBackBar title={"Rules and filters"} onBack={backToHub} />
            <PlaysetSectionTitleRow title={"Rules and filters"} />
            <Box sx={{ px: 2, py: 2 }}>
              <Stack spacing={3}>
                <PlaysetSuggestedRuleset
                  suggestedRulesetId={playset.suggested_ruleset_id}
                  isCreator={true}
                  onSave={(suggestedRulesetId) =>
                    onUpdate({ suggestedRulesetId })
                  }
                />
                <PlaysetShareSwitch
                  shared={playset.shared}
                  isCreator={true}
                  onSave={(shared) => onUpdate({ shared })}
                />
                <PlaysetContentFilters
                  contentFilter={playset.content_filter}
                  suggestedRulesetId={playset.suggested_ruleset_id}
                  onSave={(contentFilter) => onUpdate({ contentFilter })}
                />
              </Stack>
            </Box>
          </SectionPanel>
        </Stack>
      </Box>
    </Box>
    </HidePlaysetItemHeaderActionsContext.Provider>
  );
}
