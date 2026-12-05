# Contributing

Any development help on this project is more than welcome!
New features should be developed in feature branches, and then will be merged into the `prod` branch to deploy to production.
We can work out the details whenever you create a pull request for your work!

## Development Setup

In order to work on this app, you will need to clone this repository and run it locally.
See [SETUP.md](./SETUP.md) for instructions on how to get everything running.

## Picking Up Tickets

Work is tracked in this fork's issues (Recoilx2/Iron-Fellowship_and_Crew-Link_pbp_edition). Agents get work from `python3 tools/agents/ticket.py next --role implementer` and claim it with `ticket.py claim <n>` (see `docs/agents/contract.md` for `next` and `docs/agents/issue-tracker.md` for claims); never pick up issues labelled `spec` or `wayfinder:*`.
Never file issues or PRs upstream (scottbenton/Iron-Fellowship_and_Crew-Link) and never sync from upstream: this fork stays off upstream by design (see ADR 0001). Port upstream changes by hand, if at all.
If you would like to work on something without a ticket, open an issue in this fork first so it can be triaged before you start.

## Game system in development vs deployed copies

Each deployed copy serves one game system, baked in at build time via the `GAME_SYSTEM` build arg (see `supabase/site/Dockerfile` and `supabase/.env.example`); there is no switching on a deployed site.
The settings "Switch System" control only works in local development (`npm run dev` on localhost with no `VITE_GAME_SYSTEM` configured) via a `game-system` local-storage override (see `src/hooks/useGameSystem.ts`, `src/functions/getGameSystem.ts`).

![Settings Icon Menu / Switch System](readme_assets/LocalDevSwitchSystems.png)

## Important Libraries

- [Zustand](https://docs.pmnd.rs/zustand/getting-started/introduction) - used for storing global state across the application. I use it as an intermediary between the database and individual components
- [Supabase](https://supabase.com/docs) (self-hosted, via Docker Compose) - Postgres with live updates, storage buckets and email magic-link sign-in. The site ships in the `site` container of the Compose template in `supabase/`
- [Material UI](https://mui.com/material-ui/getting-started/) - The component library that drives the styling in this project.
- [Datasworn](https://github.com/rsek/datasworn) - rsek's incredible work that has digitized the rules of Ironsworn games and allows for easy interactions between them.

## File Structure & Organization

This project has grown a lot further than I originally intended. Because of that, its a lot messier than I intended. However, I try to generally follow this structure in order to keep a little bit of the chaos contained.

### Data Flow

Our data is stored in Postgres and streamed live to the app. A transaction with the database is often not a one-time call, but instead keeps a subscription open in order to continually fetch the latest updates from the backend.

In order to organize the flow of data, we keep all of our interactions with the backend in the `api-calls` directory. Every function that we write that interacts with the database should go in here. The data layer is the only place that names backend tables, buckets and channels or imports backend libraries; stores, pages and components use app-owned types instead.

From there, we need to organize the data we receive (and the mutations we can call to update it) in a single spot. In order to do this, we write a zustand state slice `stores/*`. From within this slice, we handle organizing, grouping, and exposing actions to the rest of the UI.

Once our data is organized, we can begin to use it on the frontend. We often need to create and call a listener hook (ex: [useListenToNPCs](src/stores/world/currentWorld/npcs/useListenToNPCs.ts)) in order to get the data populated into zustand. From there, we can begin to consume data from the store, and dispatch actions back through the store in order populate our UI and update the database with changes.

### File Organization

Try your best to abide by the following "organization", but don't let it worry you! I certainly haven't perfectly followed it either! If I see anything too far off I'll throw up a comment on a pull request!

| Folder     | Purpose                                                                                                                                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| api-calls  | Handles organizing backend read & write operations                                                                                                                                                                                              |
| assets     | Stores static assets (like icons) that are used across the app                                                                                                                                                                                    |
| components | Stores components & hooks that are not specific to one page - generic components are kept under `components/shared`, while components that relate to a specific feature are under `components/features`                                           |
| config     | Exports configuration needed for third-party libraries                                                                                                                                                                                            |
| data       | Organizes and re-exports data from the datasworn library in a way that works well for our applications                                                                                                                                            |
| functions  | Helper functions that aren't react-specific should go here                                                                                                                                                                                        |
| hooks      | Custom react hooks should go here. If the hook deals with logic that is specific to a certain component or a certain part of the application, it might be better suited to be stored with that component. Use your best judgement!                |
| lib        | Similar to config, contains a few functions needed for third-party libraries                                                                                                                                                                      |
| pages      | Each page in our apps has a component here. If that page contains components that are only needed for that page, those should be contained here as well. If the component is needed across pages, the `components` folder should be used instead. |
| providers  | A few React context providers. ThemeProvider houses the theme variables for the application                                                                                                                                                       |
| stores     | Configuration for zustand. Contains the main global data store for this application                                                                                                                                                               |
| types      | Typescript typings for different features & database objects                                                                                                                                                                                      |

## Getting Help

Open an issue in this fork's tracker for help or questions about a ticket. Do not contact the upstream maintainer (no Discord, no upstream issues): this fork is maintained separately.
