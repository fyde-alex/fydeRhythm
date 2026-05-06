export const CUSTOM_PHRASE_FILENAME = 'custom_phrase.txt';
export const CUSTOM_PHRASE_TRANSLATOR = 'table_translator@custom_phrase';
export const WORD_PACKS_MANIFEST_FILENAME = 'word-packs.json';
export const WORD_PACK_ID_PREFIX = 'word_pack_';
export const CUSTOM_PHRASE_CONFIG = {
    dictionary: '',
    user_dict: 'custom_phrase',
    db_class: 'stabledb',
    enable_completion: false,
    enable_sentence: false,
    initial_quality: 1,
} as const;

export interface WordPackEntry {
    word: string;
    code: string;
    weight: number;
}

export interface WordPackParseResult {
    entries: WordPackEntry[];
    skippedLines: number;
}

export interface WordPackParseOptions {
    codeSeparators?: string;
}

export interface WordPackMetadata {
    id: string;
    name: string;
    entryCount: number;
    enabled: boolean;
    installedAt: number;
    updatedAt: number;
}

export interface WordPackManifest {
    version: 1;
    packs: WordPackMetadata[];
}

export function customPhraseFilePath(schemaId: string): string {
    return `/root/${schemaId}/user/${CUSTOM_PHRASE_FILENAME}`;
}

export function wordPacksManifestPath(schemaId: string): string {
    return `/root/${schemaId}/user/${WORD_PACKS_MANIFEST_FILENAME}`;
}

export function wordPackFilePath(schemaId: string, packId: string): string {
    return `/root/${schemaId}/user/${packId}.txt`;
}

export function wordPackTranslatorName(packId: string): string {
    return `table_translator@${packId}`;
}

export function wordPackConfig(packId: string) {
    return {
        ...CUSTOM_PHRASE_CONFIG,
        user_dict: packId,
    };
}

export function parseWordPack(text: string, options: WordPackParseOptions = {}): WordPackParseResult {
    const entries: WordPackEntry[] = [];
    let skippedLines = 0;
    for (let line of text.split('\n')) {
        line = line.replace(/\r$/, '');
        if (line === '' || line.startsWith('#')) continue;
        const parts = line.split('\t');
        if (parts.length !== 3) { skippedLines++; continue; }
        const [word, code, weightStr] = parts;
        const normalizedCode = normalizeWordPackCode(code, options.codeSeparators);
        if (!word || !normalizedCode) { skippedLines++; continue; }
        const weight = parseInt(weightStr, 10);
        if (isNaN(weight)) { skippedLines++; continue; }
        entries.push({ word, code: normalizedCode, weight });
    }
    return { entries, skippedLines };
}

export function normalizeWordPackCode(code: string, codeSeparators = ''): string {
    const separators = new Set(Array.from(codeSeparators));
    let normalized = '';
    for (const char of code) {
        if (/\s/.test(char) || separators.has(char)) continue;
        normalized += char;
    }
    return normalized;
}

export function wordPackCodeSeparatorsFromSchemaConfig(schemaConfig: unknown): string {
    const delimiter = (schemaConfig as { speller?: { delimiter?: unknown } } | null)?.speller?.delimiter;
    return typeof delimiter === 'string' ? delimiter : '';
}

export function normalizeWordPackSourceText(
    text: string,
    options: WordPackParseOptions = {}
): { text: string; changed: boolean } {
    let changed = false;
    const lines = text.split('\n').map((line) => {
        const hasCarriageReturn = line.endsWith('\r');
        const rawLine = hasCarriageReturn ? line.slice(0, -1) : line;
        if (rawLine === '' || rawLine.startsWith('#')) return line;

        const parts = rawLine.split('\t');
        if (parts.length !== 3) return line;

        const normalizedCode = normalizeWordPackCode(parts[1], options.codeSeparators);
        if (normalizedCode === parts[1]) return line;

        changed = true;
        const normalizedLine = `${parts[0]}\t${normalizedCode}\t${parts[2]}`;
        return hasCarriageReturn ? `${normalizedLine}\r` : normalizedLine;
    });
    return { text: lines.join('\n'), changed };
}

export function encodeWordPack(entries: WordPackEntry[]): Uint8Array {
    const text = entries.map(e => `${e.word}\t${e.code}\t${e.weight}\n`).join('');
    return new TextEncoder().encode(text);
}

export function decodeWordPack(buffer: Uint8Array): WordPackEntry[] {
    if (buffer.length === 0) return [];
    return parseWordPack(new TextDecoder().decode(buffer)).entries;
}

export function encodeWordPackManifest(manifest: WordPackManifest): Uint8Array {
    return new TextEncoder().encode(JSON.stringify(normalizeWordPackManifest(manifest), null, 2));
}

export function decodeWordPackManifest(buffer: Uint8Array): WordPackManifest {
    if (buffer.length === 0) return emptyWordPackManifest();
    return normalizeWordPackManifest(JSON.parse(new TextDecoder().decode(buffer)));
}

export function emptyWordPackManifest(): WordPackManifest {
    return { version: 1, packs: [] };
}

export function normalizeWordPackManifest(value: unknown): WordPackManifest {
    const candidate = value as Partial<WordPackManifest> | undefined;
    const packs = Array.isArray(candidate?.packs) ? candidate.packs : [];
    return {
        version: 1,
        packs: packs
            .map(normalizeWordPackMetadata)
            .filter((pack): pack is WordPackMetadata => pack !== null),
    };
}

export function createWordPackId(fileName: string, existingIds: Iterable<string>): string {
    const used = new Set(existingIds);
    const base = `${WORD_PACK_ID_PREFIX}${normalizeWordPackName(fileName)}`;
    if (!used.has(base)) return base;

    let suffix = 2;
    while (used.has(`${base}_${suffix}`)) {
        suffix++;
    }
    return `${base}_${suffix}`;
}

export function displayNameFromFileName(fileName: string): string {
    const name = fileName.split(/[\\/]/).pop() ?? fileName;
    const withoutExtension = name.replace(/\.[^.]+$/, '');
    return withoutExtension.trim() || 'Word Pack';
}

function normalizeWordPackName(name: string): string {
    const source = displayNameFromFileName(name).toLowerCase();
    const normalized = source
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .replace(/_+/g, '_');
    return normalized || 'custom';
}

function normalizeWordPackMetadata(value: unknown): WordPackMetadata | null {
    const candidate = value as Partial<WordPackMetadata> | undefined;
    if (!candidate) return null;
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    if (!id || !/^[A-Za-z0-9_]+$/.test(id)) {
        return null;
    }
    const now = Date.now();
    return {
        id,
        name: typeof candidate.name === 'string' && candidate.name.trim() !== ''
            ? candidate.name
            : id,
        entryCount: typeof candidate.entryCount === 'number' && Number.isFinite(candidate.entryCount)
            ? Math.max(0, Math.floor(candidate.entryCount))
            : 0,
        enabled: candidate.enabled !== false,
        installedAt: typeof candidate.installedAt === 'number' && Number.isFinite(candidate.installedAt)
            ? candidate.installedAt
            : now,
        updatedAt: typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
            ? candidate.updatedAt
            : now,
    };
}
