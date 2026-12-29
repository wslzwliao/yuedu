import type { CharacterCard } from '../types';
import { isGenericCharacterAlias } from './promptBuilder';

export interface TwinTailCharacterChangeReviewItem {
  name: string;
  aliases: string[];
  appearanceTags?: string;
  gender?: string;
  personality?: string;
  history?: string;
  status?: string;
  note?: string;
  matchStatus: 'matched' | 'new' | 'ambiguous';
  matchedExistingId?: string;
  matchCandidates: Array<{ id: string; name: string }>;
}

/** Read-only preview. Matches only exact, case-insensitive names or aliases. */
export function buildTwinTailCharacterChangeReview(
  changes: unknown,
  existingCharacters: CharacterCard[],
  bookId: string
): TwinTailCharacterChangeReviewItem[] {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return [];
  const rows = (changes as Record<string, unknown>).characters;
  if (!Array.isArray(rows)) return [];
  const scoped = existingCharacters.filter((character) => !character.bookId || character.bookId === bookId);
  const clean = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const normalize = (value: string) => value.trim().toLocaleLowerCase();

  return rows.flatMap((entry): TwinTailCharacterChangeReviewItem[] => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const record = entry as Record<string, unknown>;
    const name = clean(record.name, 200);
    if (!name) return [];
    const aliases = Array.isArray(record.aliases)
      ? [...new Set(record.aliases.map((value) => clean(value, 120))
          .filter((value) => value && !isGenericCharacterAlias(value) && normalize(value) !== normalize(name)))]
      : [];
    const incoming = new Set([name, ...aliases].map(normalize));
    const candidates = scoped.filter((character) =>
      [character.name, ...character.aliases].some((known) => incoming.has(normalize(known)))
    ).map((character) => ({ id: character.id, name: character.name }));
    const matchStatus: TwinTailCharacterChangeReviewItem['matchStatus'] =
      candidates.length === 1 ? 'matched' : candidates.length > 1 ? 'ambiguous' : 'new';
    const optional = (key: string, max = 4000) => {
      const value = clean(record[key], max);
      return value ? { [key]: value } : {};
    };
    return [{
      name, aliases,
      ...optional('appearanceTags'),
      ...optional('gender', 40),
      ...optional('personality'),
      ...optional('history'),
      ...optional('status'),
      ...optional('note', 1000),
      matchStatus,
      ...(matchStatus === 'matched' ? { matchedExistingId: candidates[0].id } : {}),
      matchCandidates: candidates,
    }];
  });
}
