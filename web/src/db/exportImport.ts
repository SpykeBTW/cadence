import type { SyncEntityType } from '../domain/types';
import {
  type ExportEnvelopeDto,
  fromExportLogEntryDto,
  fromTagCategoryDto,
  fromTagDto,
  fromTrackerConfigDto,
  toLogEntryDto,
  toTagCategoryDto,
  toTagDto,
  toTrackerConfigDto,
} from './mappers';
import { DEFAULT_TRACKER_CONFIG_ID } from './repository';
import { type CadenceDB, db as defaultDb } from './schema';

export type ImportMode = 'merge' | 'replace';

export interface ImportSummary {
  mode: ImportMode;
  configImported: boolean;
  categoriesImported: number;
  tagsImported: number;
  entriesImported: number;
  skippedOlder: number;
}

export const SUPPORTED_EXPORT_SCHEMA_VERSION = 2;

/**
 * Exports all synced rows INCLUDING soft-delete tombstones inside a versioned
 * OpenAPI-aligned ExportEnvelope (Spec §2.6).
 */
export async function exportDatabaseToEnvelope(
  database: CadenceDB = defaultDb,
): Promise<ExportEnvelopeDto> {
  const [config, tagCategories, tags, logEntries] = await Promise.all([
    database.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID),
    database.tagCategories.toArray(),
    database.tags.toArray(),
    database.logEntries.toArray(),
  ]);

  return {
    schema_version: SUPPORTED_EXPORT_SCHEMA_VERSION,
    exported_at: Date.now(),
    data: {
      tracker_config: config ? toTrackerConfigDto(config) : null,
      tag_categories: tagCategories.map(toTagCategoryDto),
      tags: tags.map(toTagDto),
      log_entries: logEntries.map(toLogEntryDto),
    },
  };
}

export function validateExportEnvelope(raw: unknown): ExportEnvelopeDto {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Backup file must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema_version !== 1 && obj.schema_version !== SUPPORTED_EXPORT_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported backup schema_version: ${String(obj.schema_version)}. Expected 1 or ${SUPPORTED_EXPORT_SCHEMA_VERSION}.`,
    );
  }
  if (!obj.data || typeof obj.data !== 'object') {
    throw new Error('Backup file is missing the "data" payload.');
  }
  const data = obj.data as Record<string, unknown>;
  if (
    data.tracker_config !== undefined &&
    data.tracker_config !== null &&
    typeof data.tracker_config !== 'object'
  ) {
    throw new Error('Backup field "data.tracker_config" must be an object or null.');
  }
  for (const key of ['tag_categories', 'tags', 'log_entries']) {
    if (data[key] !== undefined && !Array.isArray(data[key])) {
      throw new Error(`Backup field "data.${key}" must be an array.`);
    }
  }
  return raw as ExportEnvelopeDto;
}

/**
 * Imports a validated ExportEnvelope using either:
 * - `merge`: LWW per UUIDv7 / singleton config (accepts incoming if missing or incoming.client_updated_at >= local.clientUpdatedAt)
 * - `replace`: clears synced tables and loads backup snapshot, resetting `meta.lastServerSeq` to 0
 *
 * All winning/imported records are enqueued into `outbox` so restored data syncs to the server.
 */
export async function importDatabaseFromEnvelope(
  raw: unknown,
  mode: ImportMode,
  database: CadenceDB = defaultDb,
): Promise<ImportSummary> {
  const envelope = validateExportEnvelope(raw);
  const incomingConfig = envelope.data.tracker_config
    ? fromTrackerConfigDto(envelope.data.tracker_config)
    : null;
  const incomingCategories = (envelope.data.tag_categories ?? []).map(fromTagCategoryDto);
  const incomingTags = (envelope.data.tags ?? []).map(fromTagDto);
  const incomingEntries = (
    (envelope.data.log_entries ?? []) as unknown as Record<string, unknown>[]
  ).map(fromExportLogEntryDto);

  const summary: ImportSummary = {
    mode,
    configImported: false,
    categoriesImported: 0,
    tagsImported: 0,
    entriesImported: 0,
    skippedOlder: 0,
  };

  const enqueue = async (entityType: SyncEntityType, entityId: string, updatedAt: number) => {
    await database.outbox.put({
      recordKey: `${entityType}:${entityId}`,
      entityType,
      entityId,
      updatedAt,
    });
  };

  await database.transaction(
    'rw',
    [
      database.trackerConfig,
      database.tagCategories,
      database.tags,
      database.logEntries,
      database.outbox,
      database.meta,
    ],
    async () => {
      if (mode === 'replace') {
        await Promise.all([
          database.trackerConfig.clear(),
          database.tagCategories.clear(),
          database.tags.clear(),
          database.logEntries.clear(),
          database.outbox.clear(),
        ]);
        await database.meta.put({ key: 'lastServerSeq', value: 0 });

        if (incomingConfig) {
          await database.trackerConfig.put(incomingConfig);
          await enqueue('tracker_config', DEFAULT_TRACKER_CONFIG_ID, incomingConfig.clientUpdatedAt);
          summary.configImported = true;
        }
        for (const c of incomingCategories) {
          await database.tagCategories.put(c);
          await enqueue('tag_category', c.id, c.clientUpdatedAt);
          summary.categoriesImported += 1;
        }
        for (const t of incomingTags) {
          await database.tags.put(t);
          await enqueue('tag', t.id, t.clientUpdatedAt);
          summary.tagsImported += 1;
        }
        for (const e of incomingEntries) {
          await database.logEntries.put(e);
          await enqueue('log_entry', e.id, e.clientUpdatedAt);
          summary.entriesImported += 1;
        }
        return;
      }

      // Merge mode (LWW by UUID / singleton config)
      if (incomingConfig) {
        const local = await database.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID);
        if (!local || incomingConfig.clientUpdatedAt >= local.clientUpdatedAt) {
          await database.trackerConfig.put(incomingConfig);
          await enqueue('tracker_config', DEFAULT_TRACKER_CONFIG_ID, incomingConfig.clientUpdatedAt);
          summary.configImported = true;
        } else {
          summary.skippedOlder += 1;
        }
      }

      for (const c of incomingCategories) {
        const local = await database.tagCategories.get(c.id);
        if (!local || c.clientUpdatedAt >= local.clientUpdatedAt) {
          await database.tagCategories.put(c);
          await enqueue('tag_category', c.id, c.clientUpdatedAt);
          summary.categoriesImported += 1;
        } else {
          summary.skippedOlder += 1;
        }
      }

      for (const t of incomingTags) {
        const local = await database.tags.get(t.id);
        if (!local || t.clientUpdatedAt >= local.clientUpdatedAt) {
          await database.tags.put(t);
          await enqueue('tag', t.id, t.clientUpdatedAt);
          summary.tagsImported += 1;
        } else {
          summary.skippedOlder += 1;
        }
      }

      for (const e of incomingEntries) {
        const local = await database.logEntries.get(e.id);
        if (!local || e.clientUpdatedAt >= local.clientUpdatedAt) {
          await database.logEntries.put(e);
          await enqueue('log_entry', e.id, e.clientUpdatedAt);
          summary.entriesImported += 1;
        } else {
          summary.skippedOlder += 1;
        }
      }
    },
  );

  return summary;
}
