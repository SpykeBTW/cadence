import type { components } from '../api/generated';
import type { EntryType, LogEntry, Tag, TagCategory, TrackerConfig, UrgeTarget } from '../domain/types';

export type TrackerConfigDto = components['schemas']['TrackerConfigDto'];
export type TagCategoryDto = components['schemas']['TagCategoryDto'];
export type TagDto = components['schemas']['TagDto'];
export type LogEntryDto = components['schemas']['LogEntryDto'];
export type ExportEnvelopeDto = components['schemas']['ExportEnvelope'];
export type SyncEntityBatchDto = components['schemas']['SyncEntityBatch'];

export function toTrackerConfigDto(c: TrackerConfig): TrackerConfigDto {
  return {
    started_at: c.startedAt,
    reminder_note: c.reminderNote,
    client_updated_at: c.clientUpdatedAt,
    server_seq: c.serverSeq,
  };
}

export function fromTrackerConfigDto(dto: TrackerConfigDto): TrackerConfig {
  return {
    id: 'default',
    startedAt: dto.started_at,
    reminderNote: dto.reminder_note ?? null,
    clientUpdatedAt: dto.client_updated_at,
    serverSeq: dto.server_seq ?? null,
  };
}

export function toTagCategoryDto(c: TagCategory): TagCategoryDto {
  return {
    id: c.id,
    name: c.name,
    sort_order: c.sortOrder,
    created_at: c.createdAt,
    client_updated_at: c.clientUpdatedAt,
    deleted_at: c.deletedAt,
    server_seq: c.serverSeq,
  };
}

export function fromTagCategoryDto(dto: TagCategoryDto): TagCategory {
  return {
    id: dto.id,
    name: dto.name,
    sortOrder: dto.sort_order ?? 0,
    createdAt: dto.created_at,
    clientUpdatedAt: dto.client_updated_at,
    deletedAt: dto.deleted_at ?? null,
    serverSeq: dto.server_seq ?? null,
  };
}

export function toTagDto(t: Tag): TagDto {
  return {
    id: t.id,
    category_id: t.categoryId,
    label: t.label,
    color: t.color,
    created_at: t.createdAt,
    client_updated_at: t.clientUpdatedAt,
    deleted_at: t.deletedAt,
    server_seq: t.serverSeq,
  };
}

export function fromTagDto(dto: TagDto): Tag {
  return {
    id: dto.id,
    categoryId: dto.category_id,
    label: dto.label,
    color: dto.color ?? null,
    createdAt: dto.created_at,
    clientUpdatedAt: dto.client_updated_at,
    deletedAt: dto.deleted_at ?? null,
    serverSeq: dto.server_seq ?? null,
  };
}

export function toLogEntryDto(e: LogEntry): LogEntryDto {
  return {
    id: e.id,
    entry_type: e.entryType,
    occurred_at: e.occurredAt,
    occurred_tz: e.occurredTz,
    urge_target: e.urgeTarget,
    watched_porn: e.watchedPorn,
    masturbated: e.masturbated,
    orgasmed: e.orgasmed,
    duration_minutes: e.durationMinutes,
    energy: e.energy,
    horniness: e.horniness,
    tag_ids: [...e.tagIds],
    thoughts: e.thoughts,
    is_complete: e.isComplete === 1,
    created_at: e.createdAt,
    client_updated_at: e.clientUpdatedAt,
    deleted_at: e.deletedAt,
    server_seq: e.serverSeq,
  };
}

export function fromLogEntryDto(dto: LogEntryDto): LogEntry {
  return {
    id: dto.id,
    entryType: dto.entry_type,
    occurredAt: dto.occurred_at,
    occurredTz: dto.occurred_tz,
    urgeTarget: dto.urge_target ?? null,
    watchedPorn: dto.watched_porn ?? null,
    masturbated: dto.masturbated ?? null,
    orgasmed: dto.orgasmed ?? null,
    durationMinutes: dto.duration_minutes ?? null,
    energy: dto.energy ?? null,
    horniness: dto.horniness ?? null,
    tagIds: Array.isArray(dto.tag_ids) ? [...dto.tag_ids] : [],
    thoughts: dto.thoughts ?? null,
    isComplete: dto.is_complete ? 1 : 0,
    createdAt: dto.created_at,
    clientUpdatedAt: dto.client_updated_at,
    deletedAt: dto.deleted_at ?? null,
    serverSeq: dto.server_seq ?? null,
  };
}

/**
 * Converts a log entry from either a v2 or legacy v1 export envelope.
 * Legacy v1 `relapse` entries map losslessly to `solo` with `watchedPorn = true`,
 * and legacy `intensity` maps to `horniness`.
 */
export function fromExportLogEntryDto(raw: Record<string, unknown>): LogEntry {
  const rawType = raw.entry_type;
  const isLegacyRelapse = rawType === 'relapse';
  const entryType: EntryType =
    rawType === 'solo' || rawType === 'sex' || rawType === 'check_in' || rawType === 'urge'
      ? rawType
      : isLegacyRelapse
        ? 'solo'
        : 'urge';

  const rawUrgeTarget = raw.urge_target;
  const urgeTarget: UrgeTarget | null =
    rawUrgeTarget === 'porn' || rawUrgeTarget === 'masturbation' || rawUrgeTarget === 'both'
      ? rawUrgeTarget
      : null;

  const watchedPorn: boolean | null =
    typeof raw.watched_porn === 'boolean'
      ? raw.watched_porn
      : isLegacyRelapse
        ? true
        : null;

  const horniness: number | null =
    typeof raw.horniness === 'number'
      ? raw.horniness
      : typeof raw.intensity === 'number'
        ? raw.intensity
        : null;

  return {
    id: String(raw.id),
    entryType,
    occurredAt: Number(raw.occurred_at),
    occurredTz: typeof raw.occurred_tz === 'string' ? raw.occurred_tz : 'UTC',
    urgeTarget,
    watchedPorn,
    masturbated: typeof raw.masturbated === 'boolean' ? raw.masturbated : null,
    orgasmed: typeof raw.orgasmed === 'boolean' ? raw.orgasmed : null,
    durationMinutes: typeof raw.duration_minutes === 'number' ? raw.duration_minutes : null,
    energy: typeof raw.energy === 'number' ? raw.energy : null,
    horniness,
    tagIds: Array.isArray(raw.tag_ids) ? (raw.tag_ids as string[]).slice() : [],
    thoughts: typeof raw.thoughts === 'string' ? raw.thoughts : null,
    isComplete: raw.is_complete ? 1 : 0,
    createdAt: Number(raw.created_at),
    clientUpdatedAt: Number(raw.client_updated_at),
    deletedAt: typeof raw.deleted_at === 'number' ? raw.deleted_at : null,
    serverSeq: typeof raw.server_seq === 'number' ? raw.server_seq : null,
  };
}
