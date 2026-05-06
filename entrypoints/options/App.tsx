import React, { useEffect, useState } from "react";
import _ from "lodash";
import { parse } from 'yaml'
import { ThemeProvider } from '@mui/material/styles';

import theme from "./theme"
import styles from "./styles.module.less";
import "./global.css";

import IconButton from "@mui/material/IconButton";
import Radio from "@mui/material/Radio";
import FormControl from "@mui/material/FormControl";
import TextField from "@mui/material/TextField";
import FormGroup from "@mui/material/FormGroup";
import FormControlLabel from "@mui/material/FormControlLabel";
import Checkbox from "@mui/material/Checkbox";
import Switch from "@mui/material/Switch";
import Snackbar from "@mui/material/Snackbar";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import RadioGroup from '@mui/material/RadioGroup'
import ListItem from '@mui/material/ListItem';
import List from '@mui/material/List';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import CircularProgress from "@mui/material/CircularProgress";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Tooltip from "@mui/material/Tooltip";

import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import CloudDownloadIcon from '@mui/icons-material/CloudDownload';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import LibraryBooksOutlinedIcon from '@mui/icons-material/LibraryBooksOutlined';

import Animation from "./utils/animation";
import FileEditorButton from "./fileEditor";
import RimeLogDisplay from "./rimeLogDisplay";
import { $$, getFs, type ImeSettings, kDefaultSettings } from "@/lib/utils";
import { detectSchemaInZip, importSchemaFromZip } from "@/lib/import-schema";
import { getInstalledSchemaIds } from "@/lib/schema-install";
import { sendMessage } from "@/lib/messaging";
import {
    createWordPackId,
    customPhraseFilePath,
    decodeWordPack,
    decodeWordPackManifest,
    displayNameFromFileName,
    emptyWordPackManifest,
    encodeWordPack,
    encodeWordPackManifest,
    parseWordPack,
    type WordPackManifest,
    type WordPackMetadata,
    wordPackCodeSeparatorsFromSchemaConfig,
    wordPackFilePath,
    wordPacksManifestPath,
} from "@/lib/word-packs";
import Link from "@mui/material/Link";

const kFuzzyMap = [
    {
        value: "derive/^([zcs])h/$1/",
        label: "zh, ch, sh => z, c, s"
    },
    {
        value: "derive/^([zcs])([^h])/$1h$2/",
        label: "z, c, s => zh, ch, sh"
    },
    {
        value: "derive/^n/l/",
        label: "n => l"
    },
    {
        value: "derive/^l/n/",
        label: "l => n"
    },
    {
        value: "derive/([ei])n$/$1ng/",
        label: "en => eng, in => ing"
    },
    {
        value: "derive/([ei])ng$/$1n/",
        label: "eng => en, ing => in"
    }
];

interface SchemaDescription {
    id: string;
    name: string;
    description: string;
    website: string;
    user?: boolean;
    realName?: string;
    extra_data?: boolean;
    fuzzy_pinyin?: boolean;
}

interface SchemaListFile {
    schemas: SchemaDescription[];
}

interface ConverterResponse {
    status: string;
    message?: string;
    schema_id: string;
    repo: string;
}

type OpenCcDict =
    | { type: 'ocd2' | 'text'; file: string }
    | { type: 'group'; dicts: OpenCcDict[] };

interface OpenCcConfig {
    segmentation?: { dict?: OpenCcDict };
    conversion_chain?: Array<{ dict?: OpenCcDict }>;
}

const kRepoUrl = "https://fydeos-update.oss-cn-beijing.aliyuncs.com/fyderhythm";
const kConventerUrl = 'https://rime-conf-translator.fydeos.io'

function OptionsPage() {
    const [engineStatus, setEngineStatus] = useState({ loading: false, loaded: false, currentSchema: "" as string });
    const [imeSettings, setImeSettings] = useState<ImeSettings>(kDefaultSettings);
    enum SettingsDirtyStatus {
        NotDirty = 0,
        Dirty = 1,
        Reloading = 2
    }
    // Settings dirty = 0: not dirty, = 1: dirty, = 2: reloading
    const [settingsDirty, setSettingsDirty] = useState(SettingsDirtyStatus.NotDirty);

    const [schemaList, setSchemaList] = useState<SchemaListFile>({ schemas: [] });
    const [fetchingList, setFetchingList] = useState<boolean>(false);
    const [fetchListError, setFetchListError] = useState<string | null>(null);

    const [localSchemaList, setLocalSchemaList] = useState<string[]>([]);

    const kTotalProgress = 100;
    const [downloadProgress, setDownloadProgress] = useState(0);
    const [downloadSchemaId, setDownloadSchemaId] = useState<string | null>(null);

    const [personalRepoURL, setPersonalRepoURL] = useState<string | null>(null);
    const [personalRepoSchemaId, setPersonalRepoSchemaId] = useState<string | null>(null);

    const [wordPacks, setWordPacks] = useState<WordPackMetadata[]>([]);
    const [wordPackImporting, setWordPackImporting] = useState(false);
    const [wordPackError, setWordPackError] = useState<string | null>(null);

    const fydeosUserDefinedSchema = "fydeosUserDefinedSchema";

    // chrome.storage.local.get

    async function updateRimeStatus() {
        const result = await sendMessage("GetEngineStatus");
        setEngineStatus(result);
    }

    async function loadSettings() {
        const obj = await chrome.storage.sync.get(["settings"]) as { settings?: ImeSettings };
        if (obj.settings) {
            setImeSettings(obj.settings);
            setSettingsDirty(SettingsDirtyStatus.NotDirty);
        }
    }

    async function loadLocalSchemaList(): Promise<string[]> {
        const fs = await getFs();
        const content = await fs.readAll();
        const list = getInstalledSchemaIds(content);
        setLocalSchemaList(list);
        console.log("Local schema list:", list);
        return list;
    }

    async function loadSchemaList() {
        const { schemaList: storedSchemaList } = await chrome.storage.local.get(["schemaList"]) as { schemaList?: SchemaListFile };
        console.log("loadSchemaList:", storedSchemaList);
        setFetchingList(true);
        let newData: SchemaListFile;
        try {
            const text = await fetch(`${kRepoUrl}/schema-list.yaml`, {
                method: "GET",
                mode: "cors",
                cache: "no-cache",
            }).then(x => x.text());
            newData = parse(text) as SchemaListFile;
        } catch (error) {
            setFetchListError($$("error_fetch_schema_list") + String(error));
            return;
        } finally {
            setFetchingList(false);
        }
        console.log("fetch", newData);
        const selfDefinedSchema = await getSelfDefinedSchemaList();
        newData.schemas = mergeSchemaList(newData.schemas, selfDefinedSchema);
        console.log(newData);
        setSchemaList(newData);
        await chrome.storage.local.set({ schemaList: newData });
    }

    function mergeSchemaList(predefinedSchemas: SchemaDescription[], selfDefinedSchemas: SchemaDescription[]) {
        const seen = new Set(predefinedSchemas.map(schema => schema.id));
        const uniqueSelfDefinedSchemas = selfDefinedSchemas.filter(schema => {
            if (seen.has(schema.id)) {
                return false;
            }
            seen.add(schema.id);
            return true;
        });
        return predefinedSchemas.concat(uniqueSelfDefinedSchemas);
    }

    function getPredefinedSchema(id: string): SchemaDescription | null {
        return schemaList.schemas.find(schema => schema.id === id && !schema.user) ?? null;
    }

    useEffect(() => {
        // update RIME status upon loading
        updateRimeStatus();
        loadSettings();
        loadSchemaList();
        loadLocalSchemaList();
        loadWordPacks(kDefaultSettings.schema);

        const listener = (m: { rimeStatusChanged?: boolean }) => {
            if (m.rimeStatusChanged) {
                updateRimeStatus();
            }
        };
        chrome.runtime.onMessage.addListener(listener);

        const settingsChangeListener = (changes: { [key: string]: chrome.storage.StorageChange }) => {
            if (changes.settings) {
                setImeSettings(changes.settings.newValue as ImeSettings);
            }
        };
        chrome.storage.sync.onChanged.addListener(settingsChangeListener);

        return () => {
            chrome.runtime.onMessage.removeListener(listener);
            chrome.storage.sync.onChanged.removeListener(settingsChangeListener);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        loadWordPacks(imeSettings.schema);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [imeSettings.schema]);

    async function loadRime() {
        await chrome.storage.sync.set({ settings: imeSettings });
        if (!engineStatus.loading) {
            setSettingsDirty(SettingsDirtyStatus.Reloading);
            await sendMessage("ReloadRime");
            setSettingsDirty(SettingsDirtyStatus.NotDirty);
        }
    }

    function changeSettings(change: any) {
        console.log("Change:", change)
        const newSettings = Object.assign({}, imeSettings, change);
        setSettingsDirty(SettingsDirtyStatus.Dirty);
        setImeSettings(newSettings);
    }

    function changeFuzzy(chk: boolean, val: string) {
        if (chk) {
            changeSettings({ algebraList: _.uniq([...imeSettings.algebraList, val]) });
        } else {
            changeSettings({ algebraList: imeSettings.algebraList.filter(a => a != val) });
        }
    }

    async function readWordPackManifest(schemaId: string): Promise<WordPackManifest> {
        const fs = await getFs();
        const manifestPath = wordPacksManifestPath(schemaId);
        if (await fs.readEntryRaw(manifestPath)) {
            return decodeWordPackManifest(await fs.readWholeFile(manifestPath));
        }

        const legacyPath = customPhraseFilePath(schemaId);
        const legacyEntry = await fs.readEntryRaw(legacyPath);
        if (!legacyEntry || legacyEntry.isDirectory) {
            return emptyWordPackManifest();
        }

        const now = legacyEntry.mtime || Date.now();
        return {
            version: 1,
            packs: [{
                id: 'custom_phrase',
                name: $$("word_pack_legacy_name"),
                entryCount: decodeWordPack(await fs.readWholeFile(legacyPath)).length,
                enabled: true,
                installedAt: now,
                updatedAt: now,
            }],
        };
    }

    async function writeWordPackManifest(schemaId: string, manifest: WordPackManifest) {
        const fs = await getFs();
        await fs.writeWholeFile(wordPacksManifestPath(schemaId), encodeWordPackManifest(manifest));
    }

    async function loadWordPacks(schemaId: string) {
        try {
            const manifest = await readWordPackManifest(schemaId);
            setWordPacks(manifest.packs);
            setWordPackError(null);
        } catch (ex) {
            setWordPackError($$("word_pack_import_error") + String(ex));
            setWordPacks([]);
        }
    }

    async function loadWordPackCodeSeparators(schemaId: string): Promise<string> {
        try {
            const fs = await getFs();
            const schemaConfigBuffer = await fs.readWholeFile(`/root/${schemaId}/build/${schemaId}.schema.yaml`);
            const schemaConfig = parse(new TextDecoder().decode(schemaConfigBuffer));
            return wordPackCodeSeparatorsFromSchemaConfig(schemaConfig);
        } catch (ex) {
            console.warn(`Could not read word pack code separators for schema ${schemaId}`, ex);
            return '';
        }
    }

    async function importWordPack(file: File) {
        setWordPackError(null);
        setWordPackImporting(true);
        try {
            const text = await file.text();
            const codeSeparators = await loadWordPackCodeSeparators(imeSettings.schema);
            const { entries, skippedLines } = parseWordPack(text, { codeSeparators });
            if (entries.length === 0) {
                setWordPackError($$("word_pack_empty"));
                return;
            }
            if (skippedLines > 0) {
                console.warn(`Word pack: skipped ${skippedLines} malformed lines`);
            }
            if (entries.length > 50_000) {
                setWordPackError($$("word_pack_large_warning"));
            }
            const fs = await getFs();
            const manifest = await readWordPackManifest(imeSettings.schema);
            const id = createWordPackId(file.name, manifest.packs.map(pack => pack.id));
            const now = Date.now();
            const pack: WordPackMetadata = {
                id,
                name: displayNameFromFileName(file.name),
                entryCount: entries.length,
                enabled: true,
                installedAt: now,
                updatedAt: now,
            };
            const nextManifest: WordPackManifest = {
                version: 1,
                packs: [...manifest.packs, pack],
            };
            const path = wordPackFilePath(imeSettings.schema, id);
            await fs.writeWholeFile(path, encodeWordPack(entries));
            await fs.writeWholeFile(wordPacksManifestPath(imeSettings.schema), encodeWordPackManifest(nextManifest));
            setWordPacks(nextManifest.packs);
            await sendMessage("ReloadRime");
        } catch (ex) {
            setWordPackError($$("word_pack_import_error") + String(ex));
        } finally {
            setWordPackImporting(false);
        }
    }

    async function toggleWordPackEnabled(id: string, enabled: boolean) {
        setWordPackError(null);
        try {
            const manifest = await readWordPackManifest(imeSettings.schema);
            const nextManifest: WordPackManifest = {
                version: 1,
                packs: manifest.packs.map(pack => pack.id === id
                    ? { ...pack, enabled, updatedAt: Date.now() }
                    : pack),
            };
            await writeWordPackManifest(imeSettings.schema, nextManifest);
            setWordPacks(nextManifest.packs);
            await sendMessage("ReloadRime");
        } catch (ex) {
            setWordPackError($$("word_pack_import_error") + String(ex));
        }
    }

    async function removeWordPack(id: string) {
        setWordPackError(null);
        try {
            const fs = await getFs();
            const manifest = await readWordPackManifest(imeSettings.schema);
            const nextManifest: WordPackManifest = {
                version: 1,
                packs: manifest.packs.filter(pack => pack.id !== id),
            };
            await fs.delPath(wordPackFilePath(imeSettings.schema, id));
            await fs.writeWholeFile(wordPacksManifestPath(imeSettings.schema), encodeWordPackManifest(nextManifest));
            setWordPacks(nextManifest.packs);
            await sendMessage("ReloadRime");
        } catch (ex) {
            setWordPackError($$("word_pack_import_error") + String(ex));
        }
    }

    // Legacy (undefined) = all downloaded schemas are enabled.
    // Active schema is always implicitly enabled regardless of the list.
    function isSchemaEnabled(id: string): boolean {
        if (id === imeSettings.schema) return true;
        if (!imeSettings.enabledSchemas) return true;
        return imeSettings.enabledSchemas.includes(id);
    }

    function toggleSchemaEnabled(id: string, enabled: boolean) {
        // Materialize the list from current local schemas on first toggle-off.
        const base = imeSettings.enabledSchemas ?? localSchemaList.slice();
        const next = enabled
            ? _.uniq([...base, id])
            : base.filter(x => x !== id);
        changeSettings({ enabledSchemas: next });
    }

    // Called at the end of each install path (download / convert / import).
    // Auto-enables the new schema only if the user has already opted into explicit enable lists.
    function setActiveSchemaOnInstall(id: string) {
        const nextEnabled = imeSettings.enabledSchemas
            ? _.uniq([...imeSettings.enabledSchemas, id])
            : undefined;
        changeSettings({ schema: id, ...(nextEnabled ? { enabledSchemas: nextEnabled } : {}) });
    }

    let engineStatusString: string = $$("rime_engine_not_started");
    let engineColor = "error.main";
    if (engineStatus.loading) {
        engineStatusString = $$("rime_engine_starting");
        engineColor = "warning.main";
    } else if (engineStatus.loaded) {
        engineStatusString = $$("rime_engine_ready");
        engineColor = "success.main";
    }

    const kMinPageSize = 3, kMaxPageSize = 9;
    function currentSchemaInfo(): SchemaDescription | null {
        return schemaList.schemas.find((x) => x.id == imeSettings.schema) ?? null;
    }

    async function addSelfDefinedSchema(id: string, name: string, description: string, website: string, realName: string) {
        const selfDefinedSchema = await getSelfDefinedSchemaList();
        const item: SchemaDescription = { id, name, description, website, realName, user: true };
        const result = selfDefinedSchema.filter(el => el.id != id);
        result.push(item);
        await chrome.storage.local.set({ "selfDefinedSchema": result });
        await loadSchemaList();
    }

    async function removeSchema(id: string) {
        try {
            if (localSchemaList.length < 2) {
                setFetchListError($$("error_last_schema"));
                return;
            }

            if (imeSettings.schema === id) {
                return;
            }

            // Delete the schema directory and all its contents
            const fs = await getFs();
            const schemaPath = `/root/${id}`;
            await fs.deleteDirectory(schemaPath);

            // Run garbage collection to remove unused blobs
            await fs.collectGarbage();

            // Remove from self-defined schema list if it exists there
            const selfDefinedSchema = await getSelfDefinedSchemaList();
            if (selfDefinedSchema.some(el => el.id === id)) {
                await chrome.storage.local.set({ selfDefinedSchema: selfDefinedSchema.filter(el => el.id !== id) });
            }

            // Persist the enabledSchemas update immediately (bypassing the dirty-snackbar
            // path) so the tray refresh triggered below sees the correct state.
            if (imeSettings.enabledSchemas) {
                const next = imeSettings.enabledSchemas.filter(x => x !== id);
                if (next.length !== imeSettings.enabledSchemas.length) {
                    const updated = { ...imeSettings, enabledSchemas: next };
                    await chrome.storage.sync.set({ settings: updated });
                    setImeSettings(updated);
                }
            }

            // Request an immediate tray refresh. This covers all paths – including
            // non-self-defined schemas and legacy mode (enabledSchemas: undefined) –
            // without waiting for the loadSchemaList() network round-trip.
            await sendMessage("RefreshImeMenu");

            await loadLocalSchemaList();
            await loadSchemaList();
        } catch (ex) {
            console.error("Error removing schema:", ex);
            setFetchListError($$("error_removing_schema") + String(ex));
        }
    }

    async function getSelfDefinedSchemaList(): Promise<SchemaDescription[]> {
        const l = await chrome.storage.local.get(["selfDefinedSchema"]) as { selfDefinedSchema?: SchemaDescription[] };
        console.log("selfDefinedSchema", l.selfDefinedSchema);
        return l.selfDefinedSchema ?? [];
    }

    async function convertPersonalSchema(repo: string='', schema_id: string='', force: boolean=false, convert_schema_id: string='') {
        setFetchListError(null);
        try {
            if (convert_schema_id) {
                setDownloadSchemaId(convert_schema_id);
            } else {
                setDownloadSchemaId(fydeosUserDefinedSchema);
            }

            setDownloadProgress(5);

            const fetchInit: RequestInit = { cache: "no-cache" };

            const finalRepo = repo || personalRepoURL;
            const finalSchemaId = schema_id || personalRepoSchemaId;

            if (!finalRepo || !finalSchemaId) {
                setFetchListError($$("error_form"));
                return;
            }

            const data = await fetch(kConventerUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ repo: finalRepo, schema_id: finalSchemaId, force }),
            }).then(x => x.json()) as ConverterResponse;

            if (data['status'] != 'complete') {
                setFetchListError($$("error_downloading_schema") + data['message']);
                return;
            }

            const update = true;
            const id = data['schema_id'];
            // [to-do] do not with merge with downloadSchema, there will be more features soon.
            setDownloadProgress(10);

            const schemaBasePath = `/root/${id}`;
            const kRepoUrl = kConventerUrl + "/schema/"+id;
            const schemaFile = `build/${id}.schema.yaml`;
            const schemaYaml: string = await fetch(`${kRepoUrl}/${schemaFile}`, fetchInit).then(x => x.text());
            const schema = parse(schemaYaml);

            const dependencies: Set<string> = new Set();

            if (schemaYaml.includes("lua_")) {
                dependencies.add(`shared/${id}.rime.lua`);
            }
            
            if (schema.engine?.filters) {
                for (const t of schema.engine.filters) {
                    const tn = t.split("@");
                    if (tn[0] == "simplifier") {
                        const opencc = schema[tn[1] ?? "simplifier"];
                        const configPath = `shared/opencc/${opencc?.opencc_config ?? "t2s.json"}`;
                        dependencies.add(configPath);
                        const opencc_config = await fetch(`${kRepoUrl}/${configPath}`, fetchInit).then(x => x.text());
                        const config = JSON.parse(opencc_config) as OpenCcConfig;

                        function parseDict(dict: OpenCcDict) {
                            if (dict.type === 'ocd2' || dict.type === 'text') {
                                dependencies.add(`shared/opencc/${dict.file}`);
                            } else if (dict.type === 'group') {
                                dict.dicts.forEach(parseDict);
                            }
                        }

                        if (config.segmentation && config.segmentation.dict) {
                            parseDict(config.segmentation.dict);
                        }

                        if (config.conversion_chain) {
                            config.conversion_chain.forEach((step: { dict?: OpenCcDict }) => {
                                if (step.dict) {
                                    parseDict(step.dict);
                                }
                            });
                        }
                    }
                }
            }

            if (schema.engine?.translators) {
                for (const t of schema.engine.translators) {
                    const tn = t.split("@");
                    // Only these two use a dictionary
                    const translators = ["script_translator", "table_translator", "reverse_lookup_translator"];
                    if (translators.includes(tn[0])) {
                        const ns = tn[1] ?? "translator";
                        const dictName: string = schema[ns].dictionary;
                        if (!dictName) {
                            continue;
                        }
                        const prismName: string = schema[ns].prism ?? dictName;

                        dependencies.add(`build/${dictName}.table.bin`);
                        dependencies.add(`build/${dictName}.reverse.bin`);
                        dependencies.add(`build/${prismName}.prism.bin`);
                    }
                }
            }
            if (schema.grammar?.language) {
                dependencies.add(`shared/${schema.grammar.language}.gram`);
            }

            const kPhase1Weight = 30;
            const phase2Files = [];
            const phase2Sizes = [];
            let phase1Progress = 0;

            const fs = await getFs();
            // Phase 1: Download small files and get size of big files
            for (const f of dependencies) {
                if (await fs.readEntry(`${schemaBasePath}/${f}`) && !update) {
                    // file already exists
                    console.log(`${f} already exists, skipped`);
                } else {
                    const controller = new AbortController();
                    const res = await fetch(`${kRepoUrl}/${f}`, { signal: controller.signal, ...fetchInit });
                    const sizeHeader = res.headers.get('Content-Length');
                    const size = sizeHeader ? parseInt(sizeHeader, 10) : Number.NaN;
                    if ((size && size < 70 * 1024) ||
                        // If response is gzipped, size = NaN
                        isNaN(size)
                    ) {
                        const buf = await res.arrayBuffer();
                        fs.writeWholeFile(`${schemaBasePath}/${f}`, new Uint8Array(buf));
                        console.log("Downloaded", f);
                    } else {
                        phase2Files.push(f);
                        phase2Sizes.push(size);
                        controller.abort();
                        console.log("Checked", f, `Size = ${size}`);
                    }
                }
                phase1Progress++;
                setDownloadProgress(kPhase1Weight * phase1Progress / dependencies.size);
            }

            // Phase 2: Download big files
            let downloadedSize = 0;
            let phase2LastProgress = 0;
            const phase2TotalSize = _.sum(phase2Sizes);
            for (let i = 0; i < phase2Files.length; i++) {
                const f = phase2Files[i];
                const res = await fetch(`${kRepoUrl}/${f}`, fetchInit);
                const reader = res.body?.getReader();
                if (!reader) {
                    throw new Error(`Missing response body for ${f}`);
                }
                const buf = new ArrayBuffer(phase2Sizes[i]);
                let offset = 0;
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    const chunk = new Uint8Array(buf, offset, value.length);
                    chunk.set(new Uint8Array(value));
                    offset += value.length;
                    downloadedSize += value.length;
                    const newProgress = kPhase1Weight + (kTotalProgress - kPhase1Weight) * downloadedSize / phase2TotalSize;
                    if (newProgress - phase2LastProgress > 0.5) {
                        setDownloadProgress(newProgress);
                        phase2LastProgress = newProgress;
                    }
                }
                fs.writeWholeFile(`${schemaBasePath}/${f}`, new Uint8Array(buf));
                console.log("Downloaded", f);
            }

            // Schema should be the last file to be written, in case an error is encountered while downloading
            await fs.writeWholeFile(`${schemaBasePath}/${schemaFile}`, new TextEncoder().encode(schemaYaml));
            await addSelfDefinedSchema(id, schema.schema.name, schema.schema.description, data['repo'], finalSchemaId);
            setActiveSchemaOnInstall(id);
        } catch (ex) {
            console.log(ex);
            setFetchListError($$("error_downloading_schema") + 'repo conf error');
        } finally {
            await loadLocalSchemaList();
            setDownloadSchemaId(null);
        }
    }

    async function downloadSchema(id: string, update: boolean = false) {
        setFetchListError(null);
        try {
            const fetchInit: RequestInit = { cache: "no-cache" };
            setDownloadSchemaId(id);
            setDownloadProgress(0);

            const schemaBasePath = `/root/${id}`;
            const schemaFile = `build/${id}.schema.yaml`;
            const schemaYaml: string = await fetch(`${kRepoUrl}/${schemaFile}`, fetchInit).then(x => x.text());
            const schema = parse(schemaYaml);


            const dependencies: Set<string> = new Set();

            if (schemaYaml.includes("lua_")) {
                dependencies.add(`shared/${id}.rime.lua`);
            }

            if (schema.engine?.filters) {
                for (const t of schema.engine.filters) {
                    const tn = t.split("@");
                    if (tn[0] == "simplifier") {
                        const opencc = schema[tn[1] ?? "simplifier"];
                        const configPath = `shared/opencc/${opencc?.opencc_config ?? "t2s.json"}`;
                        dependencies.add(configPath);
                        const opencc_config = await fetch(`${kRepoUrl}/${configPath}`, fetchInit).then(x => x.text());
                        const config = JSON.parse(opencc_config) as OpenCcConfig;

                        function parseDict(dict: OpenCcDict) {
                            if (dict.type === 'ocd2' || dict.type === 'text') {
                                dependencies.add(`shared/opencc/${dict.file}`);
                            } else if (dict.type === 'group') {
                                dict.dicts.forEach(parseDict);
                            }
                        }

                        if (config.segmentation && config.segmentation.dict) {
                            parseDict(config.segmentation.dict);
                        }

                        if (config.conversion_chain) {
                            config.conversion_chain.forEach((step: { dict?: OpenCcDict }) => {
                                if (step.dict) {
                                    parseDict(step.dict);
                                }
                            });
                        }
                    }
                }
            }

            if (schema.engine?.translators) {
                for (const t of schema.engine.translators) {
                    const tn = t.split("@");
                    // Only these two use a dictionary
                    const translators = ["script_translator", "table_translator", "reverse_lookup_translator"];
                    if (translators.includes(tn[0])) {
                        const ns = tn[1] ?? "translator";
                        const dictName: string = schema[ns].dictionary;
                        if (!dictName) {
                            continue;
                        }
                        const prismName: string = schema[ns].prism ?? dictName;

                        dependencies.add(`build/${dictName}.table.bin`);
                        dependencies.add(`build/${dictName}.reverse.bin`);
                        dependencies.add(`build/${prismName}.prism.bin`);
                    }
                }
            }
            if (schema.grammar?.language) {
                dependencies.add(`shared/${schema.grammar.language}.gram`);
            }

            const kPhase1Weight = 30;
            const phase2Files = [];
            const phase2Sizes = [];
            let phase1Progress = 0;

            const fs = await getFs();
            // Phase 1: Download small files and get size of big files
            for (const f of dependencies) {
                if (await fs.readEntry(`${schemaBasePath}/${f}`) && !update) {
                    // file already exists
                    console.log(`${f} already exists, skipped`);
                } else {
                    const controller = new AbortController();
                    const res = await fetch(`${kRepoUrl}/${f}`, { signal: controller.signal, ...fetchInit });
                    const sizeHeader = res.headers.get('Content-Length');
                    const size = sizeHeader ? parseInt(sizeHeader, 10) : Number.NaN;
                    if ((size && size < 70 * 1024) ||
                        // If response is gzipped, size = NaN
                        isNaN(size)
                    ) {
                        const buf = await res.arrayBuffer();
                        fs.writeWholeFile(`${schemaBasePath}/${f}`, new Uint8Array(buf));
                        console.log("Downloaded", f);
                    } else {
                        phase2Files.push(f);
                        phase2Sizes.push(size);
                        controller.abort();
                        console.log("Checked", f, `Size = ${size}`);
                    }
                }
                phase1Progress++;
                setDownloadProgress(kPhase1Weight * phase1Progress / dependencies.size);
            }

            // Phase 2: Download big files
            let downloadedSize = 0;
            let phase2LastProgress = 0;
            const phase2TotalSize = _.sum(phase2Sizes);
            for (let i = 0; i < phase2Files.length; i++) {
                const f = phase2Files[i];
                const res = await fetch(`${kRepoUrl}/${f}`, fetchInit);
                const reader = res.body?.getReader();
                if (!reader) {
                    throw new Error(`Missing response body for ${f}`);
                }
                const buf = new ArrayBuffer(phase2Sizes[i]);
                let offset = 0;
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    const chunk = new Uint8Array(buf, offset, value.length);
                    chunk.set(new Uint8Array(value));
                    offset += value.length;
                    downloadedSize += value.length;
                    const newProgress = kPhase1Weight + (kTotalProgress - kPhase1Weight) * downloadedSize / phase2TotalSize;
                    if (newProgress - phase2LastProgress > 0.5) {
                        setDownloadProgress(newProgress);
                        phase2LastProgress = newProgress;
                    }
                }
                fs.writeWholeFile(`${schemaBasePath}/${f}`, new Uint8Array(buf));
                console.log("Downloaded", f);
            }
            // Schema should be the last file to be written, in case an error is encountered while downloading
            await fs.writeWholeFile(`${schemaBasePath}/${schemaFile}`, new TextEncoder().encode(schemaYaml));
            setActiveSchemaOnInstall(id);
        } catch (ex) {
            console.log(ex);
            setFetchListError($$("error_downloading_schema") + String(ex));
        } finally {
            await loadLocalSchemaList();
            setDownloadSchemaId(null);
        }
    }

    async function importCompiledSchema(zipFile: File) {
        setFetchListError(null);
        try {
            setDownloadSchemaId('importing');
            setDownloadProgress(0);

            const detectedSchema = await detectSchemaInZip(zipFile);
            const predefinedSchema = getPredefinedSchema(detectedSchema.schemaId);
            if (predefinedSchema) {
                setDownloadSchemaId(null);
                setDownloadProgress(0);

                const message = $$("import_predefined_schema_confirm", detectedSchema.schemaId) ||
                    `Schema "${detectedSchema.schemaId}" is already predefined. Import the predefined schema instead?`;
                if (window.confirm(message)) {
                    if (localSchemaList.includes(detectedSchema.schemaId)) {
                        setActiveSchemaOnInstall(detectedSchema.schemaId);
                    } else {
                        await downloadSchema(detectedSchema.schemaId);
                    }
                }
                return;
            }

            const fs = await getFs();
            const result = await importSchemaFromZip(zipFile, fs, {
                onProgress: setDownloadProgress,
            });

            await addSelfDefinedSchema(
                result.schemaId,
                result.schemaName,
                result.schemaDescription,
                '',
                result.schemaId,
            );

            await loadLocalSchemaList();
            setActiveSchemaOnInstall(result.schemaId);
            setDownloadProgress(100);
            console.log(`Schema ${result.schemaId} imported successfully! Total files: ${result.fileCount}`);

            setTimeout(() => setFetchListError(null), 3000);
        } catch (ex) {
            console.error('Import error:', ex);
            setFetchListError($$("error_importing_schema") + ': ' + String(ex));
        } finally {
            await loadLocalSchemaList();
            setDownloadSchemaId(null);
            setDownloadProgress(0);
        }
    }

    const settingsDirtySnackbarActions = (
        <div style={{ padding: '8px' }}>
            <Button color="primary" variant="contained" size="small" onClick={() => loadRime()}>
                {(settingsDirty == SettingsDirtyStatus.Reloading ||
                    // Generally, the snackbar should be invisible if settingsDirty == SettingsDirtyStatus.NotDirty,
                    // so it may seem to be needless to check for NotDirty here.
                    // However, when the settings is just applied, and the disappearance animation is being
                    // played, it will be visible. In this case, we continue to display restarting status to maintain a
                    // consistent user experience (i.e. the button won't jump back to "Save" in animation).
                    settingsDirty == SettingsDirtyStatus.NotDirty) ?
                    $$("rime_engine_starting_button") :
                    $$("save_settings_and_apply_button")
                }
            </Button>
        </div>
    );

    const activeWordPackEntryCount = wordPacks
        .filter(pack => pack.enabled)
        .reduce((sum, pack) => sum + pack.entryCount, 0);
    const manifest = chrome.runtime.getManifest();

    return <ThemeProvider theme={theme}>
        <div className={styles.content}>
            <div style={{ position: 'absolute', top: 30, left: 30 }}>
                <object type="image/svg+xml" data="/logo.svg"></object>
            </div>
            <div className={styles.bgBlock}>
                <div className={styles.leftTop1} />
                <div className={styles.leftTop2} />
                <div className={styles.leftTop3} />
                <div className={styles.rightMid1} />
                <div className={styles.rightMid2} />
            </div>
            <div className={styles.topAnimation}>
                <Animation
                    loop={true}
                    width={500}
                    height={180}
                />
            </div>
            <div className={styles.formGroup}>
                <div className={styles.formBox}>
                    <FormControl className={styles.formControl}>
                        <div className={styles.formLabel}>{$$("select_schema")}{fetchingList ? $$("fetching_schema_list") : ""}</div>
                        <RadioGroup
                            value={imeSettings.schema}
                            onChange={(e, v) => changeSettings({ schema: v })}
                        >
                            <List>
                                {schemaList.schemas.map((schema) =>
                                    <ListItem 
                                        key={schema.id} 
                                        alignItems="flex-start"
                                        style={{ paddingTop: '8px', paddingBottom: '8px' }}
                                    >
                                        <ListItemIcon>
                                            {downloadSchemaId == schema.id ? <CircularProgress variant="determinate" value={downloadProgress} /> :
                                                localSchemaList.includes(schema.id) ?
                                                    <Radio value={schema.id} /> :
                                                    <IconButton onClick={() =>downloadSchema(schema.id)} disabled={downloadSchemaId != null}>
                                                        <CloudDownloadIcon />
                                                    </IconButton>}
                                        </ListItemIcon>
                                        <ListItemText
                                            disableTypography
                                            primary={<div style={{ fontSize: '1rem', fontWeight: localSchemaList.includes(schema.id) ? 500 : 400 }}>
                                                {schema.user ? schema.realName : schema.id } { schema.name }
                                                {localSchemaList.includes(schema.id) && (!schema.user || schema.website) &&
                                                    <Link component="button" underline="hover"
                                                        onClick={() =>  {
                                                            schema.user  ? convertPersonalSchema(schema.website, schema.realName, true, schema.id) : downloadSchema(schema.id, true)
                                                        }}
                                                        style={{ marginLeft: "8px", fontSize: "0.85rem" }}
                                                        disabled={downloadSchemaId != null}>
                                                        {$$("update_schema")}
                                                    </Link>
                                                }
                                                {localSchemaList.includes(schema.id) && (() => {
                                                    const isActive = schema.id === imeSettings.schema;
                                                    return <Link
                                                        component="button"
                                                        underline="hover"
                                                        onClick={() => removeSchema(schema.id)}
                                                        style={{
                                                            marginLeft: "8px",
                                                            fontSize: "0.85rem",
                                                            opacity: isActive ? 0.45 : 1,
                                                            cursor: isActive ? "not-allowed" : undefined,
                                                        }}
                                                        sx={{
                                                            color: isActive ? "primary.main" : "error.main",
                                                        }}
                                                        disabled={downloadSchemaId != null || isActive}>
                                                        {$$("remove_schema")}
                                                    </Link>;
                                                })()}
                                            </div>}
                                            secondary={<Stack direction="column" spacing={0.5} sx={{ mt: 0.5 }}>
                                                <Box sx={{ fontSize: '0.875rem', color: 'text.secondary' }}>
                                                    {schema.description}
                                                    {schema.website &&
                                                        <Link href={schema.website} target="_blank" underline="hover" style={{ marginLeft: "8px" }}>
                                                            {$$("schema_home_page")}
                                                        </Link>
                                                    }
                                                </Box>
                                                {localSchemaList.includes(schema.id) && (
                                                    <FormControlLabel
                                                        control={
                                                            <Switch
                                                                size="small"
                                                                checked={isSchemaEnabled(schema.id)}
                                                                disabled={schema.id === imeSettings.schema}
                                                                onChange={(_, checked) => toggleSchemaEnabled(schema.id, checked)}
                                                                color="primary"
                                                            />
                                                        }
                                                        label={
                                                            <span style={{ fontSize: '0.85rem', color: 'var(--mui-palette-text-secondary, gray)' }}>
                                                                {$$("enable_schema_hint")}
                                                            </span>
                                                        }
                                                    />
                                                )}
                                            </Stack>}
                                        />
                                    </ListItem>)}
                                <ListItem key="1000" disablePadding>
                                    <ListItemIcon>
                                    {downloadSchemaId == fydeosUserDefinedSchema ? <CircularProgress variant="determinate" value={downloadProgress} /> : <></>}
                                    </ListItemIcon>
                                    <TextField
                                        className={styles.input}
                                        id="filled"
                                        label="GitHub Repo URL"
                                        variant="filled"
                                        onChange={e => {
                                            const v = e.target.value;
                                            setPersonalRepoURL(v);
                                        }}
                                        style={{ width: "400px" }}
                                    />
                                
                                    <TextField
                                        className={styles.input}
                                        id="filled"
                                        label="schema Id"
                                        variant="filled"
                                        onChange={e => {
                                            const v = e.target.value;
                                            setPersonalRepoSchemaId(v);
                                        }}
                                        style={{ width: "150px", marginLeft: "8px" }}
                                    />
                                    <Link component="button" underline="hover"
                                        onClick={() => convertPersonalSchema()}
                                        style={{ marginLeft: "8px" }}
                                        disabled={downloadSchemaId != null}>
                                        {$$("add_schema")}
                                    </Link>
                                </ListItem>
                                <ListItem disablePadding style={{ marginTop: "16px" }}>
                                    <ListItemIcon>
                                        {downloadSchemaId == 'importing' ? <CircularProgress variant="determinate" value={downloadProgress} /> : <></>}
                                    </ListItemIcon>
                                    <input
                                        type="file"
                                        accept=".zip"
                                        id="schema-import-input"
                                        style={{ display: 'none' }}
                                        onChange={async (e) => {
                                            if (e.target.files && e.target.files[0]) {
                                                await importCompiledSchema(e.target.files[0]);
                                                // Reset the input so the same file can be selected again
                                                e.target.value = '';
                                            }
                                        }}
                                    />
                                    <Button
                                        variant="outlined"
                                        startIcon={<CloudUploadIcon />}
                                        onClick={() => document.getElementById('schema-import-input')?.click()}
                                        disabled={downloadSchemaId != null}
                                        size="small"
                                    >
                                        {$$("import_compiled_schema")}
                                    </Button>
                                    <Box sx={{ fontSize: '0.85rem', color: 'text.secondary', marginLeft: '12px' }}>
                                        {$$("import_compiled_schema_hint")}
                                    </Box>
                                </ListItem>
                            </List>
                        </RadioGroup>
                        <p>{fetchListError && <Box sx={{ color: "error.main" }}>{fetchListError}</Box>}</p>
                    </FormControl>
                </div>
            </div>

            <div className={styles.formGroup}>
                <div className={styles.formBox}>
                    <FormControl className={styles.formControl}>
                        <div className={styles.pageSize}>
                            <div className={styles.formLabel}>{$$("candidate_count")}</div>

                            <div style={{ display: 'flex', alignItems: 'center', marginLeft: 'auto' }}>
                                <IconButton onClick={() => {
                                    const s = imeSettings.pageSize ?? kDefaultSettings.pageSize;
                                    if (s > kMinPageSize) { changeSettings({ pageSize: s - 1 }) }
                                }}>
                                    <RemoveIcon />
                                </IconButton>

                                <TextField
                                    className={styles.input}
                                    id="outlined-basic"
                                    variant="outlined"
                                    value={imeSettings.pageSize?.toString() ?? ""}
                                    onChange={e => {
                                        let v = e.target.value;
                                        if (v.length >= 2) {
                                            v = v.substring(v.length - 1);
                                        }
                                        const val = parseInt(v, 10);
                                        if (!isNaN(val) && val >= kMinPageSize && val <= kMaxPageSize) {
                                            changeSettings({ pageSize: val });
                                        } else if (v.length == 0) {
                                            changeSettings({ pageSize: null });
                                        }
                                    }}
                                />

                                <IconButton onClick={() => {
                                    const s = imeSettings.pageSize ?? kDefaultSettings.pageSize;
                                    if (s < kMaxPageSize) { changeSettings({ pageSize: s + 1 }) }
                                }}>
                                    <AddIcon />
                                </IconButton>
                            </div>
                        </div>
                    </FormControl>

                    <FormControl className={styles.formControl} style={{ display: "none" }}>
                        <div className={styles.formLabel}>{$$("candidates_layout")}</div>
                        <FormGroup>
                            <RadioGroup
                                value={imeSettings.horizontal ?? false}
                                onChange={(e) => changeSettings({ horizontal: e.target.value === "true" ? true : false })}
                                name="layoutHorizontal"
                                row
                            >
                                <FormControlLabel
                                    control={<Radio />}
                                    value={false}
                                    label={$$("layout_vertical")}
                                />
                                <FormControlLabel
                                    control={<Radio />}
                                    value={true}
                                    label={$$("layout_horizontal")}
                                />
                            </RadioGroup>
                        </FormGroup>
                    </FormControl>
                </div>
            </div>

            {currentSchemaInfo()?.fuzzy_pinyin && <div className={styles.formGroup}>
                <div className={styles.formBox}>
                    <FormControl className={styles.formControl}>
                        <div className={styles.formLabel}>{$$("fuzzy_pinyin")}</div>
                        <FormGroup row>
                            {
                                kFuzzyMap.map((fuzzy) =>
                                    <FormControlLabel
                                        control={
                                            <Checkbox
                                                value={fuzzy.value}
                                                name={fuzzy.label}
                                                checked={imeSettings.algebraList.includes(fuzzy.value)}
                                                onChange={async (e) => changeFuzzy(e.target.checked, e.target.value)}
                                            />
                                        }
                                        label={fuzzy.label}
                                        key={fuzzy.value}
                                    />
                                )
                            }
                        </FormGroup>
                    </FormControl>
                </div>
            </div>}

            <div className={styles.formGroup}>
                <div className={styles.formBox}>
                    <FormControl className={styles.formControl}>
                        <Stack
                            direction="row"
                            alignItems="center"
                            justifyContent="space-between"
                            spacing={2}
                            sx={{ mb: 1.25 }}
                        >
                            <Stack direction="row" alignItems="center" spacing={1.25} sx={{ minWidth: 0 }}>
                                <Box
                                    sx={{
                                        width: 34,
                                        height: 34,
                                        borderRadius: 2,
                                        display: 'grid',
                                        placeItems: 'center',
                                        color: 'primary.main',
                                        backgroundColor: 'rgba(228, 0, 70, 0.08)',
                                        border: '1px solid rgba(228, 0, 70, 0.12)',
                                        flex: '0 0 auto',
                                    }}
                                >
                                    <LibraryBooksOutlinedIcon fontSize="small" />
                                </Box>
                                <Box sx={{ minWidth: 0 }}>
                                    <div className={styles.formLabel} style={{ marginBottom: 0 }}>
                                        {$$("word_pack_section_title")}
                                    </div>
                                    {wordPacks.length > 0 && (
                                        <Box sx={{ fontSize: '0.78rem', color: 'text.secondary', mt: 0.25 }}>
                                            {$$("word_pack_active_entry_count", String(activeWordPackEntryCount))}
                                        </Box>
                                    )}
                                </Box>
                            </Stack>
                            {wordPacks.length > 0 && (
                                <Chip
                                    size="small"
                                    variant="outlined"
                                    label={`${wordPacks.filter(pack => pack.enabled).length}/${wordPacks.length}`}
                                    sx={{
                                        height: 24,
                                        borderColor: 'rgba(228, 0, 70, 0.24)',
                                        color: 'primary.main',
                                        backgroundColor: 'rgba(228, 0, 70, 0.04)',
                                        fontWeight: 500,
                                    }}
                                />
                            )}
                        </Stack>
                        <Box sx={{ fontSize: '0.875rem', color: 'text.secondary', mb: 1.5 }}>
                            {$$("word_pack_hint")}
                        </Box>
                        {wordPacks.length > 0 ? (
                            <Box
                                sx={{
                                    mb: 1.5,
                                    border: '1px solid rgba(0, 0, 0, 0.08)',
                                    borderRadius: 2,
                                    overflow: 'hidden',
                                    backgroundColor: 'rgba(255, 255, 255, 0.72)',
                                }}
                            >
                                <List dense disablePadding sx={{ py: 0 }}>
                                    {wordPacks.map((pack) => (
                                        <ListItem
                                            key={pack.id}
                                            divider
                                            sx={{
                                                px: 1.5,
                                                py: 1.15,
                                                gap: 1.5,
                                                transition: 'background-color 120ms ease',
                                                '&:last-child': { borderBottom: 0 },
                                                '&:hover': { backgroundColor: 'rgba(228, 0, 70, 0.035)' },
                                            }}
                                        >
                                            <Box
                                                sx={{
                                                    width: 8,
                                                    height: 38,
                                                    borderRadius: 1,
                                                    backgroundColor: pack.enabled
                                                        ? 'primary.main'
                                                        : 'rgba(0, 0, 0, 0.18)',
                                                    flex: '0 0 auto',
                                                }}
                                            />
                                            <ListItemText
                                                primary={pack.name}
                                                secondary={$$("word_pack_entry_count", String(pack.entryCount))}
                                                primaryTypographyProps={{
                                                    sx: {
                                                        fontSize: '0.92rem',
                                                        fontWeight: 600,
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                        whiteSpace: 'nowrap',
                                                        maxWidth: 360,
                                                    },
                                                }}
                                                secondaryTypographyProps={{
                                                    sx: {
                                                        fontSize: '0.78rem',
                                                        color: 'text.secondary',
                                                        mt: 0.2,
                                                    },
                                                }}
                                                sx={{ minWidth: 0, my: 0 }}
                                            />
                                            <Stack direction="row" spacing={1} alignItems="center" sx={{ ml: 'auto' }}>
                                                <Chip
                                                    size="small"
                                                    label={pack.enabled ? $$("word_pack_enabled") : $$("word_pack_disabled")}
                                                    sx={{
                                                        height: 24,
                                                        minWidth: 76,
                                                        fontSize: '0.75rem',
                                                        fontWeight: 500,
                                                        color: pack.enabled ? 'primary.main' : 'text.secondary',
                                                        backgroundColor: pack.enabled
                                                            ? 'rgba(228, 0, 70, 0.08)'
                                                            : 'rgba(0, 0, 0, 0.05)',
                                                    }}
                                                />
                                                <Switch
                                                    size="small"
                                                    checked={pack.enabled}
                                                    onChange={(_, checked) => toggleWordPackEnabled(pack.id, checked)}
                                                    disabled={wordPackImporting}
                                                    inputProps={{ 'aria-label': pack.enabled ? $$("word_pack_enabled") : $$("word_pack_disabled") }}
                                                />
                                                <Tooltip title={$$("word_pack_remove_button")}>
                                                    <span>
                                                        <IconButton
                                                            aria-label={$$("word_pack_remove_button")}
                                                            onClick={() => removeWordPack(pack.id)}
                                                            disabled={wordPackImporting}
                                                            color="error"
                                                            size="small"
                                                            sx={{
                                                                border: '1px solid rgba(211, 47, 47, 0.16)',
                                                                backgroundColor: 'rgba(211, 47, 47, 0.04)',
                                                                '&:hover': {
                                                                    backgroundColor: 'rgba(211, 47, 47, 0.08)',
                                                                },
                                                            }}
                                                        >
                                                            <DeleteOutlineIcon fontSize="small" />
                                                        </IconButton>
                                                    </span>
                                                </Tooltip>
                                            </Stack>
                                        </ListItem>
                                    ))}
                                </List>
                            </Box>
                        ) : (
                            <Box
                                sx={{
                                    mb: 1.5,
                                    p: 2,
                                    borderRadius: 2,
                                    border: '1px dashed rgba(228, 0, 70, 0.28)',
                                    backgroundColor: 'rgba(228, 0, 70, 0.035)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 1.5,
                                }}
                            >
                                <Box
                                    sx={{
                                        width: 32,
                                        height: 32,
                                        borderRadius: 2,
                                        display: 'grid',
                                        placeItems: 'center',
                                        color: 'primary.main',
                                        backgroundColor: 'rgba(255, 255, 255, 0.86)',
                                        border: '1px solid rgba(228, 0, 70, 0.14)',
                                        flex: '0 0 auto',
                                    }}
                                >
                                    <CloudUploadIcon fontSize="small" />
                                </Box>
                                <Box sx={{ fontSize: '0.875rem', color: 'text.secondary' }}>
                                {$$("word_pack_empty_list")}
                                </Box>
                            </Box>
                        )}
                        <Stack direction="row" spacing={1} alignItems="center" justifyContent="flex-end">
                            <input
                                type="file"
                                accept=".txt,.tsv"
                                id="word-pack-import-input"
                                style={{ display: 'none' }}
                                onChange={async (e) => {
                                    if (e.target.files && e.target.files[0]) {
                                        await importWordPack(e.target.files[0]);
                                        e.target.value = '';
                                    }
                                }}
                            />
                            <Button
                                variant={wordPacks.length > 0 ? "outlined" : "contained"}
                                startIcon={wordPackImporting ? <CircularProgress size={16} /> : <CloudUploadIcon />}
                                onClick={() => document.getElementById('word-pack-import-input')?.click()}
                                disabled={wordPackImporting}
                                size="small"
                            >
                                {$$("word_pack_import_button")}
                            </Button>
                        </Stack>
                        {wordPackError && (
                            <Box
                                sx={{
                                    color: 'error.main',
                                    fontSize: '0.875rem',
                                    mt: 1,
                                    p: 1,
                                    borderRadius: 1.5,
                                    backgroundColor: 'rgba(211, 47, 47, 0.06)',
                                    border: '1px solid rgba(211, 47, 47, 0.12)',
                                }}
                            >
                                {wordPackError}
                            </Box>
                        )}
                    </FormControl>
                </div>
            </div>

            <div className={styles.formGroup}>
                <div className={styles.formBox}>
                    <FormControl className={styles.formControl}>
                        <div className={styles.formLabel}>{$$("rime_engine_logs")}</div>
                        <div className={styles.formLabel}>{$$("rime_engine_status")}
                            <Box sx={{ color: engineColor, display: 'inline' }}> {engineStatusString}</Box>
                        </div>
                        <RimeLogDisplay />
                        <div className={styles.formLabel} style={{ marginTop: "10px" }}>
                            <FileEditorButton onEdit={() => setSettingsDirty(SettingsDirtyStatus.Dirty)} />
                        </div>
                    </FormControl>
                </div>
            </div>

            <div className={styles.footer}>
                {manifest.name} v{manifest.version}
                <Link href={$$("privacy_statement_url")} target="_blank" underline="hover" style={{ marginLeft: "5px" }}>
                    {$$("privacy_statement")}
                </Link>
                <Link href="https://github.com/FydeOS/fydeRhythm" target="_blank" underline="hover" style={{ marginLeft: "5px" }}>
                    {$$("open_source")}
                </Link>
                <br />
                FydeOS is made possible by gentle souls with real ❤️
            </div>

            <Snackbar
                anchorOrigin={{
                    vertical: 'bottom',
                    horizontal: 'center',
                }}
                open={settingsDirty == SettingsDirtyStatus.Dirty || settingsDirty == SettingsDirtyStatus.Reloading}
                message={$$("settings_changed_snackbar")}
                action={settingsDirtySnackbarActions}
            />
        </div>
    </ThemeProvider>
}

export default OptionsPage;
