import { goto, openSidebar, openSidebarSection } from "./util";
import { test, expect, type Page } from "@playwright/test";

// These scenarios exercise the immediate feedback shown before results appear.
// query === "" clears the results; 1–2 chars show a "too short" hint.
const shortQueryScenarios = [
    { query: "a", expected: "Not enough characters to search." },
    { query: "ab", expected: "Not enough characters to search." }
];

test("Search shows feedback for queries that are too short to run", async ({
    page
}) => {
    await goto(page);
    await openSidebar(page);
    await openSidebarSection(page, ".of-search");

    for (const { query, expected } of shortQueryScenarios) {
        await page.locator(".of-search").fill(query);
        await expect(page.locator(".of-search-results")).toHaveText(expected);
    }
});

test("Search clears results when the query is emptied", async ({ page }) => {
    await goto(page);
    await openSidebar(page);
    await openSidebarSection(page, ".of-search");

    // Start with a valid query so results appear, then clear it.
    await page.locator(".of-search").fill("markdown");
    await expect(page.locator(".of-search-results a")).not.toHaveCount(0);

    await page.locator(".of-search").fill("");
    await expect(page.locator(".of-search-results")).toBeEmpty();
});

test("Search finds articles containing the query text", async ({ page }) => {
    await goto(page);
    await openSidebar(page);
    await openSidebarSection(page, ".of-search");

    // "markdown" appears in the Markdown Syntax page that ships with the wiki.
    await page.locator(".of-search").fill("markdown");
    await expect(page.locator(".of-search-results a")).not.toHaveCount(0);
});

test("Search is case insensitive", async ({ page }) => {
    await goto(page);
    await openSidebar(page);
    await openSidebarSection(page, ".of-search");

    await page.locator(".of-search").fill("MARKDOWN");
    await expect(page.locator(".of-search-results a")).not.toHaveCount(0);
});

test("Multi-word search requires all terms to appear in the same article", async ({
    page
}) => {
    await goto(page);
    await openSidebar(page);
    await openSidebarSection(page, ".of-search");

    // Both words exist somewhere in the wiki — results should appear.
    await page.locator(".of-search").fill("markdown syntax");
    await expect(page.locator(".of-search-results a")).not.toHaveCount(0);

    // Add a word that almost certainly appears in no page.
    await page.locator(".of-search").fill("markdown xyznotawordxyz");
    await expect(page.locator(".of-search-results a")).toHaveCount(0);
});

test("Search shows 'No results.' when nothing matches", async ({ page }) => {
    await goto(page);
    await openSidebar(page);
    await openSidebarSection(page, ".of-search");

    await page.locator(".of-search").fill("xyznotawordxyz");
    await expect(page.locator(".of-search-results")).toHaveText("No results.");
});

const tooShort = "Not enough characters to search.";

/** Makes a page with the text and returns a function that searches. */
async function searchIn(page: Page, text: string) {
    await goto(page, "words");
    await page.locator(".of-input").fill(`# Words\n\n${text}`);
    await page.click(".of-apply");

    // Run the search at once instead of after a delay
    return (query: string) =>
        page.evaluate((query) => {
            const input =
                document.querySelector<HTMLInputElement>(".of-search")!;
            const results = document.querySelector(".of-search-results")!;
            const original = window.setTimeout;
            let search = () => {};
            window.setTimeout = ((callback: () => void) => {
                search = callback;
                return 0;
            }) as any;
            input.value = query;
            input.dispatchEvent(new Event("input"));
            window.setTimeout = original;
            results.innerHTML = "waiting";
            search();

            return results.querySelector("a[href='#words']")
                ? "found"
                : results.textContent;
        }, query);
}

test("Search finds words in all languages", async ({ page }) => {
    const search = await searchIn(
        page,
        "日本語 東京2020 привет, Łódź naïve café né 한국어 हिन्दी ไทย עברית العربية ΟΔΟΣ οδοσποιία straße x² 𠮷野 žluťoučký"
    );

    for (const query of [
        "日本語",
        "日本",
        "東京2020",
        "京2",
        "ПРИВЕТ",
        "ри",
        "łódź",
        "zlutoucky",
        "ŁÓ",
        "NAÏVE",
        "Café",
        "한국",
        "हि",
        "ไท",
        "עב",
        "ال",
        // Both forms of the small sigma
        "οδος",
        "οδοσ",
        "STRASSE",
        "straße",
        "𠮷野",
        // Accents typed as separate characters
        "cafe\u0301",
        // Short words are fine next to a longer one
        "a 日本"
    ]) {
        expect(await search(query), query).toBe("found");
    }

    for (const query of [
        "a",
        "né",
        "ab",
        "a1",
        "12",
        "_a",
        "語",
        "é",
        "ab cd",
        "。、！"
    ]) {
        expect(await search(query), query).toBe(tooShort);
    }

    for (const query of ["日语", "при вот", "abc"]) {
        expect(await search(query), query).toBe("No results.");
    }
});

test("Search finds accents that are stored as separate characters", async ({
    page
}) => {
    const search = await searchIn(page, "cafe\u0301 か\u3099く");

    for (const query of ["café", "がく", "cafe\u0301"]) {
        expect(await search(query), query).toBe("found");
    }
});

test("Search ignores accents on Latin and Greek letters only", async ({
    page
}) => {
    const search = await searchIn(
        page,
        "café resume Việt Nam Ελλάδα Łódź Åse smørrebrød ёлка йод がく 한글각 हिन्दी"
    );

    for (const query of [
        "cafe",
        "CAFÉ",
        "cafe\u0301",
        "résumé",
        "viet",
        "ελλαδα",
        "łodz",
        "ase",
        "SMØRREBRØD",
        "ёлка",
        "हिन्दी"
    ]) {
        expect(await search(query), query).toBe("found");
    }

    for (const query of [
        "lodz", // The stroke is part of the letter
        "smorrebrod",
        "елка",
        "иод",
        "かく",
        "글가",
        "हन्दी"
    ]) {
        expect(await search(query), query).toBe("No results.");
    }
});
