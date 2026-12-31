/** Three invented people. No real client data is in this repository. */
import type { ClientProfile } from '@/lib/meals/client';

const serveDates = ['2026-01-05', '2026-01-08'];

export const CLIENTS: ClientProfile[] = [
  {
    id: 'sample-runner',
    bodyStats: { sex: 'female', ageYears: 34, heightCm: 168, weightKg: 62 },
    goal: { kind: 'endurance_performance' },
    activity: {
      avgDailySteps: 11500,
      observationDays: 28,
      workouts: { minutesPerWeek: 320, intensity: 'vigorous', mostlyAmbulatory: true },
    },
    labs: [
      { marker: 'ferritin', value: 12, unit: 'ng_per_mL', confirmed: true },
      { marker: 'hs_crp', value: 0.6, unit: 'mg_per_L', confirmed: true },
    ],
    dietPattern: 'pescatarian',
    dislikes: ['kale'],
    tastes: ['Mediterranean', 'lemon and herbs'],
    serveDates,
    slots: ['lunch'],
  },
  {
    id: 'sample-lifter',
    bodyStats: { sex: 'male', ageYears: 29, heightCm: 183, weightKg: 88 },
    goal: { kind: 'fat_loss' },
    activity: {
      avgDailySteps: 7800,
      observationDays: 28,
      workouts: { minutesPerWeek: 270, intensity: 'vigorous', mostlyAmbulatory: false },
    },
    labs: [{ marker: 'ldl_c', value: 148, unit: 'mg_per_dL', confirmed: true }],
    allergens: ['shellfish', 'peanuts'],
    tastes: ['smoky', 'Mexican'],
    serveDates,
    slots: ['lunch', 'dinner'],
  },
  {
    id: 'sample-desk-worker',
    bodyStats: { sex: 'female', ageYears: 51, heightCm: 163, weightKg: 71 },
    goal: { kind: 'general_health' },
    activity: { avgDailySteps: 5200, observationDays: 21 },
    labs: [{ marker: 'hba1c', value: 5.9, unit: 'percent', confirmed: true }],
    allergens: ['fish', 'milk'],
    tastes: ['ginger', 'sesame', 'crunchy textures'],
    serveDates,
    slots: ['lunch'],
  },
];
