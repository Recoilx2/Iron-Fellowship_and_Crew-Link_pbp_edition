import { useEffect, useState } from "react";
import { Alert, Box, Stack, Typography } from "@mui/material";
import {
  ProposalCardActions,
  ProposalCardField,
  ProposalCardProblem,
  ProposalCardShell,
  type ProposalCardState,
} from "./ProposalCardShell";
import { dataswornPackageProblem } from "data/mountedRulesets";
import {
  applyChange,
  type RulesetChange,
  type RulesetChangeKind,
  type RulesetChangeOperation,
  type RulesetContent,
  type RulesetSettings,
} from "../../../../supabase/functions/shared/rulesetChanges";
import { formatRangeText } from "../../../../supabase/functions/shared/playsetProposals";
import { asRecord } from "./asRecord";
import { KIND_LABELS } from "./changeKindLabels";
import { formatValue, textOf } from "./previewText";
import {
  getRulesetUsage,
  type RulesetUsage,
} from "api-calls/rulesets/getRulesetUsage";
import {
  assetHolderSentences,
  isUsed,
  namesInWords,
  usageSentences,
} from "functions/usageInWords";
import { withReference } from "components/shared/Conversation/conversationFailure";
import { toBuilderFailure } from "./builderFailure";

/**
 * The preview card for one builder proposal (#329): given the proposed
 * change plus the ruleset's current content and settings, it computes
 * the change's result with the change module — the browser's Datasworn
 * validator supplying the schema check, as the module expects — and
 * renders what the change does to the Datasworn object it targets.
 *
 * A proposal whose result fails that check, and a proposal the server
 * already marked invalid, render as error cards naming the problem,
 * with no Apply. The card itself writes nothing: Apply and Dismiss are
 * the host's callbacks (#321 wires them to the apply function and the
 * saved proposal state).
 */
export interface ProposalCardProps {
  /**
   * The proposed change. A pending proposal's saved change is a
   * `RulesetChange`; an invalid one's is whatever the model's tool call
   * carried, so this stays `unknown` and the card refuses what it
   * cannot read rather than throwing.
   */
  change: unknown;
  /**
   * What the change replaced, recorded beside the change when the
   * proposal was applied (#593). A re-rendered applied card falls
   * back to it when recomputing the change against the current
   * content refuses — an applied remove's object is already gone —
   * so the card still previews what it removed.
   */
  before?: unknown;
  /** The ruleset's current content the change is computed against. */
  content: RulesetContent;
  /** The ruleset's current settings, beside the content. */
  settings?: RulesetSettings | null;
  /**
   * The ruleset this proposal belongs to (#741). Given on a pending
   * remove of an asset, move or oracle table, the card reads where
   * the item is used through the usage function and shows it before
   * Apply; without it the card shows no usage list.
   */
  rulesetId?: string;
  state: ProposalCardState;
  onApply?: () => void;
  onDismiss?: () => void;
}

type Rec = Record<string, unknown>;

function isKind(value: unknown): value is RulesetChangeKind {
  return (
    value === "move" ||
    value === "oracle-table" ||
    value === "asset" ||
    value === "stat" ||
    value === "meter" ||
    value === "setting"
  );
}

function isOperation(value: unknown): value is RulesetChangeOperation {
  return value === "add" || value === "edit" || value === "remove";
}

/** One card's usage read (#741), keyed by what it was read for. */
interface UsageRead {
  key: string;
  status: "loading" | "ready" | "failed";
  usage?: RulesetUsage;
  failure?: string;
}

interface ParsedChange {
  kind?: RulesetChangeKind;
  operation?: RulesetChangeOperation;
  targetId?: string;
  object?: Rec;
  /** A setting change's proposed value (absent on a setting remove). */
  value?: unknown;
  hasValue: boolean;
}

function parseChange(change: unknown): ParsedChange {
  const record = asRecord(change);
  return {
    kind: isKind(record?.kind) ? record.kind : undefined,
    operation: isOperation(record?.operation)
      ? record.operation
      : undefined,
    targetId: textOf(record?.targetId),
    object: asRecord(record?.object),
    value: record?.value,
    hasValue: record
      ? Object.prototype.hasOwnProperty.call(record, "value")
      : false,
  };
}

/** The name a preview leads with: the object's own, else what it targets. */
function objectName(
  kind: RulesetChangeKind | undefined,
  object: Rec | undefined,
  targetId: string | undefined,
): string {
  if (kind === "stat" || kind === "meter") {
    return textOf(object?.label) ?? targetId ?? KIND_LABELS[kind];
  }
  if (kind && kind !== "setting") {
    return textOf(object?.name) ?? targetId ?? KIND_LABELS[kind];
  }
  return targetId ?? "Proposal";
}

/** One Datasworn object's readable preview, by change kind. */
function ObjectPreview(props: {
  kind: RulesetChangeKind | undefined;
  object: Rec | undefined;
}) {
  const { kind, object } = props;
  if (!object) return null;
  if (kind === "oracle-table") {
    const rows = Array.isArray(object.rows) ? object.rows : [];
    return (
      <Stack spacing={0.75}>
        {textOf(object.name) && (
          <Typography variant={"subtitle2"}>{textOf(object.name)}</Typography>
        )}
        {textOf(object.dice) && (
          <ProposalCardField label={"Dice"}>{textOf(object.dice)}</ProposalCardField>
        )}
        {rows.map((rowValue, index) => {
          const row = asRecord(rowValue);
          if (!row) return null;
          const roll = asRecord(row.roll);
          const range =
            typeof roll?.min === "number" && typeof roll?.max === "number"
              ? formatRangeText(roll.min, roll.max)
              : undefined;
          const parts = [textOf(row.text), textOf(row.text2), textOf(row.text3)]
            .filter((part): part is string => part !== undefined);
          return parts.length > 0 || range ? (
            <Typography
              key={index}
              variant={"body2"}
              sx={{ whiteSpace: "pre-wrap" }}
            >
              {range ? `${range}: ` : ""}
              {parts.join(" — ")}
            </Typography>
          ) : null;
        })}
      </Stack>
    );
  }
  if (kind === "asset") {
    const abilities = Array.isArray(object.abilities)
      ? object.abilities
      : [];
    return (
      <Stack spacing={0.75}>
        {textOf(object.name) && (
          <Typography variant={"subtitle2"}>{textOf(object.name)}</Typography>
        )}
        {abilities.map((abilityValue, index) => {
          const ability = asRecord(abilityValue);
          const name = textOf(ability?.name);
          const text = ability ? textOf(ability.text) : textOf(abilityValue);
          return name || text ? (
            <Box key={index}>
              {name && (
                <Typography variant={"subtitle2"}>{name}</Typography>
              )}
              {text && (
                <Typography variant={"body2"} sx={{ whiteSpace: "pre-wrap" }}>
                  {text}
                </Typography>
              )}
            </Box>
          ) : null;
        })}
      </Stack>
    );
  }
  if (kind === "stat") {
    return (
      <Stack spacing={0.75}>
        {textOf(object.label) && (
          <Typography variant={"subtitle2"}>
            {textOf(object.label)}
          </Typography>
        )}
        {textOf(object.description) && (
          <Typography variant={"body2"} sx={{ whiteSpace: "pre-wrap" }}>
            {textOf(object.description)}
          </Typography>
        )}
      </Stack>
    );
  }
  if (kind === "meter") {
    const range =
      typeof object.min === "number" && typeof object.max === "number"
        ? formatRangeText(object.min, object.max)
        : undefined;
    return (
      <Stack spacing={0.75}>
        {textOf(object.label) && (
          <Typography variant={"subtitle2"}>
            {textOf(object.label)}
          </Typography>
        )}
        {textOf(object.description) && (
          <Typography variant={"body2"} sx={{ whiteSpace: "pre-wrap" }}>
            {textOf(object.description)}
          </Typography>
        )}
        {range && <ProposalCardField label={"Range"}>{range}</ProposalCardField>}
      </Stack>
    );
  }
  if (kind === "move") {
    const trigger = asRecord(object.trigger);
    const conditions = Array.isArray(trigger?.conditions)
      ? trigger.conditions
      : [];
    const outcomes = asRecord(object.outcomes);
    const outcomeFields: Array<[string, string]> = [
      ["strong_hit", "Strong hit"],
      ["weak_hit", "Weak hit"],
      ["miss", "Miss"],
    ];
    return (
      <Stack spacing={0.75}>
        {textOf(object.name) && (
          <Typography variant={"subtitle2"}>{textOf(object.name)}</Typography>
        )}
        {textOf(object.text) && (
          <Typography variant={"body2"} sx={{ whiteSpace: "pre-wrap" }}>
            {textOf(object.text)}
          </Typography>
        )}
        {textOf(trigger?.text) && (
          <ProposalCardField label={"Trigger"}>{textOf(trigger?.text)}</ProposalCardField>
        )}
        {conditions.map((condition, index) => {
          const text = textOf(asRecord(condition)?.text);
          return text ? (
            <Typography
              key={index}
              variant={"body2"}
              sx={{ whiteSpace: "pre-wrap" }}
            >
              {text}
            </Typography>
          ) : null;
        })}
        {outcomeFields.map(([key, label]) => {
          const text = textOf(asRecord(outcomes?.[key])?.text);
          return text ? (
            <ProposalCardField key={key} label={label}>
              {text}
            </ProposalCardField>
          ) : null;
        })}
      </Stack>
    );
  }
  return null;
}

export function ProposalCard(props: ProposalCardProps) {
  const {
    change,
    before: recordedBefore,
    content,
    settings,
    rulesetId,
    state,
    onApply,
    onDismiss,
  } = props;
  const parsed = parseChange(change);
  const kindLabel = parsed.kind ? KIND_LABELS[parsed.kind] : "Proposal";
  const eyebrow =
    parsed.operation && parsed.kind
      ? `${parsed.operation} ${kindLabel}`
      : "Builder proposal";

  // A pending remove of an asset, move or oracle table reads where
  // the item is used before Apply (#741): an asset's holders through
  // the usage function, a move's or table's campaigns and characters
  // on the ruleset. The card keeps only this screen state; applying
  // still goes through the ruleset change module, which checks the
  // holders again -- so a failed read leaves Apply available.
  const needsUsage =
    state.status === "pending" &&
    parsed.operation === "remove" &&
    (parsed.kind === "asset" ||
      parsed.kind === "move" ||
      parsed.kind === "oracle-table") &&
    rulesetId !== undefined &&
    rulesetId !== "" &&
    parsed.targetId !== undefined;
  const usageKey = needsUsage
    ? `${rulesetId} ${parsed.kind} ${parsed.targetId ?? ""}`
    : null;
  const [usageRead, setUsageRead] = useState<UsageRead | null>(null);
  const activeUsage: UsageRead | null =
    usageKey === null
      ? null
      : usageRead?.key === usageKey
        ? usageRead
        : { key: usageKey, status: "loading" };

  useEffect(() => {
    if (usageKey === null || !rulesetId) {
      return;
    }
    let cancelled = false;
    const read = getRulesetUsage(
      parsed.kind === "asset" && parsed.targetId
        ? { rulesetId, assetId: parsed.targetId }
        : { rulesetId }
    );
    read.then(
      (usage) => {
        if (!cancelled) {
          setUsageRead({ key: usageKey, status: "ready", usage });
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          const failure = toBuilderFailure(error);
          setUsageRead({
            key: usageKey,
            status: "failed",
            failure: withReference(failure.message, failure.ref),
          });
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [usageKey, rulesetId, parsed.kind, parsed.targetId]);

  // A server-marked invalid proposal is never computed: its saved
  // change may not even be a change, and the problem is already named.
  if (state.status === "invalid") {
    return (
      <ProposalCardShell eyebrow={eyebrow} state={state}>
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {state.problem?.trim()
            ? state.problem
            : "The builder's check refused this proposal."}
        </Alert>
      </ProposalCardShell>
    );
  }

  const result = applyChange(
    { content, settings: settings ?? {} },
    change as RulesetChange,
    (changed) => dataswornPackageProblem(changed)
  );

  // A pending proposal whose result fails the Datasworn check (or no
  // longer applies to the current content) shows the first problem and
  // cannot be applied; it can still be dismissed.
  if ("refused" in result && state.status === "pending") {
    return (
      <ProposalCardShell eyebrow={eyebrow} state={state}>
        <>
          <Alert severity={"error"} sx={{ mt: 1 }}>
            {result.refused}
          </Alert>
          {state.problem?.trim() && state.problem !== result.refused && (
            <Alert severity={"error"} sx={{ mt: 1 }}>
              {state.problem}
            </Alert>
          )}
          <ProposalCardActions state={state} onDismiss={onDismiss} />
        </>
      </ProposalCardShell>
    );
  }

  // Applied and dismissed cards preview from the computed result when
  // it still computes; otherwise (an applied add is already there, an
  // applied remove already gone) from the change itself — and, for
  // what the change replaced, from the before recorded when it was
  // applied (#593).
  let before: unknown = null;
  let after: unknown = null;
  if (!("refused" in result)) {
    before = result.before;
    after = result.after;
  } else if (parsed.kind === "setting") {
    before =
      recordedBefore ??
      (parsed.targetId ? (settings?.[parsed.targetId] ?? null) : null);
    after = parsed.hasValue ? parsed.value : null;
  } else {
    before = recordedBefore ?? null;
    after = parsed.object ?? null;
  }

  const beforeObject = asRecord(before);
  const afterObject = asRecord(after);

  // The usage paragraph (#741), one short paragraph above the action
  // row: who holds a removed asset (and that applying retires it),
  // or the campaigns and characters a removed move or table leaves.
  // Empty when nothing is used, and on every card that is not a
  // pending remove.
  let usageText: string | null = null;
  let usageFailed = false;
  if (activeUsage?.status === "loading") {
    usageText = "Checking where this is used…";
  } else if (activeUsage?.status === "failed") {
    usageText = activeUsage.failure ?? null;
    usageFailed = true;
  } else if (activeUsage?.status === "ready" && activeUsage.usage) {
    const usage = activeUsage.usage;
    const itemName = objectName(
      parsed.kind,
      beforeObject ?? afterObject,
      parsed.targetId
    );
    if (parsed.kind === "asset") {
      const holders = usage.asset;
      if (holders && isUsed(holders)) {
        const holderNames = [
          ...holders.campaigns.named.map((row) => row.name),
          ...holders.characters.named.map((row) => row.name),
        ];
        const holderOthers = holders.campaigns.others + holders.characters.others;
        const holderWords = namesInWords(holderNames, holderOthers, "holder");
        if (holderWords) {
          const holderCount = holderNames.length + holderOthers;
          usageText =
            `${assetHolderSentences(holders, itemName).join(" ")} ` +
            `${holderWords} ${holderCount === 1 ? "keeps" : "keep"} ` +
            `${itemName}; no one else can pick it. ` +
            `Applying this retires ${itemName}.`;
        }
      }
    } else if (isUsed(usage)) {
      usageText =
        `${usageSentences(usage).join(" ")} ` +
        `${itemName} leaves their games. Past rolls keep their text.`;
    }
  }

  const showCurrent = parsed.operation !== "add";
  const showProposed = parsed.operation !== "remove";

  const previewColumn = (
    heading: string,
    value: unknown,
    object: Rec | undefined,
  ) => (
    <Box sx={{ flex: "1 1 200px", minWidth: 0 }}>
      <Typography variant={"subtitle2"}>{heading}</Typography>
      {parsed.kind === "setting" ? (
        <Typography
          variant={"body2"}
          sx={{ whiteSpace: "pre-wrap", mt: 0.5 }}
        >
          {formatValue(value)}
        </Typography>
      ) : (
        <Box sx={{ mt: 0.5 }}>
          <ObjectPreview kind={parsed.kind} object={object} />
        </Box>
      )}
    </Box>
  );

  return (
    <ProposalCardShell eyebrow={eyebrow} state={state}>
      <>
        <Typography variant={"subtitle1"} sx={{ mt: 0.5 }}>
          {objectName(parsed.kind, afterObject ?? beforeObject, parsed.targetId)}
        </Typography>
        <ProposalCardProblem state={state} />
        <Stack
          direction={"row"}
          spacing={2}
          sx={{ flexWrap: "wrap", mt: 0.5 }}
        >
          {showCurrent &&
            previewColumn(
              `Current ${kindLabel.toLowerCase()}`,
              before,
              beforeObject,
            )}
          {showProposed &&
            previewColumn(
              `Proposed ${kindLabel.toLowerCase()}`,
              after,
              afterObject,
            )}
        </Stack>
        {usageText && (
          <Typography
            variant={"body2"}
            color={usageFailed ? "error" : undefined}
            sx={{ mt: 1 }}
          >
            {usageText}
          </Typography>
        )}
        <ProposalCardActions
          state={state}
          onApply={onApply}
          onDismiss={onDismiss}
          applyBlocked={activeUsage?.status === "loading"}
        />
      </>
    </ProposalCardShell>
  );
}
