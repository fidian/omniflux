import { goto } from "./util";
import { test, expect, type Page } from "@playwright/test";

async function expectShortcutToDownload(page: Page, shortcut: string) {
    await goto(page);

    const downloadPromise = page.waitForEvent("download");
    await page.keyboard.press(shortcut);
    const download = await downloadPromise;

    // WebKit replaces the space with an underscore in downloaded filenames.
    expect(download.suggestedFilename()).toMatch(
        /^OmniFlux[ _]Wiki-\d{8}-\d{6}\.html$/
    );
}

test("Control-S downloads the wiki", async ({ page }) => {
    await expectShortcutToDownload(page, "Control+S");
});

test("Command-S downloads the wiki", async ({ page }) => {
    await expectShortcutToDownload(page, "Meta+S");
});

for (const key of ["Control+s", "Meta+s", "Control+u", "Meta+u"]) {
    test(`${key} does nothing while editing`, async ({ page }) => {
        let saves = 0;
        page.on("download", () => (saves += 1));
        await page.route("**/*", (route) => {
            if (route.request().method() !== "PUT") return route.continue();
            saves += 1;
            return route.fulfill({ body: "OK" });
        });
        await goto(page);
        await expect(page.locator("body")).toHaveClass(/of-webdav-flag/);
        // Notice whether the browser's own action was stopped
        await page.evaluate(() => {
            (window as any).stopped = [];
            window.addEventListener("keydown", (event) => {
                if (/^[su]$/i.test(event.key)) {
                    (window as any).stopped.push(event.defaultPrevented);
                }
            });
        });
        await page.click(".of-edit");
        await page.locator(".of-input").fill("New text");
        await page.keyboard.press(key);
        await page.waitForTimeout(300);
        await expect(page.locator(".of-input")).toHaveValue("New text");
        await expect(page.locator("body")).toHaveClass(/of-edit-flag/);
        await expect(page.locator("body")).not.toHaveClass(/of-saved-flag/);
        expect(saves).toBe(0);

        // It works again after applying
        await page.click(".of-apply");
        await page.keyboard.press(key);
        await expect.poll(() => saves).toBe(1);
        await expect(page.locator("body")).toHaveClass(/of-saved-flag/);
        expect(await page.evaluate(() => (window as any).stopped)).toEqual([
            true,
            true
        ]);
    });
}
