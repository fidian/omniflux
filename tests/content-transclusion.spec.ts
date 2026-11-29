import { goto } from "./util";
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

// The editor shows transclusions empty, but opening it must not empty them on
// the page. Otherwise, canceling and then saving writes out blank copies.
test("Editing and canceling keeps transcluded content", async ({ page }) => {
    await goto(page, "content-transclusion");
    const titleCopy = page.locator(
        '#content-transclusion raw-html[data-of-transclude="title"]'
    );
    const licenseCopies = page.locator(
        "#content-transclusion td[data-of-transclude]"
    );

    await expect(titleCopy).toHaveText("OmniFlux Wiki");
    await expect(licenseCopies).toHaveCount(3);

    await page.locator(".of-edit").click();
    await expect(page.locator(".of-input")).toBeVisible();
    expect(await page.locator(".of-input").inputValue()).toContain(
        '<raw-html data-of-transclude="title"></raw-html>'
    );
    await page.locator(".of-cancel").click();
    await expect(page.locator(".of-input")).toBeHidden();

    await expect(titleCopy).toHaveText("OmniFlux Wiki");

    for (const licenseCopy of await licenseCopies.all()) {
        await expect(licenseCopy).toContainText("MIT License");
    }

    const downloadPromise = page.waitForEvent("download");
    await page.keyboard.press("Control+S");
    const download = await downloadPromise;
    const content = await readFile(await download.path(), "utf-8");

    expect(content).toContain(
        '<raw-html data-of-transclude="title">OmniFlux Wiki</raw-html>'
    );
});
