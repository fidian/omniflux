import { goto, hashNavigate } from "./util";
import { test, expect, Page } from "@playwright/test";

/**
 * Makes a page and one that uses it, then changes the ID. Each selector is
 * used by its own element, in order.
 */
async function setUp(page: Page, id: string, selectors: string[]) {
    await goto(page, encodeURIComponent(id));
    await page.evaluate(
        ({ id, selectors }) => {
            const articles = document.querySelector(".of-articles")!;
            const add = (id: string) => {
                const el = document.createElement("article");
                el.id = id;
                articles.append(el);
                return el;
            };
            add(id).innerHTML =
                `<p class="x">Text</p><a href="#${id}" title="Title">Link</a>`;
            const user = add("user");
            for (const selector of selectors) {
                const el = document.createElement("x-a");
                el.dataset.ofTransclude = selector;
                user.append(el);
            }
        },
        { id, selectors }
    );
    await hashNavigate(page, "user");
    await hashNavigate(page, id);
    await expect(page.locator(".of-input")).toBeHidden();
}

async function changeId(page: Page, id: string) {
    page.once("dialog", (dialog) => dialog.accept(id));
    await page.evaluate(() =>
        document.querySelector<HTMLElement>(".of-change-id")!.click()
    );
}

const selectorsOf = (page: Page) =>
    page
        .locator("article#user > x-a")
        .evaluateAll((els) =>
            els.map((el) => (el as HTMLElement).dataset.ofTransclude)
        );

const changed: [string, string][] = [
    ["#old-id", "#new"],
    ["body #old-id a", "body #new a"],
    ["#old-id>p", "#new>p"],
    ["#old-id.x, #old-id p", "#new.x, #new p"],
    ["#old-id:not(#old-id-2)", "#new:not(#old-id-2)"],
    ["article:is(#old-id):not(#x#old-id) a", "article:is(#new):not(#x#new) a"],
    ["title-x,#old-id", "title-x,#new"],
    ["#old-id a@title", "#new a@title"],
    ['#old-id a[href="#old-id"]@title', '#new a[href="#new"]@title'],
    ["#old-id a[href='#old-id']", '#new a[href="#new"]'],
    ["#\\6f ld-id p", "#new p"],
    ["#\\00006fld\\-id", "#new"],
    ["#\\6F ld-id p", "#new p"],
    ['a[HREF="#old-id"]', 'a[href="#new"]'],
    // Quoted text can have line breaks
    ['[title="a\\\n#old-id"], #old-id', '[title="a\\\n#old-id"], #new']
];
const unchanged = [
    "#old-id-2",
    "#old-id_x",
    "#old-idé",
    "#old-id\\.x",
    "#old-id\\31",
    "#OLD-ID",
    "#x-old-id",
    "\\#old-id",
    ".old-id",
    "old-id",
    '[title="#old-id"]',
    "[title='a \\'#old-id']",
    '[href="#old-id-2"]',
    "[id='old-id']",
    "#- #1",
    "p@old-id"
];

test("Changing a page ID updates its selectors and back", async ({ page }) => {
    const original = [...changed.map(([selector]) => selector), ...unchanged];
    await setUp(page, "old-id", original);
    await changeId(page, "new");
    expect(await selectorsOf(page)).toEqual([
        ...changed.map(([, selector]) => selector),
        ...unchanged
    ]);
    const copies = page.locator("article#user > x-a");
    await expect(copies.nth(0)).toHaveText("TextLink");
    await expect(copies.nth(1)).toHaveText("Link");
    await expect(copies.nth(2)).toHaveText("Text");
    await expect(copies.nth(7)).toHaveAttribute("title", "Title");
    await expect(copies.nth(8)).toHaveAttribute("title", "Title");
    await expect(copies.nth(9)).toHaveText("Link");
    // Links in the copies are current too
    await expect(copies.nth(0).locator("a")).toHaveAttribute("href", "#new");

    await changeId(page, "old-id");
    expect((await selectorsOf(page)).slice(0, 9)).toEqual(original.slice(0, 9));
    expect((await selectorsOf(page)).slice(changed.length)).toEqual(unchanged);
    await expect(copies.nth(0)).toHaveText("TextLink");
});

for (const id of [
    "2026",
    "-1",
    "-",
    "favicon.png",
    "日本語",
    "über-élan",
    "שלום",
    "a b",
    "a@b",
    "a'\"]b",
    "a\\b",
    "a$&b"
]) {
    test(`Changing a page ID to ${id} and back keeps copies`, async ({
        page
    }) => {
        await setUp(page, "start", ["#start p", 'a[href="#start"]@title']);
        const copies = page.locator("article#user > x-a");
        for (const next of [id, "other", id, "start"]) {
            await changeId(page, next);
            await expect(copies.nth(0)).toHaveText("Text");
            await expect(copies.nth(1)).toHaveAttribute("title", "Title");
        }
        expect(await selectorsOf(page)).toEqual([
            "#start p",
            'a[href="#start"]@title'
        ]);
    });
}

test("Changing the overview's ID keeps the sidebar", async ({ page }) => {
    await goto(page, "overview");
    const sidebar = page.locator(".of-overview > div");
    const text = await sidebar.textContent();
    await changeId(page, "start");
    await expect(sidebar).toHaveAttribute("data-of-transclude", "#start");
    expect(await sidebar.textContent()).toBe(text);
});

test("Changing a page ID updates nested copies", async ({ page }) => {
    await setUp(page, "old-id", ["#middle"]);
    await page.evaluate(() => {
        const middle = document.createElement("article");
        middle.id = "middle";
        middle.innerHTML =
            '<raw-html><b><i data-of-transclude="#old-id p"></i></b></raw-html>';
        document.querySelector(".of-articles")!.append(middle);
    });
    await changeId(page, "new");
    await expect(page.locator("#middle i")).toHaveText("Text");
    await expect(page.locator("#user i")).toHaveText("Text");
    await expect(page.locator("#user i")).toHaveAttribute(
        "data-of-transclude",
        "#new p"
    );
});

test("Selectors with many backslashes are quick", async ({ page }) => {
    const selector = `[title="${"\\".repeat(5001)}`;
    await setUp(page, "old-id", [selector, "#old-id"]);
    await changeId(page, "new");
    expect(await selectorsOf(page)).toEqual([selector, "#new"]);
});

test("New pages with an ID that starts with # are shown", async ({ page }) => {
    await goto(page, "#new");
    await page.locator(".of-input").fill("New");
    await page.click(".of-apply");
    await expect(page.locator("article[id='#new']")).toBeVisible();

    const chooser = page.waitForEvent("filechooser");
    await page.evaluate(() =>
        document.querySelector<HTMLElement>(".of-upload")!.click()
    );
    await (
        await chooser
    ).setFiles({
        name: "#1.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("text")
    });
    await expect(page.locator("article[id='#1.txt']")).toBeVisible();
});

test("Pages with an ID that starts with # are shown", async ({ page }) => {
    await setUp(page, "old-id", ["#old-id p"]);
    await changeId(page, "#h");
    await expect(page.locator("article[id='#h']")).toBeVisible();
    await expect(page.locator("article#user > x-a")).toHaveText("Text");
});
