import { z } from 'zod';
import { ApiError } from './errors.js';

export const publicationTypeSchema = z.enum(['work', 'magazine_issue']);
export const publicationStatusSchema = z.enum(['draft', 'published']);
export const editorialStageSchema = z.enum(['review', 'editing', 'published']);

const cleanOptionalText = (limit: number) =>
  z.string().trim().max(limit).nullable().optional();

export const loginBodySchema = z
  .object({
    username: z.string().trim().min(1).max(128),
    password: z.string().min(1).max(1024),
  })
  .strict();

export const uploadIntentBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(5000),
    publicationType: publicationTypeSchema,
    semester: cleanOptionalText(100),
    theme: cleanOptionalText(200),
    originalFilename: z.string().trim().min(1).max(200),
    mimeType: z.string().trim().min(1).max(100),
    fileSizeBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    desiredStatus: publicationStatusSchema,
  })
  .strict()
  .superRefine((value, context) => {
    if (value.mimeType.toLowerCase() !== 'application/pdf') {
      context.addIssue({
        code: 'custom',
        path: ['mimeType'],
        message: 'Only application/pdf is accepted.',
      });
    }
    if (!value.originalFilename.toLowerCase().endsWith('.pdf')) {
      context.addIssue({
        code: 'custom',
        path: ['originalFilename'],
        message: 'Filename must end in .pdf.',
      });
    }
    if (
      value.originalFilename.includes('/') ||
      value.originalFilename.includes('\\') ||
      /[\u0000-\u001f\u007f]/.test(value.originalFilename)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['originalFilename'],
        message: 'Filename contains invalid characters.',
      });
    }
  });

export const updatePublicationBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().min(1).max(5000).optional(),
    semester: cleanOptionalText(100),
    theme: cleanOptionalText(200),
    status: publicationStatusSchema.optional(),
    publicationType: publicationTypeSchema.optional(),
    editorialStage: editorialStageSchema.optional(),
  })
  .strict()
  .refine(
    ({ status, editorialStage }) =>
      status === undefined ||
      editorialStage === undefined ||
      (status === 'published') === (editorialStage === 'published'),
    { path: ['editorialStage'], message: 'Status and editorial stage must be consistent.' },
  )
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required.');

const queryValue = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;

export function parseQueryValue<T extends z.ZodType>(
  schema: T,
  value: string | string[] | undefined,
  fieldName: string,
): z.output<T> {
  const parsed = schema.safeParse(queryValue(value));
  if (!parsed.success) {
    throw new ApiError(422, 'validation_error', `Invalid ${fieldName}.`);
  }
  return parsed.data;
}

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  status: z.enum(['draft', 'published', 'all']).default('all'),
  type: z.enum(['work', 'magazine_issue', 'all']).default('all'),
});

export function parseListQuery(
  query: Record<string, string | string[]>,
): z.output<typeof listQuerySchema> {
  const normalized: Record<string, string | undefined> = {};
  for (const key of ['page', 'pageSize', 'search', 'status', 'type']) {
    const value = query[key];
    if (Array.isArray(value)) {
      if (value.length !== 1) {
        throw new ApiError(422, 'validation_error', `Invalid ${key}.`);
      }
      normalized[key] = value[0];
    } else {
      normalized[key] = value;
    }
  }

  const parsed = listQuerySchema.safeParse(normalized);
  if (!parsed.success) {
    throw new ApiError(422, 'validation_error', 'Invalid query parameters.');
  }
  return parsed.data;
}

export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(422, 'validation_error', 'Request validation failed.');
  }
  return parsed.data;
}

export function toSlug(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180)
    .replace(/-+$/g, '');
  return slug || 'publikasi';
}
