import { test, expect } from "@playwright/test";

// The browser treats this address as insecure, like a wiki on a home network
const url = "http://wiki.test/";
const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64"
);

test("Uploading an image works without https", async ({ page }) => {
    const body = await (await fetch("http://localhost:5173/")).text();
    await page.route(`${url}**`, (route) =>
        route.fulfill({ body, contentType: "text/html" })
    );
    await page.goto(url);
    expect(
        await page.evaluate(() => [isSecureContext, typeof crypto.subtle])
    ).toEqual([false, "undefined"]);

    for (const id of ["cat.png", "cat-1.png"]) {
        const chooser = page.waitForEvent("filechooser");
        await page.evaluate(() =>
            document.querySelector<HTMLElement>(".of-upload")!.click()
        );
        await (
            await chooser
        ).setFiles({
            name: "cat.png",
            mimeType: "image/png",
            buffer: png
        });
        const image = page.locator(`article[id="${id}"] svg image`);
        await expect(image).toBeVisible();
        await expect(image).toHaveAttribute("id", /^of-image-[0-9a-f]{64}$/);
        await expect(image).toHaveAttribute("width", "1");
    }

    const ids = await page
        .locator("article[id^=cat] svg image")
        .evaluateAll((images) => images.map((image) => image.id));
    expect(new Set(ids).size).toBe(2);

    // The image can be used on another page
    await page.evaluate(() => (location.hash = "user"));
    await page.locator(".of-input").fill("![Cat](#cat-1.png)");
    await page.click(".of-apply");
    await expect(page.locator("article#user svg use")).toHaveAttribute(
        "href",
        `#${ids[1]}`
    );
});
