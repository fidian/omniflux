import { goto, hashNavigate, openSidebar } from "./util";
import { test, expect, Page } from "@playwright/test";

const box = (page: Page, selector: string) =>
    page
        .locator(selector)
        .first()
        .evaluate((el) => {
            const { top, bottom, left, right, width } =
                el.getBoundingClientRect();

            return { top, bottom, left, right, width };
        });

test("Sidebar is docked beside the article on wide screens", async ({
    page
}) => {
    await page.setViewportSize({ width: 1400, height: 800 });
    await goto(page, "markdown-syntax");

    // Shown without toggling, and there is no handle to toggle it
    await expect(page.locator(".of-sidebar-handle")).toBeHidden();
    await expect(
        page.locator(".of-overview a[href='#changelog']")
    ).toBeVisible();

    // Beside the article and just below the toolbar
    const toolbar = await box(page, ".of-toolbar");
    const sidebar = await box(page, ".of-sidebar-wrap");
    expect(sidebar.right).toBeLessThanOrEqual(
        (await box(page, "article:target")).left
    );
    expect(sidebar.top).toBeCloseTo(toolbar.bottom, 0);

    // Stays put while a long page scrolls
    await page.evaluate(() => window.scrollTo(0, 2000));
    expect((await box(page, ".of-sidebar-wrap")).top).toBeCloseTo(
        toolbar.bottom,
        0
    );

    // Still below the toolbar on a short page, and still shown after
    // following a link in it
    await page.locator(".of-overview a[href='#keybindings']").click();
    await expect(page.locator("article#keybindings")).toBeVisible();
    await hashNavigate(page, "license-information");
    await expect(page.locator(".of-sidebar-wrap")).toBeVisible();
    expect((await box(page, ".of-sidebar-wrap")).top).toBeCloseTo(
        toolbar.bottom,
        0
    );
});

test("Long page titles wrap instead of widening the docked sidebar", async ({
    page
}) => {
    await page.setViewportSize({ width: 1400, height: 800 });
    await goto(page);
    const before = await box(page, ".of-sidebar-wrap");

    await goto(page, "long-title");
    await page
        .locator(".of-input")
        .fill(
            "# A Remarkably Long Page Title That Goes On About Several Different Topics"
        );
    await page.locator(".of-apply").click();

    await expect(page.locator(".of-index a[href='#long-title']")).toHaveCount(
        1
    );
    expect((await box(page, ".of-sidebar-wrap")).width).toBeCloseTo(
        before.width,
        0
    );
});

test("Sidebar slides over the page on narrow screens", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await goto(page);

    // Only the handle shows until the sidebar is opened. WebKit can leave a
    // fraction of a pixel on screen.
    await expect(page.locator(".of-sidebar-handle")).toBeVisible();
    expect((await box(page, ".of-sidebar-wrap")).right).toBeLessThan(1);

    await openSidebar(page);
    await expect
        .poll(async () => (await box(page, ".of-sidebar-wrap")).left)
        .toBeCloseTo(0, 0);
});
