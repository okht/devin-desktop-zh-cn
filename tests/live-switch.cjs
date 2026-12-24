// Run against an installation of this release: node tests/live-switch.cjs <resources/app>
// Only isolated in-memory preferences and documents are used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");
const app = path.resolve(process.argv[2]);
const version = JSON.parse(fs.readFileSync(path.join(app, "product.json"))).windsurfVersion;
const build = {
    "3.12.17": {service: "R7t", decorator: "I", fileId: 25830, init: "wu", engine: "Cu"},
    "3.14.30819": {service: "B7t", decorator: "I", fileId: 25834, init: "nd", engine: "td", languages: "pd"},
    "3.18.2": {service: "zHi", decorator: "C", fileId: 33167, init: "Od", engine: "Dd", languages: "Nd"},
}[version];
assert(build, "No test configuration for " + version);
const root = path.resolve(__dirname, "..");
const resources = version === "3.12.17" ? root : path.join(root, "builds", version);
const manifest = JSON.parse(fs.readFileSync(path.join(resources, "manifest.json")));
const workbench = path.join(app, "out/vs/workbench");
const target = new EventTarget();
let phase = 0;
let selection = "en";
const original = new Map();
Object.assign(globalThis, {
    document: {documentElement: {lang: "en"}},
    localStorage: {getItem: k => original.get(k) ?? null, setItem: (k, v) => original.set(k, v)},
    addEventListener: target.addEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    _VSCODE_NLS_LANGUAGE: "en",
});

async function main() {
    const runtime = await import(pathToFileURL(path.join(workbench, "devin-live-language.js")));
    const {messages} = await import(pathToFileURL(path.join(workbench, "devin-live-messages.js")));
    assert.deepEqual(messages.en, JSON.parse(fs.readFileSync(path.join(app, "out/nls.messages.json"))));
    assert.equal(messages.en.length, messages["zh-cn"].length);
    globalThis._VSCODE_NLS_MESSAGES = messages.en;
    const source = fs.readFileSync(path.join(workbench, "workbench.desktop.main.js"), "utf8");
    const serviceName = build.service;
    const before = serviceName + "=class", after = ";" + serviceName + "=" + build.decorator + "(";
    assert(source.includes(before) && source.includes(after));
    const definition = source.slice(source.indexOf(before) + serviceName.length + 1, source.indexOf(after));
    const mainCode = fs.readFileSync(path.join(app, "out/mainImpl.js"), "utf8");
    const method = mainCode.slice(mainCode.indexOf("async setLiveDisplayLocale(id)"), mainCode.indexOf("async updateMenubar(e,t)"));
    const menuContext = { dictionary: messages, schedule: 0 };
    const menu = vm.runInNewContext("({" + method.replace('await import("./vs/workbench/devin-live-messages.js")', "({messages:dictionary})") + "})", menuContext);
    menu.menubar = {scheduleUpdateMenu() { menuContext.schedule++; }};
    const localeErrors = [];
    const serviceClass = vm.runInNewContext("(" + definition + ")", {
        __devinSelectLanguage: runtime.selectLanguage, yM: JSON.parse, IM: JSON.parse, f2: JSON.parse
    });
    const editing = { async write(uri, entries) {
        assert.equal(uri, "fixture"); assert.equal(entries[0].path.join("."), "locale");
        await Promise.resolve(); selection = entries[0].value;
    }};
    const service = new serviceClass(editing, {argvResource: "fixture"}, {error: e => localeErrors.push(e)},
        null, null, null, null, {read: async () => ({value: "{}"})}, null,
        {confirm() { throw Error("Unexpected restart prompt"); }},
        {restart() { throw Error("Unexpected process restart"); }}, {}, menu);
    const label = {nodeType: 1, textContent: "", childElementCount: 0};
    runtime.bindLabel(label, "textContent", build.fileId);
    const changed = runtime.onLanguageChange(() => { phase++; });
    const host = await import(pathToFileURL(path.join(app, manifest.host)));
    host[build.init]();
    const engine = host[build.engine]();
    const languages = ["en", "zh-CN", "ja", "pt", "es", "de"];
    if (version === "3.18.2") languages.push("zh-TW");
    if (build.languages) assert.deepEqual(host[build.languages].map(item => item.code), languages);
    const englishBundle = JSON.stringify(engine.getResourceBundle("en", "translation"));
    async function check(id, caption, labelText) {
        await service.setLocale({id, label: id});
        for (let n = 0; engine.t("nav.newSession") !== caption && n < 20; n++) {
            await new Promise(resolve => setTimeout(resolve, 1));
        }
        assert.equal(engine.t("nav.newSession"), caption);
        assert.equal(selection, id);
        assert.equal(menuContext._VSCODE_NLS_LANGUAGE, id);
        assert.equal(label.textContent, labelText);
        assert.equal(globalThis._VSCODE_NLS_LANGUAGE, id);
        assert.equal(document.documentElement.lang, id === "en" ? "en" : "zh-Hans");
    }
    await check("zh-cn", "新建会话", "文件(&&F)");
    if (version === "3.18.2") {
        assert.equal(engine.t("windowTabs.newTabRight"), "在右侧新建标签页");
        assert.equal(engine.t("planFile.implementInCloud"), "在云端执行计划");
        assert.equal(engine.t("settings.computerUse"), "电脑操作");
        assert.equal(engine.t("checkDetails.humanReviewRecommended", {ns: "review"}), "建议人工审查");
    }
    await check("en", "New session", "&&File");
    assert.equal(phase, 2);
    await Promise.all([service.applyDevinDisplayLanguage("zh-CN"), service.applyDevinDisplayLanguage("en")]);
    assert.equal(selection, "en");
    assert.equal(menuContext._VSCODE_NLS_LANGUAGE, "en");
    label.textContent = "My draft: File";
    await service.applyDevinDisplayLanguage("zh-CN");
    assert.equal(label.textContent, "My draft: File");
    assert.equal(JSON.stringify(engine.getResourceBundle("en", "translation")), englishBundle);
    assert.deepEqual(localeErrors, []);
    assert(menuContext.schedule >= 3);
    changed.dispose();
    console.log("Both language entry points passed, including persistence, fast reversals, native menus, original English and user text.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
