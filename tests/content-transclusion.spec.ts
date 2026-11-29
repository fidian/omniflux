import { goto, hashNavigate, openSidebar, openSidebarSection } from "./util";
import { test, expect, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const savedWiki = async (page: Page) => {
    const downloadPromise = page.waitForEvent("download");
    await page.keyboard.press("Control+S");
    const download = await downloadPromise;

    return readFile(await download.path(), "utf-8");
};

const replacePage = async (page: Page, id: string, markdown: string) => {
    await hashNavigate(page, id);
    await page.locator(".of-edit").click();
    await page.locator(".of-input").fill(markdown);
    await page.locator(".of-apply").click();
    await expect(page.locator(".of-input")).toBeHidden();
};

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

    expect(await savedWiki(page)).toContain(
        '<raw-html data-of-transclude="title">OmniFlux Wiki</raw-html>'
    );
});

test("An attribute copy follows its source and keeps its own content", async ({
    page
}) => {
    await goto(page, "content-transclusion");
    const link = page.locator(
        '#content-transclusion a[data-of-transclude="#license-information a@href"]'
    );

    await expect(link).toHaveText("Read the license");
    await expect(link).toHaveAttribute(
        "href",
        "https://github.com/fidian/omniflux/blob/master/LICENSE.md"
    );

    // The editor leaves out the copied attribute but keeps the link text
    await page.locator(".of-edit").click();
    expect(await page.locator(".of-input").inputValue()).toContain(
        '<a data-of-transclude="#license-information a@href" target="_blank" rel="noopener noreferrer">Read the license</a>'
    );
    await page.locator(".of-apply").click();
    await expect(link).toHaveText("Read the license");
    await expect(link).toHaveAttribute(
        "href",
        "https://github.com/fidian/omniflux/blob/master/LICENSE.md"
    );

    await replacePage(
        page,
        "license-information",
        "[License](https://example.com/license)"
    );
    await expect(link).toHaveAttribute("href", "https://example.com/license");

    await replacePage(page, "license-information", "No links here.");
    await expect(link).not.toHaveAttribute("href");
    await expect(link).toHaveText("Read the license");
});

test("The wiki's icon comes from the page whose ID starts with favicon.", async ({
    page
}) => {
    // The documentation ships with favicon.svg
    await goto(page, "favicon.svg");
    const icon = page.locator("head > link[rel=icon]");
    await expect(icon).toHaveAttribute("href", /^data:image\/svg\+xml;/);

    // Renaming the page so it no longer starts with "favicon." removes it
    await openSidebar(page);
    await openSidebarSection(page, ".of-change-id");
    page.once("dialog", (dialog) => dialog.accept("logo.svg"));
    await page.locator(".of-change-id").click();
    await expect(page.locator('article[id="logo.svg"]')).toHaveCount(1);
    await expect(icon).not.toHaveAttribute("href");

    // 1x1 PNG
    const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        "base64"
    );
    await openSidebar(page);
    await openSidebarSection(page, ".of-upload");
    const fileChooserPromise = page.waitForEvent("filechooser");
    await page.locator(".of-upload").click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles({
        name: "favicon.png",
        mimeType: "image/png",
        buffer: png
    });

    await expect(page.locator('article[id="favicon.png"]')).toHaveCount(1);
    await expect(icon).toHaveAttribute("href", /^data:image\/png;id=of-image-/);
    expect(await savedWiki(page)).toMatch(
        /<link rel="icon" data-of-transclude="\[id\^='favicon\.'\] \[href\^='data:image'\]@href" href="data:image\/png;/
    );
});
