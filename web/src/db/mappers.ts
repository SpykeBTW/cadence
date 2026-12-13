import type { components } from '../api/generated';
import type { Habit, LogEntry, Tag, TagCategory } from '../domain/types';

export type HabitDto = components['schemas']['HabitDto'];
export type TagCategoryDto = components['schemas']['TagCategoryDto'];
export type TagDto = components['schemas']['TagDto'];
export type LogEntryDto = components['schemas']['LogEntryDto'];
export type ExportEnvelopeDto = components['schemas']['ExportEnvelope'];
export type SyncEntityBatchDto = components['schemas']['SyncEntityBatch'];

export function toHabitDto(h: Habit): HabitDto {
  return {
    id: h.id,
    name: h.name,
    description: h.description,
    color: h.color,
    started_at: h.startedAt,
    archived_at: h.archivedAt,
    created_at: h.createdAt,
    client_updated_at: h.clientUpdatedAt,
    deleted_at: h.deletedAt,
    server_seq: h.serverSeq,
  };
}

export function fromHabitDto(dto: HabitDto): Habit {
  return {
    id: dto.id,
    name: dto.name,
    description: dto.description ?? null,
    color: dto.color,
    startedAt: dto.started_at,
    archivedAt: dto.archived_at ?? null,
    createdAt: dto.created_at,
    clientUpdatedAt: dto.client_updated_at,
    deletedAt: dto.deleted_at ?? null,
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
    habit_id: e.habitId,
    entry_type: e.entryType,
    occurred_at: e.occurredAt,
    occurred_tz: e.occurredTz,
    intensity: e.intensity,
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
    habitId: dto.habit_id,
    entryType: dto.entry_type,
    occurredAt: dto.occurred_at,
    occurredTz: dto.occurred_tz,
    intensity: dto.intensity ?? null,
    tagIds: Array.isArray(dto.tag_ids) ? [...dto.tag_ids] : [],
    thoughts: dto.thoughts ?? null,
    isComplete: dto.is_complete ? 1 : 0,
    createdAt: dto.created_at,
    clientUpdatedAt: dto.client_updated_at,
    deletedAt: dto.deleted_at ?? null,
    serverSeq: dto.server_seq ?? null,
  };
}
