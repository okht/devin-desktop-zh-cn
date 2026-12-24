// Inspect a patched 3.18.2 installation. No running editor, network or real profile required.
// node tests/catalog-318.cjs <resources/app> [extensions-directory]
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const {pathToFileURL} = require("node:url");

const app = path.resolve(process.argv[2]);
const extensions = path.resolve(process.argv[3] || path.join(os.homedir(), ".devin/extensions"));
const root = path.resolve(__dirname, "../builds/3.18.2");
const read = name => JSON.parse(fs.readFileSync(name));
const manifest = read(path.join(root, "manifest.json"));
const sha = data => crypto.createHash("sha256").update(data).digest("hex");
const load = name => import(pathToFileURL(path.join(app, name)));
const acorn = require(path.join(app, "extensions/ms-vscode.js-debug/src/vendor/acorn.js"));
const product = read(path.join(app, "product.json"));
assert.equal(product.commit, manifest.commit);
assert.equal(product.windsurfVersion, manifest.appVersion);

function checkFiles() {
    let parsed = 0;
    for (const row of manifest.files) {
        const name = path.join(row.type === "editor" ? extensions : app, row.path);
        const data = fs.readFileSync(name);
        assert.equal(sha(data), row.localized, row.path);
        if (name.endsWith(".js")) {
            try {
                acorn.parse(data.toString("utf8"), {ecmaVersion: "latest", sourceType: "module", allowHashBang: true});
            } catch (error) {
                throw Error(row.path + " " + error.message);
            }
            parsed++;
        }
    }
    console.log(manifest.files.length + " checksums and " + parsed + " JavaScript modules passed.");
}

function checkExtensionMessages(messages, mode) {
    const session = mode === "sessions";
    const file = session ? "out/vs/sessions/sessions.desktop.main.js" : "out/vs/workbench/workbench.desktop.main.js";
    const source = fs.readFileSync(path.join(app, file), "utf8");
    const config = manifest.bindings[mode];
    const start = source.indexOf("function __devinScanText(");
    const end = source.indexOf("\n}", start);
    assert(start > 0 && end > start);
    assert(source.includes("e.manifest,e.isBuiltin,__devinScanText(t.translations)"));
    assert(source.includes("__devinDiagnostic(4931,null,\"extensionKind\")"));
    const format = (text, args) => text.replace(/\{(\d+)\}/g, (_, i) => args[i]);
    const fallback = () => "another pack";
    const getText = vm.runInNewContext("(" + source.slice(start, end + 2) + ")", {
        __devinScanMessages: messages, [config.formatter]: format, [config.nls[0]]: fallback,
    });
    const pack = manifest.files.find(row => row.type === "editor");
    const zh = getText({vscode: pack.path});
    const en = getText({});
    for (const locale of ["en", "zh-cn", "en"]) {
        globalThis._VSCODE_NLS_LANGUAGE = locale;
        assert.equal(zh(4931, null, "extensionKind"), format(messages["zh-cn"][4931], ["extensionKind"]));
        assert.equal(en(4931, null, "extensionKind"), format(messages.en[4931], ["extensionKind"]));
    }
    assert.equal(getText({vscode: "other-language-pack/translations/main.i18n.json"}), fallback);
}

function tokens(text) {
    return (text.match(/\{\{[^{}]+}}|<\/?[a-zA-Z0-9][^<>]*?>|\$\{[^{}]*\}|\$\([^()]+\)|\{\d+(?::[^}]*)?\}/g) || []).sort();
}

function links(text) {
    return Array.from(text.matchAll(/\]\(([^\s()]+)(?:\s+"[^"]*")?\)/g), match => match[1]).sort();
}

function checkFormatting(en, zh, key) {
    assert.deepEqual(tokens(zh), tokens(en), key + " interpolation or markup");
    assert.deepEqual(links(zh), links(en), key + " link destinations");
    if (en.trim()) assert(zh.trim(), key);
    if (/\bACUs?\b/.test(en)) assert(/ACU/.test(zh), key + " unit");
    if (/\b(PRs?|[Pp]ull [Rr]equests?)\b/.test(en) && !en.startsWith("{\n")) {
        assert(/拉取请求|合并请求|\bPRs?\b/.test(zh), key + " pull requests");
    }
    assert(!/产品名和数字|无需翻译|电量计|公关活动|交流控制器|安培安培|提取要求|\uFFFD/.test(zh), key);
}

function checkEntries(en, zh, patch, key, count) {
    if (typeof en === "string") {
        assert.equal(typeof zh, "string", key);
        assert.equal(zh, patch ?? en, key);
        checkFormatting(en, zh, key);
        ++count.total;
        if (zh !== en) ++count.translated;
        return;
    }
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), key);
    for (const name of Object.keys(patch ?? {})) assert(Object.hasOwn(en, name), key + "." + name);
    for (const name of Object.keys(en)) checkEntries(en[name], zh[name], patch?.[name], key + "." + name, count);
}

async function main() {
    checkFiles();
    const {messages} = await load("out/vs/workbench/devin-live-messages.js");
    assert.deepEqual(messages.en, read(path.join(app, "out/nls.messages.json")));
    assert.equal(messages["zh-cn"].length, messages.en.length);
    assert.equal(messages.en.length, 35059);
    checkExtensionMessages(messages, "workbench");
    checkExtensionMessages(messages, "sessions");
    messages.en.forEach((en, i) => {
        const zh = messages["zh-cn"][i];
        assert.deepEqual(tokens(zh), tokens(en), "editor formatting at " + i);
        assert.deepEqual(links(zh), links(en), "editor links at " + i);
    });
    const local = new Map();
    Object.assign(globalThis, {
        _VSCODE_NLS_LANGUAGE: "en",
        localStorage: {getItem: k => local.get(k) ?? null, setItem: (k, v) => local.set(k, v)}
    });
    const host = await load(manifest.host);
    host.Od();
    const engine = host.Dd();
    const translations = read(path.join(root, "locales/agent.zh-CN.json"));
    const english = {};
    for (const ns of Object.keys(translations)) {
        english[ns] = structuredClone(engine.getResourceBundle("en", ns));
    }
    // Vite may insert preloads for the original asynchronous language resources.
    globalThis.document = {
        documentElement: {lang: "en"}, getElementsByTagName: () => [], querySelector: () => null,
        createElement: () => ({dataset: {}}), head: {appendChild() {}}
    };
    assert.deepEqual(host.Nd.map(item => item.code), ["en", "zh-CN", "ja", "pt", "es", "de", "zh-TW"]);
    for (const code of ["zh-CN", "zh-TW", "ja", "pt", "es", "de", "en", "zh-CN"]) {
        assert.equal(await host.wd(code), "applied", code);
        assert.equal(engine.language, code);
        for (const ns of Object.keys(translations)) {
            assert(engine.hasResourceBundle(code, ns), code + "/" + ns);
        }
    }
    const count = {total: 0, translated: 0};
    for (const ns of Object.keys(translations)) {
        const en = engine.getResourceBundle("en", ns);
        assert.deepEqual(en, english[ns]);
        checkEntries(en, engine.getResourceBundle("zh-CN", ns), translations[ns], ns, count);
    }
    assert.equal(count.total, 43920);
    const example = bundle => JSON.parse(bundle.analyticsRevamp.productivityPreview.export.formatExample
        .replace(/^[ \t]*\/\/.*$/gm, ""));
    const simplified = engine.getResourceBundle("zh-CN", "translation");
    assert.deepEqual(example(simplified), example(english.translation));
    assert.equal(simplified.deBotSideChat.firstPrompt, english.translation.deBotSideChat.firstPrompt);
    assert(simplified.commandList.placeholder.includes("cd ~/path/to/repo && npm install"));
    console.log("Seven languages and " + messages.en.length + " editor messages passed. " +
        count.translated + " translated and " + (count.total - count.translated) + " inherited strings across both namespaces.");
}
main().catch(error => { console.error(error.message?.slice(0, 500), error.stack?.split("\n").slice(-3)); process.exitCode = 1; });
