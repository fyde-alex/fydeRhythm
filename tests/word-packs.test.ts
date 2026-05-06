import { describe, expect, it } from 'vitest';
import {
    CUSTOM_PHRASE_FILENAME,
    CUSTOM_PHRASE_TRANSLATOR,
    createWordPackId,
    customPhraseFilePath,
    decodeWordPack,
    decodeWordPackManifest,
    displayNameFromFileName,
    encodeWordPack,
    encodeWordPackManifest,
    emptyWordPackManifest,
    parseWordPack,
    normalizeWordPackCode,
    normalizeWordPackSourceText,
    wordPackCodeSeparatorsFromSchemaConfig,
    wordPackConfig,
    wordPackFilePath,
    wordPacksManifestPath,
    wordPackTranslatorName,
} from '../lib/word-packs';

describe('customPhraseFilePath', () => {
    it('builds the correct VFS path for a given schema id', () => {
        expect(customPhraseFilePath('aurora_pinyin'))
            .toBe('/root/aurora_pinyin/user/custom_phrase.txt');
    });
});

describe('word pack path helpers', () => {
    it('builds separate paths for named word packs', () => {
        expect(wordPacksManifestPath('aurora_pinyin'))
            .toBe('/root/aurora_pinyin/user/word-packs.json');
        expect(wordPackFilePath('aurora_pinyin', 'word_pack_food'))
            .toBe('/root/aurora_pinyin/user/word_pack_food.txt');
    });

    it('builds RIME translator names and configs from pack ids', () => {
        expect(wordPackTranslatorName('word_pack_food'))
            .toBe('table_translator@word_pack_food');
        expect(wordPackConfig('word_pack_food')).toEqual({
            dictionary: '',
            user_dict: 'word_pack_food',
            db_class: 'stabledb',
            enable_completion: false,
            enable_sentence: false,
            initial_quality: 1,
        });
    });
});

describe('parseWordPack', () => {
    it('parses a well-formed TSV file', () => {
        const text = '真文韵\tzhenwenyun\t1000\n测试\tceshi\t900\n';
        const { entries, skippedLines } = parseWordPack(text);
        expect(entries).toEqual([
            { word: '真文韵', code: 'zhenwenyun', weight: 1000 },
            { word: '测试', code: 'ceshi', weight: 900 },
        ]);
        expect(skippedLines).toBe(0);
    });

    it('ignores comment lines starting with #', () => {
        const text = '# this is a comment\n词\tci\t500\n';
        const { entries, skippedLines } = parseWordPack(text);
        expect(entries).toHaveLength(1);
        expect(skippedLines).toBe(0);
    });

    it('ignores blank lines silently', () => {
        const text = '\n词\tci\t500\n\n';
        const { entries, skippedLines } = parseWordPack(text);
        expect(entries).toHaveLength(1);
        expect(skippedLines).toBe(0);
    });

    it('counts lines with wrong field count as skipped', () => {
        const text = '词\tci\n词\tci\t500\n';
        const { entries, skippedLines } = parseWordPack(text);
        expect(entries).toHaveLength(1);
        expect(skippedLines).toBe(1);
    });

    it('counts lines with non-numeric weight as skipped', () => {
        const text = '词\tci\tnot-a-number\n词\tci\t500\n';
        const { entries, skippedLines } = parseWordPack(text);
        expect(entries).toHaveLength(1);
        expect(skippedLines).toBe(1);
    });

    it('counts lines with empty word or code as skipped', () => {
        const text = '\tci\t500\n词\t\t500\n词\tci\t500\n';
        const { entries, skippedLines } = parseWordPack(text);
        expect(entries).toHaveLength(1);
        expect(skippedLines).toBe(2);
    });

    it('returns zero entries and zero skipped for empty input', () => {
        const { entries, skippedLines } = parseWordPack('');
        expect(entries).toHaveLength(0);
        expect(skippedLines).toBe(0);
    });

    it('handles CRLF line endings', () => {
        const text = '词\tci\t500\r\n词二\tcier\t400\r\n';
        const { entries } = parseWordPack(text);
        expect(entries).toHaveLength(2);
        expect(entries[0].code).toBe('ci');
        expect(entries[1].code).toBe('cier');
    });

    it('normalizes spaced pinyin to a continuous input code', () => {
        const text = '词\tpin yin\t500\n';
        const { entries, skippedLines } = parseWordPack(text);

        expect(skippedLines).toBe(0);
        expect(entries).toEqual([{ word: '词', code: 'pinyin', weight: 500 }]);
    });

    it('normalizes schema delimiter characters in code fields', () => {
        const text = '词\tpin\\yin\t500\n词二\tpin-yin\t400\n';
        const { entries, skippedLines } = parseWordPack(text, { codeSeparators: '\\-' });

        expect(skippedLines).toBe(0);
        expect(entries).toEqual([
            { word: '词', code: 'pinyin', weight: 500 },
            { word: '词二', code: 'pinyin', weight: 400 },
        ]);
    });

    it('counts whitespace-only code fields as skipped after normalization', () => {
        const text = '词\t   \t500\n';
        const { entries, skippedLines } = parseWordPack(text);

        expect(entries).toEqual([]);
        expect(skippedLines).toBe(1);
    });
});

describe('encodeWordPack / decodeWordPack round-trip', () => {
    it('encodes and decodes entries losslessly', () => {
        const entries = [
            { word: '真文韵', code: 'zhenwenyun', weight: 1000 },
            { word: '测试词条', code: 'ceshicitiao', weight: 900 },
        ];
        const buffer = encodeWordPack(entries);
        expect(buffer).toBeInstanceOf(Uint8Array);
        expect(decodeWordPack(buffer)).toEqual(entries);
    });

    it('produces tab-separated output with newline per line', () => {
        const entries = [{ word: 'a', code: 'b', weight: 1 }];
        const text = new TextDecoder().decode(encodeWordPack(entries));
        expect(text).toBe('a\tb\t1\n');
    });

    it('decodes an empty buffer to an empty array', () => {
        expect(decodeWordPack(new Uint8Array())).toEqual([]);
    });
});

describe('normalizeWordPackCode', () => {
    it('removes spaces between pinyin syllables', () => {
        expect(normalizeWordPackCode('pin yin')).toBe('pinyin');
        expect(normalizeWordPackCode('  pin  yin  ')).toBe('pinyin');
    });

    it('removes schema delimiter characters', () => {
        expect(normalizeWordPackCode("pin'yin", "'")).toBe('pinyin');
        expect(normalizeWordPackCode('pin-yin', '-')).toBe('pinyin');
    });
});

describe('normalizeWordPackSourceText', () => {
    it('normalizes code fields while preserving comments and malformed lines', () => {
        const result = normalizeWordPackSourceText([
            '# comment',
            '词\tpin yin\t181',
            'bad line',
            '贝拉\tbeila\t139',
            '',
        ].join('\n'));

        expect(result.changed).toBe(true);
        expect(result.text).toBe([
            '# comment',
            '词\tpinyin\t181',
            'bad line',
            '贝拉\tbeila\t139',
            '',
        ].join('\n'));
    });

    it('normalizes schema delimiter characters in source text', () => {
        const result = normalizeWordPackSourceText("词\tpin'yin\t181\n", { codeSeparators: "'" });

        expect(result.changed).toBe(true);
        expect(result.text).toBe('词\tpinyin\t181\n');
    });

    it('reports unchanged text when codes are already normalized', () => {
        const result = normalizeWordPackSourceText('贝拉\tbeila\t139\n');

        expect(result.changed).toBe(false);
        expect(result.text).toBe('贝拉\tbeila\t139\n');
    });
});

describe('wordPackCodeSeparatorsFromSchemaConfig', () => {
    it('reads the RIME speller delimiter from schema config', () => {
        expect(wordPackCodeSeparatorsFromSchemaConfig({ speller: { delimiter: " '" } }))
            .toBe(" '");
    });

    it('falls back to no schema-specific separators when delimiter is absent', () => {
        expect(wordPackCodeSeparatorsFromSchemaConfig({})).toBe('');
    });
});

describe('word pack manifest helpers', () => {
    it('encodes and decodes manifest metadata', () => {
        const manifest = {
            version: 1 as const,
            packs: [{
                id: 'word_pack_food',
                name: 'Food',
                entryCount: 2,
                enabled: true,
                installedAt: 10,
                updatedAt: 20,
            }],
        };

        expect(decodeWordPackManifest(encodeWordPackManifest(manifest))).toEqual(manifest);
    });

    it('normalizes an empty manifest buffer', () => {
        expect(decodeWordPackManifest(new Uint8Array())).toEqual(emptyWordPackManifest());
    });

    it('drops manifest entries with unsafe ids', () => {
        const buffer = new TextEncoder().encode(JSON.stringify({
            version: 1,
            packs: [
                { id: '../bad', name: 'Bad', entryCount: 1, enabled: true },
                { id: 'word_pack_good', name: 'Good', entryCount: 1, enabled: true },
            ],
        }));

        expect(decodeWordPackManifest(buffer).packs.map(pack => pack.id))
            .toEqual(['word_pack_good']);
    });

    it('creates unique stable ids from file names', () => {
        expect(createWordPackId('Food Pack.tsv', [])).toBe('word_pack_food_pack');
        expect(createWordPackId('Food Pack.tsv', ['word_pack_food_pack']))
            .toBe('word_pack_food_pack_2');
        expect(createWordPackId('词库.tsv', [])).toBe('word_pack_custom');
    });

    it('derives a display name from the imported file name', () => {
        expect(displayNameFromFileName('/tmp/Food Pack.tsv')).toBe('Food Pack');
        expect(displayNameFromFileName('.tsv')).toBe('Word Pack');
    });
});

describe('constants', () => {
    it('CUSTOM_PHRASE_TRANSLATOR has the correct RIME translator name', () => {
        expect(CUSTOM_PHRASE_TRANSLATOR).toBe('table_translator@custom_phrase');
    });

    it('CUSTOM_PHRASE_FILENAME matches what RIME stabledb looks for', () => {
        expect(CUSTOM_PHRASE_FILENAME).toBe('custom_phrase.txt');
    });
});
