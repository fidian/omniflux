import { goto, hashNavigate } from "./util";
import { test, expect, Page } from "@playwright/test";

// A 1600x400 image, far wider than a narrow window
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="400"><rect width="1600" height="400" fill="red"/></svg>`;
const dataUrl = `data:image/svg+xml;id=of-image-big;width=1600;height=400;base64,${Buffer.from(svg).toString("base64")}`;

async function save(page: Page, markdown: string) {
    await expect(page.locator(".of-input")).toBeVisible();
    await page.locator(".of-input").fill(markdown);
    await page.locator(".of-apply").click();
    await expect(page.locator(".of-input")).toBeHidden();
}

/** Where the paragraph and the image landed on the visible page */
const measure = (page: Page, selector: string) =>
    page.evaluate((selector) => {
        const article = document.querySelector(selector)!;
        const text = article.querySelector("p")!.getBoundingClientRect();
        const image = article.querySelector("svg")!.getBoundingClientRect();
        const root = document.documentElement;

        return {
            textWidth: text.width,
            imageWidth: image.width,
            imageHeight: image.height,
            pageScrolls: root.scrollWidth > root.clientWidth
        };
    }, selector);

test("embedded images shrink to fit a narrow window", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 700 });

    // The uploaded file's own page holds the image data
    await goto(page, "big.svg");
    await save(page, `# Big\n\n![Big](${dataUrl})`);
    const source = await measure(page, "article#big\\.svg");
    expect(source.imageWidth).toBeLessThanOrEqual(source.textWidth + 1);
    expect(source.imageHeight).toBeCloseTo(source.imageWidth / 4, 0);
    expect(source.pageScrolls).toBe(false);

    // Another page reuses the image by reference
    await hashNavigate(page, "");
    await page.locator(".of-edit").click();
    await save(page, "Paragraph\n\n![Big](#big.svg)");
    await expect(page.locator("article.index svg.of-image")).toBeVisible();
    const reference = await measure(page, "article.index");
    expect(reference.imageWidth).toBeLessThanOrEqual(reference.textWidth + 1);
    expect(reference.imageHeight).toBeCloseTo(reference.imageWidth / 4, 0);
    expect(reference.pageScrolls).toBe(false);
});
