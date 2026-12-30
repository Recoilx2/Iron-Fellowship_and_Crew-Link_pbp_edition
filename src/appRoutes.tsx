import { Layout } from "components/shared/Layout";
import { getUser } from "api-calls/auth/getUser";
import { BASE_ROUTES, basePaths } from "routes";

import { Route, redirect } from "react-router-dom";
import { ErrorRoute } from "components/shared/ErrorRoute";
import { CHARACTER_ROUTES, characterPaths } from "pages/Character/routes";
import {
  CAMPAIGN_ROUTES,
  campaignPaths,
  constructCampaignSheetPath,
} from "pages/Campaign/routes";
import { WORLD_ROUTES, worldPaths } from "pages/World/routes";
import { HeadProvider } from "providers/HeadProvider";
import { HOMEBREW_ROUTES, homebrewPaths } from "pages/Homebrew/routes";
import { RULESET_ROUTES, rulesetPaths } from "pages/Rulesets/routes";
import {
  LEGACY_PLAYSETS_PATH,
  PLAYSET_ROUTES,
  playsetPaths,
} from "pages/Playsets/routes";
import { LegacyPlaysetForward } from "pages/Playsets/LegacyPlaysetForward";

/**
 * The app's route table, in its own module so a route test mounts the
 * same table in a memory router (#729): /homebrew forwards to /rulesets
 * while the expansion editor and editor-invite addresses keep opening
 * their pages.
 */
export const appRoutes = (
  <>
    <Route
      path={"/"}
      element={
        <HeadProvider>
          <Layout />
        </HeadProvider>
      }
      errorElement={<ErrorRoute />}
      loader={async () => {
        // Wait for user to load in before displaying anything.
        // Actual logic for redirecting user based on authentication is present in Layout.tsx
        await getUser();
        return null;
      }}
      shouldRevalidate={() => false}
    >
      <Route index lazy={() => import("pages/Home")} />
      {/* Authenticated Pages */}
      <Route>
        <Route path={basePaths[BASE_ROUTES.CHARACTER]}>
          <Route
            index
            lazy={() => import("pages/Character/CharacterSelectPage")}
          />
          <Route
            path={characterPaths[CHARACTER_ROUTES.CREATE]}
            lazy={() => import("pages/Character/CharacterCreatePage")}
          />
          <Route
            path={characterPaths[CHARACTER_ROUTES.SHEET]}
            lazy={() => import("pages/Character/CharacterSheetPage")}
          />
        </Route>
        <Route path={basePaths[BASE_ROUTES.CAMPAIGN]}>
          <Route
            index
            lazy={() => import("pages/Campaign/CampaignSelectPage")}
          />
          <Route
            path={campaignPaths[CAMPAIGN_ROUTES.NEW]}
            lazy={() => import("pages/Campaign/NewCampaignPage")}
          />
          <Route
            path={campaignPaths[CAMPAIGN_ROUTES.SHEET]}
            lazy={() => import("pages/Campaign/CampaignPage")}
          />
          <Route
            path={campaignPaths[CAMPAIGN_ROUTES.GM_SCREEN]}
            loader={({ params }) => {
              const campaignId = params.campaignId ?? "";
              return redirect(
                constructCampaignSheetPath(campaignId, CAMPAIGN_ROUTES.SHEET)
              );
            }}
          />
          <Route
            path={campaignPaths[CAMPAIGN_ROUTES.JOIN]}
            lazy={() => import("pages/Campaign/CampaignJoinPage")}
          />
        </Route>
        <Route path={basePaths[BASE_ROUTES.WORLD]}>
          <Route index lazy={() => import("pages/World/WorldSelectPage")} />
          <Route
            path={worldPaths[WORLD_ROUTES.SHEET]}
            lazy={() => import("pages/World/WorldSheetPage")}
          />
        </Route>
        <Route path={basePaths[BASE_ROUTES.HOMEBREW]}>
          {/*
            The homebrew list page is retired (#729): its address forwards
            to the Rulesets page, whose Expansions panel lists the same
            collections. The expansion editor and editor-invite addresses
            keep working unchanged.
          */}
          <Route
            index
            loader={() => redirect(basePaths[BASE_ROUTES.RULESETS])}
          />
          <Route
            path={homebrewPaths[HOMEBREW_ROUTES.EDITOR]}
            lazy={() => import("pages/Homebrew/HomebrewEditorPage")}
          />
          <Route
            path={homebrewPaths[HOMEBREW_ROUTES.EDITOR_JOIN]}
            lazy={() => import("pages/Homebrew/HomebrewEditorInvitationPage")}
          />
        </Route>
        <Route
          path={basePaths[BASE_ROUTES.RULES]}
          lazy={() => import("pages/Rules/RulesPage")}
        />
        <Route path={basePaths[BASE_ROUTES.PLAYSETS]}>
          <Route
            index
            lazy={() => import("pages/Playsets/PlaysetsPage")}
          />
          <Route
            path={playsetPaths[PLAYSET_ROUTES.PAGE]}
            lazy={() => import("pages/Playsets/PlaysetPage")}
          />
          <Route
            path={playsetPaths[PLAYSET_ROUTES.BUILDER]}
            lazy={() => import("pages/Playsets/PlaysetBuilderPage")}
          />
        </Route>
        {/* Old adventure addresses (#730) forward to /adventures. */}
        <Route path={LEGACY_PLAYSETS_PATH}>
          <Route index element={<LegacyPlaysetForward />} />
          <Route path="*" element={<LegacyPlaysetForward />} />
        </Route>
        <Route path={basePaths[BASE_ROUTES.RULESETS]}>
          <Route
            index
            lazy={() => import("pages/Rulesets/RulesetsPage")}
          />
          <Route
            path={rulesetPaths[RULESET_ROUTES.PAGE]}
            lazy={() => import("pages/Rulesets/RulesetPage")}
          />
          <Route
            path={rulesetPaths[RULESET_ROUTES.BUILDER]}
            lazy={() => import("pages/Rulesets/RulesetBuilderPage")}
          />
        </Route>
      </Route>
      {/* Unauthenticated Pages */}
      <Route>
        {/*
          Magic email links are the sign-in flow, sent through the
          deployment's mail server (see supabase/.env.example SMTP_*).
          The link returns to this site, where the session is picked up
          automatically; it must be opened in the same browser.
        */}
        <Route
          path={basePaths[BASE_ROUTES.LOGIN]}
          lazy={() => import("pages/Authentication/LoginPage")}
        />
        <Route
          path={basePaths[BASE_ROUTES.SIGNUP]}
          lazy={() => import("pages/Authentication/SignupPage")}
        />
      </Route>
    </Route>
    <Route
      path={
        basePaths[BASE_ROUTES.CHARACTER] +
        "/" +
        characterPaths[CHARACTER_ROUTES.CARD]
      }
      lazy={() => import("pages/Character/CharacterCardPage")}
    />
  </>
);
