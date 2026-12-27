# One server; each campaign picks its own ruleset

Decided direction, being built in spec #247, not current behaviour: the app
will run as a single stack, and every campaign will choose its own ruleset
(Ironsworn, Starforged, Starforged with Sundered Isles, or one the owner built
from their own documents). The owner will run one server and start campaigns in
different systems side by side, the way a virtual tabletop does; standing up a
new instance per game system is the cost this decision removes. Nobody uses the
app yet, so merging the stacks moves no data.

## Considered options

- **One stack per game system** (ADR 0001's original consequence, and the
  site-wide rulesets from config files): each server runs one ruleset, and a
  second system means a second stack. Dropped: it forces a new instance for
  every concurrent game in a different system, which the owner won't run.
- **One ruleset per server, built in the app**: the fastest route to a first
  custom game, rejected for the same reason.

## Consequences

- Everything that loads rules will read them from the campaign, not the site:
  characters, moves, oracles, assets, the GM assistant's system prompt, and
  rulesets mounted from config files (which will become rulesets a campaign can
  pick, not the site's base).
- A character outside any campaign will need its own ruleset choice.
- Site-wide branding (Iron Fellowship versus Crew Link) will give way to the
  per-campaign themes that already exist.
