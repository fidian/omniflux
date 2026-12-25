import { goto, hashNavigate } from "./util";
import { test, expect, type Page } from "@playwright/test";

async function apply(page: Page, markdown: string) {
    await page.locator(".of-input").fill(markdown);
    await page.click(".of-apply");
    await expect(page.locator(".of-input")).toBeHidden();
}

const hrefs = (page: Page, id: string) =>
    page
        .locator(`article[id="${id}"] a`)
        .evaluateAll((links) => links.map((a) => a.getAttribute("href")));

const ids: [string, string][] = [
    ["Page Title", "page-title"],
    ["A_b.PNG -- (c) 2", "a_b.png-c-2"],
    ["Café Menu", "cafe-menu"],
    ["Cafe\u0301 Menu", "cafe-menu"],
    ["Việt Nam", "viet-nam"],
    ["Łódź", "łodz"],
    ["日本語", "日本語"],
    ["日本 2026", "日本-2026"],
    ["東京 2026", "東京-2026"],
    ["Привет, й", "привет-й"],
    ["Привет, и\u0306", "привет-й"],
    ["がく", "がく"],
    ["か\u3099く", "がく"],
    ["한국어", "한국어"],
    ["हिन्दी", "हिन्दी"],
    ["ไทยที่", "ไทยที่"],
    ["שָׁלוֹם", "שָׁלוֹם".normalize()],
    ["مرحبا", "مرحبا"],
    ["1\uFE0F\u20E3 One", "1-one"],
    // Invisible characters are left out
    ["\u3164a\u115Fb\u00ADc\uFEFF", "abc"],
    ["می\u200Cخواهم", "میخواهم"],
    ["क्\u200Dष", "क्ष"],
    // Nothing to make an ID from
    ["!!!", "!!!"],
    ["😀", "😀"],
    ["❤\uFE0F", "❤\uFE0F"]
];

test("Links make IDs in all languages and stay the same", async ({ page }) => {
    await goto(page, "links");
    await apply(page, ids.map(([name]) => `[[${name}]]`).join("\n\n"));
    const expected = ids.map(([, id]) => `#${id}`);
    expect(await hrefs(page, "links")).toEqual(expected);
    // Every one is broken, none opens the main page
    await expect(
        page.locator(".of-broken a[href='#links'] + ul a")
    ).toHaveCount(ids.length);

    for (let i = 0; i < 2; i += 1) {
        await page.click(".of-edit");
        await page.click(".of-apply");
        expect(await hrefs(page, "links")).toEqual(expected);
    }
});

test("Links saved with an old short ID keep their target", async ({ page }) => {
    await goto(page, "odz");
    await apply(page, "# Old");
    await hashNavigate(page, "links");
    await apply(page, "x");
    await page.evaluate(() => {
        document.querySelector("article#links")!.innerHTML =
            '<p><a href="#odz">Łódź</a> <a href="#2026">日本 2026</a> <a href="#">日本語</a></p>';
    });
    await page.click(".of-edit");
    await expect(page.locator(".of-input")).toHaveValue(
        "[[odz|Łódź]] [[2026|日本 2026]] [日本語](#)"
    );
    await page.click(".of-apply");
    expect(await hrefs(page, "links")).toEqual(["#odz", "#2026", "#"]);
});

for (const [name, id] of [
    ["日本語", "日本語"],
    ["がく", "がく"],
    ["Привет", "привет"],
    ["שלום", "שלום"],
    ["مرحبا", "مرحبا"],
    ["😀", "😀"]
]) {
    test(`Pages with the ID ${id} work everywhere`, async ({ page }) => {
        const article = page.locator(`article[id="${id}"]`);
        const encoded = encodeURIComponent(id);
        await goto(page, "links");
        await apply(
            page,
            `[[${name}]] [encoded](#${encoded}) [decomposed](#${encodeURIComponent(id.normalize("NFD"))})`
        );
        // Follow the link to make the page
        await page.locator("article#links a").first().click();
        await expect(page.locator(".of-hash")).toHaveText(`#${id}`);
        await apply(page, `# Title\n\nText`);
        await expect(article).toBeVisible();
        await expect(page.locator("article.index")).toBeHidden();
        await expect(
            page.locator(".of-broken a[href='#links'] + ul")
        ).toHaveCount(0);
        await expect(
            page.locator(".of-index a", { hasText: /^Title$/ })
        ).toHaveAttribute("href", `#${id}`);

        // Addresses, with the accents written in either way
        for (const form of [
            encoded,
            id,
            encodeURIComponent(id.normalize("NFD"))
        ]) {
            await hashNavigate(page, "links");
            await expect(page.locator("article#links")).toBeVisible();
            await hashNavigate(page, form);
            await expect(article).toBeVisible();
            await expect(page.locator(".of-input")).toBeHidden();
        }

        await expect(
            page.locator(".of-backlinks a[href='#links']")
        ).toHaveCount(1);

        // Changing the ID updates the links, including encoded ones
        await hashNavigate(page, "links");
        await page.click(".of-edit");
        await page.click(".of-apply");
        await hashNavigate(page, id);
        await expect(article).toBeVisible();
        page.once("dialog", (dialog) => dialog.accept(`${id}-新`));
        await page.evaluate(() =>
            document.querySelector<HTMLElement>(".of-change-id")!.click()
        );
        await expect(page.locator(`article[id="${id}-新"]`)).toBeVisible();
        expect(await hrefs(page, "links")).toEqual(Array(3).fill(`#${id}-新`));
    });
}

test("A percent sign in an ID still works", async ({ page }) => {
    await goto(page, "links");
    await apply(page, "[x](#100%)");
    await hashNavigate(page, "100%");
    await expect(page.locator(".of-hash")).toHaveText("#100%");
    await apply(page, "Full");
    await hashNavigate(page, "links");
    await hashNavigate(page, "100%");
    await expect(page.locator("article[id='100%']")).toBeVisible();
});

test("New pages have a title with capitals in all languages", async ({
    page
}) => {
    await goto(page);
    for (const [id, title] of [
        ["über-élan", "Über Élan"],
        ["привет_мир", "Привет Мир"],
        ["cafe\u0301s-2nd.page", "Cafe\u0301s 2nd.Page"],
        ["日本-x", "日本 X"]
    ]) {
        await hashNavigate(page, id);
        await expect(page.locator(".of-input")).toHaveValue(`# ${title}\n\n`);
    }
});

test("Addresses prefer the page with exactly that ID", async ({ page }) => {
    await goto(page, "links");
    await apply(page, "x");
    await page.evaluate(() => {
        for (const id of ["a b", "a%20b", "e\u0301"]) {
            const article = document.createElement("article");
            article.id = id;
            article.textContent = id;
            document.querySelector(".of-articles")!.append(article);
        }
    });
    await page.click(".of-edit");
    await apply(
        page,
        "[1](#a%20b) [2](#a%2520b) [3](#a b) [4](#e\u0301) [5](#e%CC%81)"
    );
    expect(await hrefs(page, "links")).toEqual([
        "#a%20b",
        "#a%20b",
        "#a b",
        "#e\u0301",
        "#e\u0301"
    ]);
    await expect(page.locator(".of-broken a[href='#links'] + ul")).toHaveCount(
        0
    );
    await hashNavigate(page, "e\u0301");
    await expect(page.locator("article[id='e\u0301']")).toBeVisible();
    await expect(page.locator(".of-input")).toBeHidden();
});
