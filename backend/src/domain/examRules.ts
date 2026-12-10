import { z } from 'zod';
import type { SubjectModeValue } from './capacity.js';

export type FloorOrder = 'GROUND_UP' | 'TOP_DOWN' | 'CUSTOM';
export type BenchDirection = 'FRONT_TO_BACK' | 'BACK_TO_FRONT';
export type ColumnOrder = 'LEFT_TO_RIGHT' | 'RIGHT_TO_LEFT';

export const priorityConfigSchema = z.object({
  floorOrder: z.enum(['GROUND_UP', 'TOP_DOWN', 'CUSTOM']).default('GROUND_UP'),
  benchDirection: z.enum(['FRONT_TO_BACK', 'BACK_TO_FRONT']).default('FRONT_TO_BACK'),
  columnOrder: z.enum(['LEFT_TO_RIGHT', 'RIGHT_TO_LEFT']).default('LEFT_TO_RIGHT'),
  customRoomOrder: z.array(z.string()).optional().default([])
});

export type PriorityConfig = z.infer<typeof priorityConfigSchema>;

export const DEFAULT_PRIORITY_CONFIG: PriorityConfig = {
  floorOrder: 'GROUND_UP',
  benchDirection: 'FRONT_TO_BACK',
  columnOrder: 'LEFT_TO_RIGHT',
  customRoomOrder: []
};

/**
 * Detects SAME_SUBJECT (all groups share one subject code) vs DIFFERENT_SUBJECTS.
 */
export function detectSubjectMode(
  groups: Array<{ subjectCode: string }>
): SubjectModeValue {
  if (groups.length === 0) {
    return 'SAME_SUBJECT';
  }
  const uniqueCodes = new Set(
    groups.map((g) => g.subjectCode.trim().toUpperCase()).filter(Boolean)
  );
  return uniqueCodes.size <= 1 ? 'SAME_SUBJECT' : 'DIFFERENT_SUBJECTS';
}

export interface SortableRoom {
  id: string;
  name: string;
  building: string;
  floor: number;
}

/**
 * Sorts selected rooms according to floor priority or custom drag order.
 */
export function sortRoomsByPriority<T extends SortableRoom>(
  rooms: T[],
  config: PriorityConfig
): T[] {
  const copy = [...rooms];

  if (config.floorOrder === 'CUSTOM' && config.customRoomOrder.length > 0) {
    const orderMap = new Map(config.customRoomOrder.map((id, idx) => [id, idx]));
    return copy.sort((a, b) => {
      const idxA = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const idxB = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (idxA !== idxB) return idxA - idxB;
      return a.name.localeCompare(b.name);
    });
  }

  return copy.sort((a, b) => {
    if (a.floor !== b.floor) {
      return config.floorOrder === 'TOP_DOWN' ? b.floor - a.floor : a.floor - b.floor;
    }
    const bCmp = a.building.localeCompare(b.building);
    if (bCmp !== 0) return bCmp;
    return a.name.localeCompare(b.name);
  });
}
