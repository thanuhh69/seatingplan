export const INVIGILATORS_BY_BENCH_DENSITY: Record<number, number> = {
  1: 1,
  2: 2,
  3: 2
};

export const MAX_INVIGILATORS_PER_ROOM = 4;

export type InvigilatorSlotRole = 'CHIEF_INVIGILATOR' | 'INVIGILATOR';

export function getInvigilatorSlotRole(slotNo: number): InvigilatorSlotRole {
  return slotNo === 1 ? 'CHIEF_INVIGILATOR' : 'INVIGILATOR';
}

export function formatInvigilatorSlotLabel(slotNo: number): string {
  return slotNo === 1 ? 'Invigilator 1 (Chief)' : `Invigilator ${slotNo}`;
}
