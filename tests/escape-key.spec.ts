import { goto } from "./util";
import { test, expect, type Page } from "@playwright/test";

test("Escape cancels edits without saving", async ({ page }) => {
    await goto(page);
    await expect(page.locator("h1:visible")).toHaveText(
        "OmniFlux - Single-Page Wiki"
    );

    await page.locator(".of-edit").click();
    await expect(page.locator(".of-input")).toBeVisible();
    await page.locator(".of-input").fill("# Unsaved edit");

    page.once("dialog", async (dialog) => {
        expect(dialog.message()).toBe("Discard changes?");
        await dialog.accept();
    });
    await page.keyboard.press("Escape");

    await expect(page.locator(".of-input")).toBeHidden();
    await expect(page.locator("h1:visible")).toHaveText(
        "OmniFlux - Single-Page Wiki"
    );
});

test("Escape keeps editing when discard is canceled", async ({ page }) => {
    await goto(page);
    const sidebarToggle = page.locator("#of-sidebar-toggle");

    await page.locator(".of-edit").click();
    await expect(page.locator(".of-input")).toBeVisible();
    await page.locator(".of-input").fill("# Unsaved edit");
    await expect(sidebarToggle).not.toBeChecked();

    page.once("dialog", async (dialog) => {
        expect(dialog.message()).toBe("Discard changes?");
        await dialog.dismiss();
    });
    await page.keyboard.press("Escape");

    await expect(page.locator(".of-input")).toBeVisible();
    await expect(page.locator(".of-input")).toHaveValue("# Unsaved edit");
    await expect(sidebarToggle).not.toBeChecked();
});

test("Escape toggles the sidebar when not editing", async ({ page }) => {
    await goto(page);
    const sidebarToggle = page.locator("#of-sidebar-toggle");

    await expect(sidebarToggle).not.toBeChecked();
    await page.keyboard.press("Escape");
    await expect(sidebarToggle).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(sidebarToggle).not.toBeChecked();
});

for (const [name, leave] of [
    ["Escape", (page: Page) => page.keyboard.press("Escape")],
    ["Cancel", (page: Page) => page.click(".of-cancel")]
] as const) {
    test(`${name} asks only when the text was changed`, async ({ page }) => {
        const messages: string[] = [];
        let accept = false;
        page.on("dialog", (dialog) => {
            messages.push(dialog.message());
            return accept ? dialog.accept() : dialog.dismiss();
        });
        const input = page.locator(".of-input");
        const selection = () =>
            input.evaluate((el: HTMLTextAreaElement) => [
                el.selectionStart,
                el.selectionEnd,
                document.activeElement === el
            ]);
        await goto(page, "keybindings");

        // Nothing changed
        await page.click(".of-edit");
        await leave(page);
        await expect(input).toBeHidden();

        // Changed and changed back
        await page.click(".of-edit");
        const original = await input.inputValue();
        await page.keyboard.type("x");
        await page.keyboard.press("Backspace");
        await expect(input).toHaveValue(original);
        await leave(page);
        await expect(input).toBeHidden();
        expect(messages).toEqual([]);

        // Changed, refused
        await page.click(".of-edit");
        await input.fill("Some new text");
        await input.evaluate((el: HTMLTextAreaElement) =>
            el.setSelectionRange(2, 5)
        );
        await leave(page);
        expect(messages).toEqual(["Discard changes?"]);
        await expect(input).toHaveValue("Some new text");
        expect(await selection()).toEqual([2, 5, true]);

        // Changed, accepted
        accept = true;
        await leave(page);
        expect(messages).toHaveLength(2);
        await expect(input).toBeHidden();
        await expect(page.locator("article#keybindings h1")).toHaveText(
            "Keybindings"
        );
    });

    test(`${name} leaves a new page without a question`, async ({ page }) => {
        let asked = false;
        page.on("dialog", (dialog) => {
            asked = true;
            return dialog.accept();
        });
        await goto(page, "not-there-yet");
        await expect(page.locator(".of-input")).toBeVisible();
        await leave(page);
        await expect(page.locator(".of-input")).toBeHidden();
        await expect(page.locator("article.index")).toBeVisible();
        expect(asked).toBe(false);
    });
}
