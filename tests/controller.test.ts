import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImeSettings } from '../lib/utils';
import { encodeWordPackManifest } from '../lib/word-packs';

const mocks = vi.hoisted(() => ({
    listEnabledInstalledSchemas: vi.fn(),
    fs: {
        readEntryRaw: vi.fn(async (_path: string) => true),
        createDirectory: vi.fn(async () => { }),
        readWholeFile: vi.fn(async (_path: string) => new Uint8Array()),
        writeWholeFile: vi.fn(async () => { }),
    },
    getFs: vi.fn(),
    createSession: vi.fn((schema: string) => ({
        addListener: vi.fn(),
        destroy: vi.fn(),
        getContext: vi.fn(async () => null),
        getOption: vi.fn(async () => false),
        getOptionLabel: vi.fn(async () => ''),
        getStatus: vi.fn(async () => ({ schemaId: schema })),
        processKey: vi.fn(async () => true),
        setOption: vi.fn(async () => { }),
    })),
    createEngine: vi.fn(),
    RimeEngine: vi.fn(function () {
        return mocks.createEngine();
    }),
}));

vi.mock('../entrypoints/background/engine', () => ({
    RimeEngine: mocks.RimeEngine,
}));

vi.mock('@/lib/utils', () => ({
    getFs: mocks.getFs,
    kDefaultSettings: {
        schema: 'aurora',
        pageSize: 5,
        algebraList: [],
    },
}));

vi.mock('../entrypoints/background/schemas', () => ({
    listEnabledInstalledSchemas: mocks.listEnabledInstalledSchemas,
}));

const { InputController } = await import('../entrypoints/background/controller');

function stubChrome(settings?: ImeSettings) {
    let storedSettings = settings;
    const get = vi.fn(async () => ({ settings: storedSettings }));
    const set = vi.fn(async (obj: { settings?: ImeSettings }) => {
        if (obj.settings) {
            storedSettings = obj.settings;
        }
    });
    const sendMessage = vi.fn();

    vi.stubGlobal('chrome', {
        i18n: {
            getMessage: (key: string) => key,
        },
        runtime: {
            lastError: null,
            sendMessage,
        },
        storage: {
            sync: { get, set },
        },
        input: {
            ime: {},
        },
    });

    return { get, set, sendMessage };
}

function settings(overrides: Partial<ImeSettings> = {}): ImeSettings {
    return {
        schema: 'aurora',
        pageSize: 5,
        algebraList: [],
        ...overrides,
    };
}

describe('InputController schema switching', () => {
    beforeEach(() => {
        mocks.listEnabledInstalledSchemas.mockReset();
        mocks.fs.readEntryRaw.mockClear();
        mocks.fs.createDirectory.mockClear();
        mocks.fs.readWholeFile.mockClear();
        mocks.fs.writeWholeFile.mockClear();
        mocks.getFs.mockReset();
        mocks.getFs.mockResolvedValue(mocks.fs);
        mocks.createSession.mockClear();
        mocks.createEngine.mockReset();
        mocks.createEngine.mockImplementation(() => ({
            createSession: vi.fn(async (schema: string) => mocks.createSession(schema)),
            destroy: vi.fn(),
            initialize: vi.fn(async () => { }),
            rebuildPrism: vi.fn(async () => { }),
        }));
        mocks.RimeEngine.mockClear();
    });

    it('cycles to the next enabled installed schema and reloads RIME', async () => {
        const chromeMock = stubChrome(settings({
            schema: 'aurora',
            enabledSchemas: ['aurora', 'luna'],
        }));
        mocks.listEnabledInstalledSchemas.mockResolvedValue([
            { id: 'aurora', label: 'Aurora' },
            { id: 'luna', label: 'Luna' },
        ]);
        const controller = new InputController();
        const loadRime = vi.spyOn(controller, 'loadRime').mockResolvedValue(true);

        await controller.cycleToNextSchema();

        expect(mocks.listEnabledInstalledSchemas).toHaveBeenCalledWith('aurora', ['aurora', 'luna']);
        expect(chromeMock.set).toHaveBeenCalledWith({
            settings: {
                schema: 'luna',
                pageSize: 5,
                algebraList: [],
                enabledSchemas: ['aurora', 'luna'],
            },
        });
        expect(loadRime).toHaveBeenCalledWith(true);
    });

    it('wraps from the last schema to the first schema', async () => {
        const chromeMock = stubChrome(settings({ schema: 'luna' }));
        mocks.listEnabledInstalledSchemas.mockResolvedValue([
            { id: 'aurora', label: 'Aurora' },
            { id: 'luna', label: 'Luna' },
        ]);
        const controller = new InputController();
        vi.spyOn(controller, 'loadRime').mockResolvedValue(true);

        await controller.cycleToNextSchema();

        expect(chromeMock.set).toHaveBeenCalledWith({
            settings: {
                schema: 'aurora',
                pageSize: 5,
                algebraList: [],
            },
        });
    });

    it('does not switch when fewer than two schemas are available', async () => {
        const chromeMock = stubChrome(settings({ schema: 'aurora' }));
        mocks.listEnabledInstalledSchemas.mockResolvedValue([{ id: 'aurora', label: 'Aurora' }]);
        const controller = new InputController();
        const loadRime = vi.spyOn(controller, 'loadRime').mockResolvedValue(true);

        await controller.cycleToNextSchema();

        expect(chromeMock.set).not.toHaveBeenCalled();
        expect(loadRime).not.toHaveBeenCalled();
    });

    it('swallows Ctrl+Backquote keydown and cycles schemas', async () => {
        stubChrome(settings());
        mocks.listEnabledInstalledSchemas.mockResolvedValue([
            { id: 'aurora', label: 'Aurora' },
            { id: 'luna', label: 'Luna' },
        ]);
        const controller = new InputController();
        const cycleToNextSchema = vi.spyOn(controller, 'cycleToNextSchema').mockResolvedValue();

        const handled = await controller.feedKey({
            type: 'keydown',
            code: 'Backquote',
            ctrlKey: true,
            altKey: false,
            shiftKey: false,
        } as chrome.input.ime.KeyboardEvent);

        expect(handled).toBe(true);
        expect(cycleToNextSchema).toHaveBeenCalledTimes(1);
    });

    it('cycles from index 0 when the active schema is not in the enabled list', async () => {
        // Simulates a stale setting where the saved schema no longer exists.
        // idx = -1 → clamped to 0 → next = index 1.
        const chromeMock = stubChrome(settings({ schema: 'stale' }));
        mocks.listEnabledInstalledSchemas.mockResolvedValue([
            { id: 'aurora', label: 'Aurora' },
            { id: 'luna', label: 'Luna' },
        ]);
        const controller = new InputController();
        vi.spyOn(controller, 'loadRime').mockResolvedValue(true);

        await controller.cycleToNextSchema();

        expect(chromeMock.set).toHaveBeenCalledWith({
            settings: expect.objectContaining({ schema: 'luna' }),
        });
    });

    it('swallows Ctrl+Backquote keyup without cycling twice', () => {
        stubChrome(settings());
        const controller = new InputController();
        const cycleToNextSchema = vi.spyOn(controller, 'cycleToNextSchema').mockResolvedValue();

        const handled = controller.feedKey({
            type: 'keyup',
            code: 'Backquote',
            ctrlKey: true,
            altKey: false,
            shiftKey: false,
        } as chrome.input.ime.KeyboardEvent);

        expect(handled).toBe(true);
        expect(cycleToNextSchema).not.toHaveBeenCalled();
    });

    it('clears active RIME composition when deactivated', () => {
        stubChrome(settings());
        const controller = new InputController();
        const clearComposition = vi.fn();
        const candidateIterator = { destroy: vi.fn() };
        const candidatesBack = vi.fn();

        controller.engineId = 'engine';
        controller.context = { contextID: 7 } as chrome.input.ime.InputContext;
        controller.session = { clearComposition } as any;
        controller.inputCache = ['n', 'i'];
        controller.preeditEmpty = false;
        controller.candidateCache = [{ text: '你', index: 0 } as any];
        controller.candidateIterator = candidateIterator as any;
        controller.addListener('candidatesBack', candidatesBack);

        controller.deactivate('engine');

        expect(clearComposition).toHaveBeenCalledTimes(1);
        expect(controller.engineId).toBeNull();
        expect(controller.context).toBeNull();
        expect(controller.inputCache).toEqual([]);
        expect(controller.preeditEmpty).toBe(true);
        expect(controller.candidateCache).toEqual([]);
        expect(candidateIterator.destroy).toHaveBeenCalledTimes(1);
        expect(controller.candidateIterator).toBeNull();
        expect(candidatesBack).toHaveBeenCalledWith([]);
    });

    it('records the last successfully loaded schema', async () => {
        stubChrome(settings({ schema: 'aurora' }));
        const controller = new InputController();
        const schemaSwitched = vi.fn();
        controller.addListener('schemaSwitched', schemaSwitched);
        vi.spyOn(controller, 'loadRimeConfig').mockResolvedValue('schema: aurora\n');

        await expect(controller.loadRime(false)).resolves.toBe(true);

        expect(controller.lastSuccessfulSchema).toBe('aurora');
        expect(schemaSwitched).toHaveBeenCalledWith('aurora');
    });

    it('falls back to the last successfully loaded schema when a later schema fails', async () => {
        const chromeMock = stubChrome(settings({ schema: 'broken' }));
        const controller = new InputController();
        controller.lastSuccessfulSchema = 'aurora';
        const loadRimeConfig = vi.spyOn(controller, 'loadRimeConfig');
        loadRimeConfig.mockImplementation(async (activeSettings) => {
            if (activeSettings.schema === 'broken') {
                throw new Error('bad schema');
            }
            return 'schema: aurora\n';
        });

        await expect(controller.loadRime(true)).resolves.toBe(true);

        expect(chromeMock.set).toHaveBeenCalledWith({
            settings: {
                schema: 'aurora',
                pageSize: 5,
                algebraList: [],
            },
        });
        expect(loadRimeConfig).toHaveBeenCalledTimes(2);
        expect(loadRimeConfig).toHaveBeenNthCalledWith(1, expect.objectContaining({ schema: 'broken' }));
        expect(loadRimeConfig).toHaveBeenNthCalledWith(2, expect.objectContaining({ schema: 'aurora' }));
        expect(controller.lastSuccessfulSchema).toBe('aurora');
    });

    it('does not retry fallback when there is no previously successful schema', async () => {
        const chromeMock = stubChrome(settings({ schema: 'broken' }));
        const controller = new InputController();
        const loadRimeConfig = vi.spyOn(controller, 'loadRimeConfig').mockRejectedValue(new Error('bad schema'));

        await expect(controller.loadRime(false)).resolves.toBe(false);

        expect(chromeMock.set).not.toHaveBeenCalled();
        expect(loadRimeConfig).toHaveBeenCalledTimes(1);
        expect(chromeMock.sendMessage).toHaveBeenCalledWith({ rimeStatusChanged: true }, {}, expect.any(Function));
    });
});

describe('loadRimeConfig custom_phrase injection', () => {
    const baseYaml = new TextEncoder().encode('schema_id: aurora\nmenu:\n  page_size: 5\n');
    const yamlWithTranslators = new TextEncoder().encode(
        'schema_id: aurora\nengine:\n  translators:\n    - script_translator\n'
    );
    const yamlWithExistingCustomPhrase = new TextEncoder().encode(
        'schema_id: aurora\nengine:\n  translators:\n    - table_translator@custom_phrase\n'
    );

    beforeEach(() => {
        mocks.fs.readWholeFile.mockReset();
        mocks.fs.readEntryRaw.mockReset();
        mocks.getFs.mockReset();
        mocks.getFs.mockResolvedValue(mocks.fs);
        stubChrome(settings());
    });

    it('does not inject custom_phrase when word pack file is absent', async () => {
        mocks.fs.readWholeFile.mockResolvedValue(baseYaml);
        mocks.fs.readEntryRaw.mockResolvedValue(false);
        const controller = new InputController();
        const result = await controller.loadRimeConfig(settings());
        expect(result).not.toContain('custom_phrase');
        expect(result).not.toContain('table_translator@custom_phrase');
    });

    it('injects the legacy custom_phrase translator when the old word pack file exists', async () => {
        mocks.fs.readWholeFile.mockResolvedValue(baseYaml);
        mocks.fs.readEntryRaw.mockImplementation(async (path: string) =>
            path === '/root/aurora/user/custom_phrase.txt'
        );
        const controller = new InputController();
        const result = await controller.loadRimeConfig(settings());
        expect(result).toContain('table_translator@custom_phrase');
        expect(result).toContain('db_class: stabledb');
        expect(result).toContain('user_dict: custom_phrase');
    });

    it('appends translator to existing engine.translators list', async () => {
        mocks.fs.readWholeFile.mockResolvedValue(yamlWithTranslators);
        mocks.fs.readEntryRaw.mockImplementation(async (path: string) =>
            path === '/root/aurora/user/custom_phrase.txt'
        );
        const controller = new InputController();
        const result = await controller.loadRimeConfig(settings());
        expect(result).toContain('script_translator');
        expect(result).toContain('table_translator@custom_phrase');
    });

    it('does not duplicate the translator if already present', async () => {
        mocks.fs.readWholeFile.mockResolvedValue(yamlWithExistingCustomPhrase);
        mocks.fs.readEntryRaw.mockImplementation(async (path: string) =>
            path === '/root/aurora/user/custom_phrase.txt'
        );
        const controller = new InputController();
        const result = await controller.loadRimeConfig(settings());
        const count = (result.match(/table_translator@custom_phrase/g) ?? []).length;
        expect(count).toBe(1);
    });

    it('injects each enabled manifest word pack as a separate translator', async () => {
        const manifest = encodeWordPackManifest({
            version: 1,
            packs: [
                {
                    id: 'word_pack_food',
                    name: 'Food',
                    entryCount: 2,
                    enabled: true,
                    installedAt: 1,
                    updatedAt: 1,
                },
                {
                    id: 'word_pack_places',
                    name: 'Places',
                    entryCount: 3,
                    enabled: true,
                    installedAt: 2,
                    updatedAt: 2,
                },
            ],
        }) as Uint8Array<ArrayBuffer>;
        mocks.fs.readEntryRaw.mockImplementation(async (path: string) =>
            [
                '/root/aurora/user/word-packs.json',
                '/root/aurora/user/word_pack_food.txt',
                '/root/aurora/user/word_pack_places.txt',
            ].includes(path)
        );
        mocks.fs.readWholeFile.mockImplementation(async (path: string) =>
            path === '/root/aurora/user/word-packs.json' ? manifest : baseYaml
        );

        const controller = new InputController();
        const result = await controller.loadRimeConfig(settings());

        expect(result).toContain('table_translator@word_pack_food');
        expect(result).toContain('user_dict: word_pack_food');
        expect(result).toContain('table_translator@word_pack_places');
        expect(result).toContain('user_dict: word_pack_places');
    });

    it('skips disabled manifest word packs', async () => {
        const manifest = encodeWordPackManifest({
            version: 1,
            packs: [
                {
                    id: 'word_pack_food',
                    name: 'Food',
                    entryCount: 2,
                    enabled: true,
                    installedAt: 1,
                    updatedAt: 1,
                },
                {
                    id: 'word_pack_places',
                    name: 'Places',
                    entryCount: 3,
                    enabled: false,
                    installedAt: 2,
                    updatedAt: 2,
                },
            ],
        }) as Uint8Array<ArrayBuffer>;
        mocks.fs.readEntryRaw.mockImplementation(async (path: string) =>
            [
                '/root/aurora/user/word-packs.json',
                '/root/aurora/user/word_pack_food.txt',
                '/root/aurora/user/word_pack_places.txt',
            ].includes(path)
        );
        mocks.fs.readWholeFile.mockImplementation(async (path: string) =>
            path === '/root/aurora/user/word-packs.json' ? manifest : baseYaml
        );

        const controller = new InputController();
        const result = await controller.loadRimeConfig(settings());

        expect(result).toContain('table_translator@word_pack_food');
        expect(result).not.toContain('table_translator@word_pack_places');
        expect(result).not.toContain('user_dict: word_pack_places');
    });
});
