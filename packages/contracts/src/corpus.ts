import { z } from "zod";

/** Choice entry authored in corpus `choices.ts` files. */
export const AuthoredChoiceSchema = z.object({
  label: z.string().min(1),
  value: z.boolean(),
});
export type AuthoredChoice = z.infer<typeof AuthoredChoiceSchema>;

/** Localized multiple-choice definitions authored in corpus `choices.ts` files. */
export const ExercisesChoicesSchema = z.object({
  en: z.array(AuthoredChoiceSchema).min(1),
  id: z.array(AuthoredChoiceSchema).optional(),
});
export type ExercisesChoices = z.infer<typeof ExercisesChoicesSchema>;

/** Individual topic/set item inside a chapter's `_data/en-material.ts`. */
export const MaterialItemSchema = z.object({
  title: z.string().min(1),
  href: z.string().min(1),
});
export type MaterialItem = z.infer<typeof MaterialItemSchema>;

/** Chapter/group entry inside `_data/en-material.ts`. */
export const MaterialGroupSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  href: z.string().min(1),
  items: z.array(MaterialItemSchema),
});
export type MaterialGroup = z.infer<typeof MaterialGroupSchema>;

/** Ordered material list authored in `_data/en-material.ts`. */
export const MaterialListSchema = z.array(MaterialGroupSchema);
export type MaterialList = z.infer<typeof MaterialListSchema>;
