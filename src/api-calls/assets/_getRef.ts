import type {
  PostgresChangePayload,
  RowChange,
} from "api-calls/realtime/listenToRows";
import { DocumentUpdate } from "api-calls/helpers.type";
import { applyDocumentUpdate } from "api-calls/applyDocumentUpdate";
import { AssetDocument } from "api-calls/assets/_asset.type";

// ---------------------------------------------------------------------------
// Supabase (character scope). Character assets belong to one person: the
// owner changes them, and the owner plus members of the character's
// campaign read them. They stream as plain row changes.
// ---------------------------------------------------------------------------

export const CHARACTER_ASSETS_TABLE = "character_assets";

export interface CharacterAssetRow {
  id: string;
  character_id: string;
  datasworn_id: string;
  enabled_abilities: Record<string, boolean>;
  option_values: Record<string, string>;
  control_values: Record<string, boolean | string | number>;
  sort_order: number;
  /** Advanced out of (#1389); rows from before the column read false. */
  completed?: boolean;
  created_at: string;
  updated_at: string;
}

export function constructCharacterAssetsChannelName(
  characterId: string
): string {
  return `character-assets:${characterId}`;
}

export function constructCharacterAssetsFilter(characterId: string): string {
  return `character_id=eq.${characterId}`;
}

export function characterAssetRowToDocument(
  row: CharacterAssetRow
): AssetDocument {
  const document: AssetDocument = {
    id: row.datasworn_id,
    enabledAbilities: row.enabled_abilities ?? {},
    order: row.sort_order,
  };
  if (row.option_values && Object.keys(row.option_values).length > 0) {
    document.optionValues = row.option_values;
  }
  if (row.control_values && Object.keys(row.control_values).length > 0) {
    document.controlValues = row.control_values;
  }
  if (row.completed) {
    document.completed = true;
  }
  return document;
}

export function characterAssetDocumentToColumns(
  characterId: string,
  asset: AssetDocument
): Record<string, unknown> {
  return {
    character_id: characterId,
    datasworn_id: asset.id,
    enabled_abilities: asset.enabledAbilities ?? {},
    option_values: asset.optionValues ?? {},
    control_values: asset.controlValues ?? {},
    sort_order: asset.order,
  };
}

const characterAssetFieldToColumn: Record<string, string> = {
  id: "datasworn_id",
  enabledAbilities: "enabled_abilities",
  optionValues: "option_values",
  controlValues: "control_values",
  order: "sort_order",
};

export function characterAssetUpdateToColumns(
  row: CharacterAssetRow,
  asset: DocumentUpdate<AssetDocument>
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: row.datasworn_id,
    enabledAbilities: row.enabled_abilities,
    optionValues: row.option_values,
    controlValues: row.control_values,
    order: row.sort_order,
  };
  const merged = applyDocumentUpdate(
    base,
    asset as Record<string, unknown>
  );
  const touched = new Set(
    Object.keys(asset as Record<string, unknown>).map((path) =>
      path.split(".")[0]
    )
  );
  const columns: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(characterAssetFieldToColumn)) {
    if (touched.has(field)) {
      columns[column] = merged[field] ?? {};
    }
  }
  return columns;
}

export function characterAssetPayloadToChange(
  payload: PostgresChangePayload<CharacterAssetRow>
): RowChange<CharacterAssetRow> | null {
  if (payload.eventType === "DELETE") {
    const old = payload.old as Partial<CharacterAssetRow>;
    return typeof old.id === "string"
      ? { kind: "remove", key: old.id }
      : null;
  }
  const row = payload.new as Partial<CharacterAssetRow>;
  return row && typeof row.id === "string"
    ? { kind: "upsert", row: row as CharacterAssetRow }
    : null;
}

// ---------------------------------------------------------------------------
// Supabase (campaign scope). Campaign assets belong to every member of the
// campaign: members read them, members change them, outsiders see nothing.
// They stream on the campaign's private assets topic.
// ---------------------------------------------------------------------------

export const CAMPAIGN_ASSETS_TABLE = "campaign_assets";

export interface CampaignAssetRow {
  id: string;
  campaign_id: string;
  datasworn_id: string;
  enabled_abilities: Record<string, boolean>;
  option_values: Record<string, string>;
  control_values: Record<string, boolean | string | number>;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export function constructCampaignAssetsChannelName(
  campaignId: string
): string {
  return `campaign:${campaignId}:assets`;
}

export function constructCampaignAssetsFilter(campaignId: string): string {
  return `campaign_id=eq.${campaignId}`;
}

export function campaignAssetRowToDocument(
  row: CampaignAssetRow
): AssetDocument {
  const document: AssetDocument = {
    id: row.datasworn_id,
    enabledAbilities: row.enabled_abilities ?? {},
    order: row.sort_order,
  };
  if (row.option_values && Object.keys(row.option_values).length > 0) {
    document.optionValues = row.option_values;
  }
  if (row.control_values && Object.keys(row.control_values).length > 0) {
    document.controlValues = row.control_values;
  }
  return document;
}

export function campaignAssetDocumentToColumns(
  campaignId: string,
  asset: AssetDocument
): Record<string, unknown> {
  return {
    campaign_id: campaignId,
    datasworn_id: asset.id,
    enabled_abilities: asset.enabledAbilities ?? {},
    option_values: asset.optionValues ?? {},
    control_values: asset.controlValues ?? {},
    sort_order: asset.order,
  };
}

const campaignAssetFieldToColumn: Record<string, string> = {
  id: "datasworn_id",
  enabledAbilities: "enabled_abilities",
  optionValues: "option_values",
  controlValues: "control_values",
  order: "sort_order",
};

export function campaignAssetUpdateToColumns(
  row: CampaignAssetRow,
  asset: DocumentUpdate<AssetDocument>
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: row.datasworn_id,
    enabledAbilities: row.enabled_abilities,
    optionValues: row.option_values,
    controlValues: row.control_values,
    order: row.sort_order,
  };
  const merged = applyDocumentUpdate(
    base,
    asset as Record<string, unknown>
  );
  const touched = new Set(
    Object.keys(asset as Record<string, unknown>).map((path) =>
      path.split(".")[0]
    )
  );
  const columns: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(campaignAssetFieldToColumn)) {
    if (touched.has(field)) {
      columns[column] = merged[field] ?? {};
    }
  }
  return columns;
}

export function campaignAssetPayloadToChange(
  payload: PostgresChangePayload<CampaignAssetRow>
): RowChange<CampaignAssetRow> | null {
  if (payload.eventType === "DELETE") {
    const old = payload.old as Partial<CampaignAssetRow>;
    return typeof old.id === "string"
      ? { kind: "remove", key: old.id }
      : null;
  }
  const row = payload.new as Partial<CampaignAssetRow>;
  return row && typeof row.id === "string"
    ? { kind: "upsert", row: row as CampaignAssetRow }
    : null;
}
