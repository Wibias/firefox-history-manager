"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");
const scripts = [
  "lib/patterns.js", "lib/storage.js", "lib/browsing-data-ops.js",
  "lib/history-ops.js", "lib/nsfw-filter.js"
];
function makeEnvironment(initialData = {}, historyEntries = []) {
  const data = structuredClone(initialData);
  const visits = [...historyEntries];
  const event = () => {
    const callbacks = [];
    return {
      callbacks,
      addListener(fn) { callbacks.push(fn); },
      removeListener(fn) { const at = callbacks.indexOf(fn); if (at !== -1) callbacks.splice(at, 1); },
      async emit(...args) { for (const fn of callbacks) await fn(...args); }
    };
  };
  const onChanged = event();
  const calls = { getKeys: [], storageWrites: [], cacheReads: 0, contextRebuilds: 0, alarmsCleared: 0, browsingClears: [] };
  const storage = {
    async get(key) {
      calls.getKeys.push(key);
      if (key === null || key === undefined) return structuredClone(data);
      const keys = typeof key === "string" ? [key] : Array.isArray(key) ? key : Object.keys(key);
      if (keys.some(k => k.startsWith("nsfwDomainList_v") || /^nsfwDomainList_\d/.test(k))) calls.cacheReads++;
      return Object.fromEntries(keys.filter(k => k in data).map(k => [k, structuredClone(data[k])]));
    },
    async set(obj) {
      const changed = {};
      for (const [key, val] of Object.entries(obj)) {
        changed[key] = { oldValue: data[key], newValue: val };
        data[key] = structuredClone(val);
      }
      calls.storageWrites.push(Object.keys(obj));
      // Asynchronous event delivery, like Firefox.
      queueMicrotask(() => { void onChanged.emit(changed, "local"); });
    },
    async remove(keys) {
      const changed = {};
      for (const key of (Array.isArray(keys) ? keys : [keys])) {
        if (key in data) { changed[key] = { oldValue: data[key] }; delete data[key]; }
      }
      if (Object.keys(changed).length) queueMicrotask(() => { void onChanged.emit(changed, "local"); });
    },
    onChanged
  };
  const browser = {
    storage: { local: storage, onChanged },
    permissions: { contains: async () => false, request: async () => false },
    runtime: { getURL: (url) => `moz-extension://test/${url}`, onInstalled: event(), onStartup: event(), onMessage: event(), openOptionsPage() {} },
    history: {
      onVisited: event(),
      async search({ startTime = Date.now() - 86400000, endTime = Infinity, maxResults = 100 }) {
        return visits.filter(v => v.lastVisitTime >= startTime && v.lastVisitTime < endTime)
          .sort((a, b) => b.lastVisitTime - a.lastVisitTime || a.url.localeCompare(b.url))
          .slice(0, maxResults).map(x => ({ ...x }));
      },
      async deleteUrl({ url }) { const index = visits.findIndex(x => x.url === url); if (index !== -1) visits.splice(index, 1); },
      async deleteAll() { visits.splice(0); },
      async deleteRange({ endTime }) { for (let i = visits.length - 1; i >= 0; --i) if (visits[i].lastVisitTime < endTime) visits.splice(i, 1); }
    },
    alarms: { onAlarm: event(), async clear() { calls.alarmsCleared++; }, async create() {} },
    idle: { onStateChanged: event(), setDetectionInterval() {} },
    action: { enable: async () => {}, setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    contextMenus: { onClicked: event(), async removeAll() { calls.contextRebuilds++; }, create() {} },
    tabs: { onUpdated: event(), onActivated: event(), query: async () => [], get: async () => ({ url: "https://normal.test" }) },
    browsingData: { remove: async (opts, types) => calls.browsingClears.push({ opts, types }) },
    downloads: { erase: async () => {} }
  };
  const context = vm.createContext({
    browser, console, crypto, Date, Math, Set, Map, AbortController, DOMException,
    setTimeout, clearTimeout, URL, structuredClone, fetch: async () => { throw Error("network disabled in tests"); }
  });
  for (const file of scripts) vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
  return {
    browser, data, visits, calls, context,
    eval(expression) { return vm.runInContext(expression, context); },
    startBackground() {
      vm.runInContext(fs.readFileSync(path.join(root, "background.js"), "utf8"), context, { filename: "background.js" });
      return vm.runInContext("settingsRefreshQueue", context);
    },
    async drain() { for (let i=0;i<5;i++) { await new Promise(resolve => setImmediate(resolve)); await vm.runInContext("settingsRefreshQueue", context); } }
  };
}

test("normal settings/stats never load large domain chunks", async () => {
  const chunks = Array.from({length: 50000}, (_,i) => `adult-${i}.example`).join("\n");
  const e = makeEnvironment({
    nsfwFilter: { enabled: true, useKeywords: true, listSize: "full" },
    nsfwDomainListMeta: { count: 50000, chunks: 1 },
    nsfwDomainList_0: chunks
  });
  assert.equal((await e.eval("getSettings()")).nsfwFilter.listSize, "full");
  assert.equal(e.calls.cacheReads, 0);
  await e.startBackground();
  await e.drain();
  assert.equal(e.eval("nsfwDomainSet.size"), 50000);
  const loads = e.calls.cacheReads;
  await Promise.all(Array.from({length: 20}, () => e.eval("incrementStats({deletedOnVisit:1})")));
  await e.drain();
  assert.equal(e.data.stats.deletedOnVisit, 20);
  assert.equal(e.calls.cacheReads, loads, "stats must not reload list");
  assert.equal(e.calls.getKeys.filter(keys => keys === null).length, 0, "never get(null)");
  assert.equal(e.calls.contextRebuilds, 1, "context menus only created once");
});

test("stats increments are atomic within background runtime", async () => {
  const e = makeEnvironment();
  await Promise.all(Array.from({length: 120}, () => e.eval("incrementStats({ deletedOnVisit: 1, deletedNsfw: 1 })")));
  assert.equal(e.data.stats.deletedOnVisit, 120);
  assert.equal(e.data.stats.deletedNsfw, 120);
});

test("domain delete reaches oldest entries beyond 1000 newest", async () => {
  const history = Array.from({length:1200}, (_, i) => ({url:`https://normal-${i}.test`,lastVisitTime:100000+i}));
  history.push({url:"https://sub.target.test/old", lastVisitTime:1});
  const e = makeEnvironment({}, history);
  const result = await e.eval('deleteDomainHistory("target.test", {includeSubdomains:true})');
  assert.equal(result.deleted, 1);
  assert.equal(e.visits.some(v => v.url.includes("target.test")), false);
  assert.equal(e.visits.length, 1200);
});

test("NSFW purge reaches oldest entries beyond first 500", async () => {
  const history = Array.from({length:1400}, (_,i)=>({url:`https://safe-${i}.test`,lastVisitTime:10000+i}));
  history.push({url:"https://porn.example/old", lastVisitTime:5});
  const e = makeEnvironment({nsfwFilter:{enabled:true,useKeywords:true}},history);
  const settings = await e.eval("getSettings()");
  const result = await e.eval("purgeNsfwFromHistory")(settings);
  assert.equal(result.deleted,1);
  assert.equal(e.visits.some(v=>v.url.includes("porn.example")),false);
});

test("hundreds of equal-time history entries are not lost at page boundary", async () => {
  const tied = Array.from({length:1300},(_,i)=>({url:`https://target.test/${i}`,lastVisitTime:5000}));
  const other = Array.from({length:1300},(_,i)=>({url:`https://other.test/${i}`,lastVisitTime:6000+i}));
  const e = makeEnvironment({}, [...tied,...other]);
  const result = await e.eval('deleteDomainHistory("target.test")');
  assert.equal(result.deleted,1300);
  assert.equal(e.visits.length,1300);
});

test("full list updates commit new generation and remove old chunks", async () => {
  const e = makeEnvironment({ nsfwDomainListMeta: {count:1,chunks:1},nsfwDomainList_0:"old.example" });
  await e.eval("loadNsfwDomainCache()");
  assert.equal(e.eval("nsfwDomainSet.has('old.example')"),true);
  const domains = new Set(Array.from({length:82001},(_,i)=>`adult${i}.example`));
  const count = await e.eval("saveNsfwDomainCache")(domains,"full");
  assert.equal(count,82001);
  assert.equal(e.data.nsfwDomainListMeta.chunks,3);
  assert.equal(e.data.nsfwDomainListMeta.listSize,"full");
  assert.equal("nsfwDomainList_0" in e.data,false);
  assert.equal(e.eval("nsfwDomainSet.size"),82001);
  e.eval("unloadNsfwDomainCache()");
  const fromDisk = await e.eval("loadNsfwDomainCache()");
  assert.equal(fromDisk,82001);
  assert.equal(e.eval("nsfwDomainSet.has('adult82000.example')"),true);
});

test("old-only cleanup never deletes newer browsingData", async () => {
  const e = makeEnvironment();
  e.browser.permissions.contains = async () => true;
  const settings = await e.eval("getSettings()");
  settings.globalCleanup = {enabled:true, mode:"days",days:30,deleteCookies:true,deleteCache:true,deleteFormData:true};
  const result = await e.eval("runGlobalCleanup")(settings);
  assert.equal(result.browsingDataSkipped,true);
  assert.equal(e.calls.browsingClears.length,0);
  settings.globalCleanup.mode="all";
  const all = await e.eval("runGlobalCleanup")(settings);
  assert.equal(all.browsingDataSkipped,false);
  assert.equal(e.calls.browsingClears.length,1);
  assert.equal(e.calls.browsingClears[0].opts.since,0);
});

test("disabling NSFW frees domain set and re-enabling loads it", async () => {
  const e = makeEnvironment({
    nsfwFilter: {enabled:true,listSize:"full"},
    nsfwDomainListMeta: { count:2,chunks:1 },
    nsfwDomainList_0: "adult1.example\nadult2.example"
  });
  await e.startBackground();
  await e.drain();
  assert.equal(e.eval("nsfwDomainSet.size"),2);
  await e.browser.storage.local.set({nsfwFilter:{enabled:false,listSize:"full"}});
  await e.drain();
  assert.equal(e.eval("nsfwDomainSet.size"),0);
  await e.browser.storage.local.set({nsfwFilter:{enabled:true,listSize:"full"}});
  await e.drain();
  assert.equal(e.eval("nsfwDomainSet.size"),2);
});

test("update to a full list does not reload just-written chunks", async () => {
  const e = makeEnvironment({
    nsfwFilter: { enabled: true, listSize: "full" },
    nsfwDomainListMeta: {chunks:1,count:1,listSize:"full"},
    nsfwDomainList_0: "old.example"
  });
  await e.startBackground();
  await e.drain();
  const readsBefore = e.calls.cacheReads;
  const domains = new Set(Array.from({length:40001},(_,i) => `adult${i}.example`));
  await e.eval("saveNsfwDomainCache")(domains,"full");
  await e.drain();
  assert.equal(e.eval("nsfwDomainSet.size"),40001);
  assert.equal(e.calls.cacheReads,readsBefore,"must reuse downloaded Set, not reload after meta write");
  assert.equal(e.calls.getKeys.filter(k => k === null).length,0);
});

test("explicit change from full to small attempts replacement", async () => {
  const e = makeEnvironment({
    nsfwFilter:{enabled:true,listSize:"full"},
    nsfwDomainListMeta:{chunks:1,count:1,listSize:"full"},
    nsfwDomainList_0:"old.example"
  });
  await e.startBackground();
  await e.drain();
  assert.equal(e.eval("loadedNsfwListSize"),"full");
  // No network is available in this simulated environment. The old list must
  // remain available rather than becoming partially overwritten.
  await e.browser.storage.local.set({nsfwFilter:{enabled:true,listSize:"small"}});
  await e.drain();
  assert.equal(e.eval("nsfwDomainSet.has('old.example')"),true);
  assert.equal(e.data.nsfwDomainListMeta.listSize,"full");
});

test("concurrent rule, import and override operations do not lose updates", async () => {
  const e = makeEnvironment();
  await Promise.all(Array.from({length: 40}, (_,i)=>e.eval(`addAutoDeleteRule("site${i}.test*", "site${i}")`)));
  assert.equal(e.data.autoDeleteRules.length,40);
  const id=e.data.autoDeleteRules[0].id;
  await Promise.all([e.eval("removeAutoDeleteRule")(id),e.eval('importRules({rules:[{pattern:"imported.test*"},{pattern:42}],visitBrowsingOverrides:[{pattern:"imported.test*",keepCookies:true}]})'),e.eval('addAutoDeleteRule("other.test*","Other")'),e.eval('upsertVisitBrowsingOverride("other.test*","Other",{keepCache:true})')]);
  assert.equal(e.data.autoDeleteRules.length,41);
  assert.equal(e.data.autoDeleteRules.some(r=>r.id===id),false);
  assert.equal(e.data.visitBrowsingOverrides.length,2);
});
test("parallel custom domains and stats are retained", async () => {
  const e=makeEnvironment();
  await Promise.all(Array.from({length:20},(_,i)=>e.eval(`addCustomNsfwDomain("custom${i}.test")`)));
  await Promise.all([e.eval('incrementStats({deletedGlobal:1})'),e.eval('saveSettings({stats:{lastGlobalRun:123}})'),e.eval('saveSettings({nsfwFilter:{listEntryCount:321}})')]);
  assert.equal(e.data.nsfwFilter.customDomains.length,20);
  assert.equal(e.data.nsfwFilter.listEntryCount,321);
  assert.equal(e.data.stats.deletedGlobal,1);
  assert.equal(e.data.stats.lastGlobalRun,123);
});
test("oversized filter download is rejected before reading or storing", async () => {
  const e=makeEnvironment();
  await assert.rejects(e.eval('readBoundedListResponse({headers:{get:()=>String(65*1024*1024)},body:{getReader(){throw Error("should not read");}}})'), /Filterliste zu groß/);
  assert.equal(e.calls.storageWrites.length,0);
});

test("domain rules never match a hostname prefix or URL credentials", () => {
  const e = makeEnvironment();
  for (const url of ["https://example.com/", "https://www.example.com/a", "https://example.com:8443/path"]) {
    assert.equal(e.eval("matchesRule")(url, "example.com*"), true);
  }
  for (const url of ["https://example.com.evil.test/", "https://example.com@evil.test/", "https://sub.example.com/"]) {
    assert.equal(e.eval("matchesRule")(url, "example.com*"), false);
  }
  assert.equal(e.eval("hostnameMatchesPattern")("example.com.evil.test", "example.com*"), false);
  assert.equal(e.eval("matchesRule")("https://sub.example.com/a", "*example.com*"), true);
  assert.equal(e.eval("matchesRule")("https://example.com/path/a", "example.com/path*"), true);
  assert.equal(e.eval("matchesRule")("http://[::1]:8080/a", "[::1]*"), true);
});

test("domain removal never requests unscoped cache or form data", async () => {
  const e = makeEnvironment({visitCleanup:{formData:true,cache:true,cookies:true}});
  e.browser.permissions.contains = async () => true;
  const settings = await e.eval("getSettings()");
  assert.equal(settings.visitCleanup.formData, false);
  assert.equal(settings.visitCleanup.cache, false);
  assert.equal(settings.visitCleanup.cookies, true);
  await e.eval('clearDomainBrowsingData("example.test", {formData:true,cache:true,cookies:true})');
  assert.equal(e.calls.browsingClears.length, 1);
  assert.deepEqual(Object.keys(e.calls.browsingClears[0].types), ["cookies"]);
  assert.deepEqual(Array.from(e.calls.browsingClears[0].opts.hostnames), ["example.test","www.example.test"]);
  await e.eval('clearDomainBrowsingData("example.test", {formData:true,cache:true})');
  assert.equal(e.calls.browsingClears.length, 1);
  await e.eval('removeBrowsingDataForHostnames([], {cookies:true})');
  assert.equal(e.calls.browsingClears.length, 1, "empty hostname set must never erase all cookies");
  await e.eval('saveSettings({visitCleanup:{formData:true,cache:true,cookies:true}})');
  assert.equal(e.data.visitCleanup.formData, false);
  assert.equal(e.data.visitCleanup.cache, false);
  await e.eval('removeGlobalBrowsingDataSince(0, {formData:true,cache:true,cookies:true})');
  assert.equal(e.calls.browsingClears.length, 2);
  assert.deepEqual(Object.keys(e.calls.browsingClears[1].types).sort(), ["cache","cookies","formData"]);
});

test("OISD source permission checks allow the granted source without accessing ungranted hosts", async () => {
  const e = makeEnvironment();
  const checked = [];
  e.browser.permissions.contains = async ({origins}) => {
    checked.push(...origins);
    return origins.length === 1 && origins[0] === "https://raw.githubusercontent.com/*";
  };
  assert.equal(await e.eval('hasNsfwNetworkPermission("small")'), true);
  assert.equal(await e.eval('hasNsfwNetworkPermission("full")'), true);
  assert.equal(await e.eval('hasNsfwSourcePermission("https://example.test/")'), false);
  assert.ok(!checked.includes("https://example.test/*"));
  e.eval('globalThis.fetched = []; fetchRemoteText = async url => { fetched.push(url); return "example.test\\n"; };');
  const result = await e.eval('downloadOisdListText("small")');
  assert.equal(result.fromNetwork, true);
  assert.equal(result.source, "https://raw.githubusercontent.com/sjhgvr/oisd/main/domainswild2_nsfw_small.txt");
  assert.equal(e.eval("fetched.length"), 1);
  assert.ok(result.domains.has("example.test"));
});

test("denied OISD network permissions fail closed for the full list", async () => {
  const e = makeEnvironment();
  e.eval('globalThis.networkCalls = 0; fetchRemoteText = async () => { networkCalls++; throw Error("unexpected network request"); };');
  assert.equal(await e.eval('hasNsfwNetworkPermission("full")'), false);
  await assert.rejects(e.eval('downloadOisdListText("full")'), /Netzwerk-Berechtigung/);
  assert.equal(e.eval("networkCalls"), 0);
});

test("manual cleanup previews the saved cutoff without deleting or overpromising other data", async () => {
  const fixtures = [
    { url: "https://old.example/path", lastVisitTime: Date.now() - 10 * 86400000 },
    { url: "https://fresh.example/path", lastVisitTime: Date.now() },
  ];
  const e = makeEnvironment({ globalCleanup: { mode: "days", days: 3, deleteCookies: true } }, fixtures);
  e.browser.permissions.contains = async () => true;
  await e.startBackground();
  const preview = await e.eval("getSettings().then(settings => previewManualCleanup(settings.globalCleanup))");
  assert.deepEqual(Array.from(preview.domains), ["old.example"]);
  assert.equal(preview.scope.cookies, false);
  assert.equal(e.visits.length, 2);
  await assert.rejects(e.eval("executeGlobalCleanup(true)"), /Vorschau/);
  assert.equal(e.visits.length, 2);
  e.context.confirmed = { ...preview.scope, cutoff: preview.scope.cutoff - 1000 };
  await assert.rejects(e.eval("executeGlobalCleanup(true, confirmed)"), /Löschumfang/);
  assert.equal(e.visits.length, 2);
  e.context.confirmed = preview.scope;
  await e.eval("executeGlobalCleanup(true, confirmed)");
  assert.deepEqual(e.visits.map(item => item.url), ["https://fresh.example/path"]);
  assert.equal(e.calls.browsingClears.length, 0);
});

test("a permission change invalidates a confirmed manual cleanup scope", async () => {
  const e = makeEnvironment({ globalCleanup: { mode: "all", deleteCookies: true } },
    [{ url: "https://keep.example", lastVisitTime: 123 }]);
  await e.startBackground();
  e.context.confirmed = (await e.eval("getSettings().then(settings => previewManualCleanup(settings.globalCleanup))")).scope;
  assert.equal(e.context.confirmed.cookies, false);
  e.browser.permissions.contains = async () => true;
  await assert.rejects(e.eval("executeGlobalCleanup(true, confirmed)"), /Löschumfang/);
  assert.equal(e.visits.length, 1);
  assert.equal(e.calls.browsingClears.length, 0);
});

test("visit-rule preview samples both outcomes and writes no history or settings", async () => {
  const date = Date.now();
  const e = makeEnvironment({autoDeleteRules:[{enabled:true,pattern:"block.test*",label:"Block"}]}, [
    {url:"https://block.test/one",lastVisitTime:date},
    {url:"https://keep.test/two",lastVisitTime:date-1}
  ]);
  await e.startBackground();
  const before = e.calls.storageWrites.length;
  const rows = await e.eval("previewVisitRules()");
  assert.deepEqual(Array.from(rows, r => [r.domain,r.willDelete,r.reason]),
    [["block.test",true,"blacklisted"],["keep.test",false,"not-listed"]]);
  assert.equal(e.visits.length,2);
  assert.equal(e.calls.storageWrites.length,before);
});

test("pause protects automatic visits and global cleanup without disabling explicit cleanup", async () => {
  const e = makeEnvironment({automaticPauseUntil:Date.now()+3600000,globalCleanup:{enabled:true,mode:"all"},
    autoDeleteRules:[{enabled:true,pattern:"block.test*"}]}, [{url:"https://block.test/one",lastVisitTime:Date.now()}]);
  await e.startBackground();
  await e.eval('handleVisited({url:"https://block.test/one"})');
  assert.equal((await e.eval("executeGlobalCleanup()")).reason,"paused");
  assert.equal(e.visits.length,1);
  await e.eval("describeManualCleanup(currentSettings.globalCleanup).then(scope=>executeGlobalCleanup(true, scope))");
  assert.equal(e.visits.length,0);
  assert.equal(e.data.stats.lastCleanupSummary.trigger,"manual");
  assert.ok(!JSON.stringify(e.data.stats.lastCleanupSummary).includes("block.test"));
});

test("restoring a rule snapshot does not edit history", async () => {
  const e = makeEnvironment({autoDeleteMode:"blacklist",autoDeleteRules:[]});
  await e.eval('importRules({rules:[{pattern:"example.test"}],autoDeleteMode:"whitelist"})');
  assert.equal(e.data.autoDeleteMode,"whitelist");
  assert.equal(e.data.autoDeleteRules.length,1);
  assert.equal(await e.eval("restoreRuleSnapshot()"),true);
  assert.equal(e.data.autoDeleteMode,"blacklist");
  assert.equal(e.data.autoDeleteRules.length,0);
  assert.equal(e.data.lastRuleSnapshot.mode,"whitelist");
});

test("popup reactivates a disabled rule and replaces its previous scope in one undoable write", async () => {
  const rules = [
    { id: "narrow", enabled: true, pattern: "example.test*" },
    { id: "broad", enabled: false, pattern: "*example.test*", label: "My label" }
  ];
  const e = makeEnvironment({ autoDeleteMode: "whitelist", autoDeleteRules: rules });
  await e.startBackground();
  await e.drain();
  const send = e.browser.runtime.onMessage.callbacks[0];
  const before = e.calls.storageWrites.length;
  await send({ action: "addRule", url: "https://example.test/a", scope: "subdomains",
    pattern: "*example.test*", label: "example.test" });
  assert.deepEqual(e.data.autoDeleteRules, [{ ...rules[1], enabled: true }]);
  assert.equal(e.calls.storageWrites.length - before, 1);
  assert.deepEqual(e.data.lastRuleSnapshot.rules, rules);
  assert.equal(await send({ action: "restoreRuleSnapshot" }), true);
  assert.deepEqual(e.data.autoDeleteRules, rules);
  assert.equal(e.data.autoDeleteMode, "whitelist");
});

test("context menu scope switches and removals are each reversible as one edit", async () => {
  const initial = [{ id: "root", enabled: true, pattern: "example.test*" }];
  const e = makeEnvironment({ autoDeleteRules: initial });
  await e.startBackground();
  await e.drain();
  const click = () => e.browser.contextMenus.onClicked.emit(
    { menuItemId: "hm-auto-delete-site-sub" }, { url: "https://example.test/" });
  await click();
  assert.deepEqual(e.data.autoDeleteRules.map(rule => rule.pattern), ["*example.test*"]);
  assert.deepEqual(e.data.lastRuleSnapshot?.rules, initial);
  const added = structuredClone(e.data.autoDeleteRules);
  await click();
  assert.deepEqual(e.data.autoDeleteRules, []);
  assert.equal(await e.eval("restoreRuleSnapshot()"), true);
  assert.deepEqual(e.data.autoDeleteRules, added);
});

test("undo tracks effective edits to rules and cookie exceptions, including after no-op imports", async () => {
  const e = makeEnvironment();
  await e.eval('addAutoDeleteRule("example.test*", "Example")');
  assert.deepEqual(e.data.lastRuleSnapshot?.rules, []);
  const [rule] = e.data.autoDeleteRules;
  await e.context.toggleAutoDeleteRule(rule.id, false);
  assert.deepEqual(e.data.lastRuleSnapshot.rules, [rule]);
  const writes = e.calls.storageWrites.length;
  await e.context.toggleAutoDeleteRule(rule.id, false);
  await e.context.removeAutoDeleteRule("missing");
  await e.context.importRules({ rules: [rule] });
  assert.equal(e.calls.storageWrites.length, writes);
  assert.equal(await e.context.restoreRuleSnapshot(), true);
  assert.deepEqual(e.data.autoDeleteRules, [rule]);
  await e.context.removeAutoDeleteRule(rule.id);
  assert.deepEqual(e.data.lastRuleSnapshot.rules, [rule]);

  await e.context.upsertVisitBrowsingOverride("*example.test*", "Example", { keepCookies: true });
  assert.deepEqual(e.data.lastRuleSnapshot.overrides, []);
  const [exception] = e.data.visitBrowsingOverrides;
  await e.context.upsertVisitBrowsingOverride("*example.test*", "Example", { keepCookies: true });
  assert.deepEqual(e.data.lastRuleSnapshot.overrides, []);
  await e.context.removeVisitBrowsingOverride(exception.id);
  assert.equal(await e.context.restoreRuleSnapshot(), true);
  assert.deepEqual(e.data.visitBrowsingOverrides, [exception]);
  await e.context.upsertVisitBrowsingOverride("*example.test*", "Example", {});
  assert.deepEqual(e.data.lastRuleSnapshot.overrides, [exception]);
});

test("visit badge counts visits to this host, not URL, title or subdomain matches", async () => {
  const e = makeEnvironment({ showVisitBadge: true }, [
    { url: "https://example.test/one", visitCount: 6, lastVisitTime: 9 },
    { url: "https://www.example.test/two", visitCount: 2, lastVisitTime: 8 },
    { url: "https://others.test/?site=example.test", visitCount: 50, lastVisitTime: 7 },
    { url: "https://example.test.evil.test/", visitCount: 11, lastVisitTime: 6 },
    { url: "https://blog.example.test/", visitCount: 15, lastVisitTime: 5 },
    { url: "https://news.test/", title: "example.test", visitCount: 30, lastVisitTime: 4 }
  ]);
  let badge;
  e.browser.action.setBadgeText = async value => { badge = value.text; };
  await e.startBackground();
  await e.drain();
  await e.context.updateTabBadge(7, "https://example.test/");
  assert.equal(badge, "8");
  e.visits[0].visitCount = 998;
  await e.context.updateTabBadge(7, "https://example.test/");
  assert.equal(badge, "999+");
  e.browser.tabs.query = async () => [{ id: 7, url: "https://example.test/" }];
  await e.browser.runtime.onMessage.callbacks[0]({ action: "deleteDomain", hostname: "example.test" });
  await e.drain();
  assert.equal(badge, "");
  assert.equal(e.visits.length, 4);
});

test("a late history result cannot put the old site's badge on a new tab URL", async () => {
  const e = makeEnvironment({ showVisitBadge: true });
  let badge, release;
  e.browser.action.setBadgeText = async value => { badge = value.text; };
  await e.startBackground();
  await e.drain();
  e.browser.history.search = () => new Promise(resolve => { release = resolve; });
  const slow = e.context.updateTabBadge(8, "https://old.test/");
  await e.browser.tabs.onUpdated.emit(8, { status: "complete" }, { url: "about:blank" });
  release([{ url: "https://old.test/", visitCount: 3 }]);
  await slow;
  assert.equal(badge, "");
});

test("a failed badge lookup clears only its own navigation and omits the URL from warnings", async () => {
  const e = makeEnvironment({ showVisitBadge: true });
  let badge, rejectSlow;
  const warnings = [];
  e.context.console = { ...console, warn: (...args) => warnings.push(args.join(" ")) };
  e.browser.action.setBadgeText = async value => { badge = value.text; };
  await e.startBackground();
  await e.drain();
  const navigate = url => e.browser.tabs.onUpdated.emit(8, { status: "complete" }, { url });
  e.browser.history.search = async () => [{ url: "https://first.test/", visitCount: 6 }];
  await navigate("https://first.test/");
  assert.equal(badge, "6");
  e.browser.history.search = async () => { throw new Error("failed on https://private.test/"); };
  await navigate("https://private.test/");
  assert.equal(badge, "");
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /private\.test/);
  e.browser.history.search = () => new Promise((_, reject) => { rejectSlow = reject; });
  const slow = navigate("https://slow.test/");
  e.browser.history.search = async () => [{ url: "https://next.test/", visitCount: 3 }];
  await navigate("https://next.test/");
  rejectSlow(new Error("delayed failure"));
  await slow;
  assert.equal(badge, "3");
  assert.equal(warnings.length, 1);
});

test("selecting a domain scope resolves overlapping imported rules and can be undone", async () => {
  const rules = [
    { id: "narrow", enabled: true, pattern: "example.test*" },
    { id: "broad", enabled: true, pattern: "*example.test*" }
  ];
  const e = makeEnvironment({ autoDeleteRules: rules });
  await e.startBackground();
  await e.drain();
  const send = e.browser.runtime.onMessage.callbacks[0];
  await send({ action: "addRule", url: "https://example.test/", scope: "domain", pattern: "example.test*" });
  const result = await send({ action: "getMatchingRules", url: "https://blog.example.test/" });
  assert.equal(result.willDelete, false);
  assert.deepEqual(e.data.autoDeleteRules, [rules[0]]);
  await send({ action: "restoreRuleSnapshot" });
  assert.deepEqual(e.data.autoDeleteRules, rules);
});
