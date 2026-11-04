#!/usr/bin/env node

// Verify that every page in an OmniFlux wiki survives HTML -> Markdown -> HTML
// using the wiki's own editor, exactly as a person editing the page would.
//
// For each article:
//   1. Record the article's HTML (H0).
//   2. Open the editor and read the generated Markdown (M1).
//   3. Apply it and record the new HTML (H1).
//   4. Open the editor again and read the Markdown (M2), then cancel.
// A page passes when H1 === H0 and M2 === M1. Nothing is saved to disk.
//
// Usage: node scripts/verify-roundtrip.mjs <wiki.html> [page-id ...]
//        Use "index" to select the index page (the article without an id).

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = await import("@playwright/test").catch(
    () => import("playwright")
);
const [file, ...only] = process.argv.slice(2);

if (!file) {
    console.error(
        "Usage: node scripts/verify-roundtrip.mjs <wiki.html> [page-id ...]"
    );
    process.exit(2);
}

/** Show the first line where two strings differ. */
const firstDiff = (a, b) => {
    const x = a.split("\n");
    const y = b.split("\n");
    const i = x.findIndex((line, n) => line !== y[n]);
    const n = i < 0 ? Math.min(x.length, y.length) : i;

    return `line ${n + 1}\n      before: ${JSON.stringify(x[n])}\n      after:  ${JSON.stringify(y[n])}`;
};

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("dialog", (d) => d.dismiss());
await page.goto(pathToFileURL(resolve(file)).href);
await page.locator(".of-edit").waitFor();

const ids = await page.evaluate(() =>
    [...document.querySelectorAll(".of-articles > article")].map((a) =>
        a.classList.contains("index") ? "" : a.id
    )
);
const html = (id) =>
    page.evaluate(
        (id) =>
            (id
                ? document.getElementById(id)
                : document.querySelector("article.index")
            )?.innerHTML,
        id
    );
const openEditor = async (id) => {
    await page.evaluate((id) => (location.hash = id), id);
    await page.locator(".of-edit").click();
    await page.locator(".of-input").waitFor({ state: "visible" });

    return page.locator(".of-input").inputValue();
};

let failures = 0;
let checked = 0;

for (const id of ids) {
    const name = id || "index";

    if (only.length && !only.includes(name)) continue;
    checked += 1;
    const h0 = await html(id);
    const m1 = await openEditor(id);

    if (!m1.trim()) {
        // Applying empty Markdown deletes a page, so never do it.
        await page.locator(".of-cancel").click();
        console.log(`FAIL ${name}: converts to empty Markdown`);
        failures += 1;
        continue;
    }

    await page.locator(".of-apply").click();
    await page.locator(".of-input").waitFor({ state: "hidden" });
    const h1 = await html(id);
    const m2 = await openEditor(id);
    await page.locator(".of-cancel").click();
    await page.locator(".of-input").waitFor({ state: "hidden" });
    const problems = [];

    if (h1 !== h0) problems.push(`HTML changed at ${firstDiff(h0, h1)}`);
    if (m2 !== m1) problems.push(`Markdown changed at ${firstDiff(m1, m2)}`);

    if (problems.length) {
        failures += 1;
        console.log(`FAIL ${name}`);
        problems.forEach((p) => console.log(`    ${p}`));
    } else {
        console.log(`ok   ${name}`);
    }
}

await browser.close();
errors.forEach((e) => console.log(`PAGE ERROR: ${e}`));
console.log(
    `\n${checked - failures}/${checked} pages round-trip cleanly${errors.length ? `, ${errors.length} page errors` : ""}.`
);
process.exit(failures || errors.length || !checked ? 1 : 0);
